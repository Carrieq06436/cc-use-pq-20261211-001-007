import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../casework/server.js";

async function server(t) {
  const root = await mkdtemp(join(tmpdir(), "mountain-http-"));
  const app = createApp(root);
  await new Promise((resolve, reject) => {
    app.once("error", reject);
    app.listen(0, "127.0.0.1", resolve);
  });
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + app.address().port;
  return {
    root,
    send: (path, opts) => fetch(base + path, opts),
    get: async (path, status = 200, code) => {
      const response = await fetch(base + "/api/" + path);
      assert.equal(response.status, status);
      const value = await response.json();
      if (code) assert.equal(value.code, code);
      return value;
    },
  };
}
function post(value, key = "http-operation-0001") {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Operation-Id": key },
    body: JSON.stringify(value),
  };
}
async function take(response, status, code) {
  assert.equal(response.status, status);
  const result = await response.json();
  if (code) assert.equal(result.code, code);
  return result;
}

test("HTTP 全流程保留独立双项责任与整改、闭环状态", async (t) => {
  const { send, get } = await server(t);
  const start = {
    action: "observe",
    actor: "ranger",
    revision: 0,
    minute: 490,
    source: "巡护合成",
    point: "M-B",
    observed: 480,
    summary: "线索说明",
    evidence: { name: "记录 A", kind: "field-note", body: "受限正文" },
  };
  const receipt = await take(await send("/api/action", post(start)), 201);
  assert.equal(receipt.id, "C0001");
  const summary = await get("case?id=C0001");
  assert.equal(summary.evidence[0].body, undefined);
  const page = await get("evidence?id=C0001&version=1");
  assert.equal(page.items[0].name, "记录 A");
  await take(
    await send(
      "/api/action",
      post(
        {
          action: "assess",
          actor: "county",
          id: "C0001",
          revision: 1,
          minute: 491,
          outcome: "substantiated",
          summary: "调查属实",
          evidenceIds: ["E0001"],
        },
        "http-operation-0002",
      ),
    ),
    201,
  );
  await take(
    await send(
      "/api/action",
      post(
        {
          action: "fine",
          actor: "county",
          id: "C0001",
          revision: 2,
          minute: 492,
          amount: 600,
          reference: "R-1",
        },
        "http-operation-0003",
      ),
    ),
    201,
  );
  await take(
    await send(
      "/api/action",
      post(
        {
          action: "cost",
          actor: "rescue",
          id: "C0001",
          revision: 3,
          minute: 493,
          amount: 7100,
          minutes: 60,
          operationId: "RES-HTTP-1",
        },
        "http-operation-0004",
      ),
    ),
    201,
  );
  await take(
    await send(
      "/api/action",
      post(
        {
          action: "recommend",
          actor: "oversight",
          id: "C0001",
          revision: 4,
          minute: 494,
          deadline: 600,
          requirements: "整改合成风险点",
        },
        "http-operation-0005",
      ),
    ),
    201,
  );
  await take(
    await send(
      "/api/action",
      post(
        {
          action: "remedy",
          actor: "county",
          id: "C0001",
          revision: 5,
          minute: 520,
          percent: 100,
          note: "整改已完成",
        },
        "http-operation-0006",
      ),
    ),
    201,
  );
  await take(
    await send(
      "/api/action",
      post(
        {
          action: "verify",
          actor: "oversight",
          id: "C0001",
          revision: 6,
          minute: 521,
          passed: true,
          summary: "复查完成",
        },
        "http-operation-0007",
      ),
    ),
    201,
  );
  await take(
    await send(
      "/api/action",
      post(
        {
          action: "close",
          actor: "oversight",
          id: "C0001",
          revision: 7,
          minute: 522,
          summary: "核对结案",
        },
        "http-operation-0008",
      ),
    ),
    201,
  );
  const report = await get("dashboard");
  assert.equal(report.dual.administrative, 600);
  assert.equal(report.dual.rescue, 7100);
  assert.equal(report.byStage.find((row) => row.id === "closed").count, 1);
  const response = await send("/api/dashboard.csv");
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-disposition"),
    /mountain-cases.csv/,
  );
  assert.deepEqual(
    [...new Uint8Array(await response.arrayBuffer()).slice(0, 3)],
    [239, 187, 191],
  );
});

test("HTTP 处理不良请求且拒绝回滚，操作号可以在有效内容下重用", async (t) => {
  const { send, get } = await server(t);
  await take(
    await send("/api/action", { method: "POST", body: "plain" }),
    415,
    "format",
  );
  await take(
    await send("/api/action", { ...post({}), body: "{" }),
    400,
    "json",
  );
  await take(
    await send(
      "/api/action",
      post({
        action: "observe",
        actor: "ranger",
        revision: 0,
        minute: 1441,
        source: "x",
        point: "M-A",
        observed: 400,
        summary: "x",
        evidence: { name: "n", kind: "field-note", body: "b" },
      }),
    ),
    422,
    "number",
  );
  const body = {
    action: "observe",
    actor: "ranger",
    revision: 0,
    minute: 490,
    source: "x",
    point: "M-A",
    observed: 480,
    summary: "x",
    evidence: { name: "n", kind: "field-note", body: "b" },
  };
  const created = await take(await send("/api/action", post(body)), 201);
  assert.equal(created.id, "C0001");
  await take(
    await send("/api/action", post({ ...body, point: "M-B" })),
    409,
    "replay",
  );
  assert.equal((await get("cases")).cases.length, 1);
  await get("case?id=C0001", 200);
  await get("evidence?id=C0001&size=1.2", 422, "number");
  await get("case?id=C9999", 404, "missing");
  await get("no-such-view", 404, "path");
  await take(await send("/api/cases", { method: "POST" }), 405, "method");
});

test("安全头、短缓存摘要与版本化脚本缓存契约", async (t) => {
  const { send, root } = await server(t);
  await mkdir(join(root, "js"));
  await writeFile(join(root, "index.html"), "<title>Mountain test</title>");
  await writeFile(join(root, "style.css"), "body{margin:0}");
  await writeFile(join(root, "js/case-x.js"), "export const value=1;");
  const html = await send("/field");
  assert.equal(html.headers.get("cache-control"), "no-store");
  assert.equal(html.headers.get("x-content-type-options"), "nosniff");
  assert.match(await html.text(), /Mountain test/);
  const script = await send("/js/case-x.js");
  assert.match(script.headers.get("cache-control"), /immutable/);
  assert.equal(await script.text(), "export const value=1;");
  const css = await send("/style.css");
  assert.equal(css.headers.get("content-type"), "text/css; charset=utf-8");
});

async function act(send, payload, key) {
  return take(await send("/api/action", post(payload, key)), 201);
}
async function raw(send, path) {
  return send("/api/" + path);
}

test("HTTP 封存申请、核准与授权查阅全程留痕且普通路径不返回正文", async (t) => {
  const { send, get } = await server(t);
  const seal = "合成材料附带的无关家庭联系方式";
  await act(send, {
    action: "observe",
    actor: "ranger",
    revision: 0,
    minute: 490,
    source: "巡护合成",
    point: "M-B",
    observed: 480,
    summary: "合成线索 · " + seal,
    evidence: { name: "目击摘要", kind: "witness-note", body: seal },
  }, "http-seal-0001");
  const second = await act(send, {
    action: "observe",
    actor: "ranger",
    revision: 1,
    minute: 491,
    source: "巡护合成",
    point: "M-C",
    observed: 481,
    summary: "另一案卷",
    evidence: { name: "目击摘要", kind: "witness-note", body: seal },
  }, "http-seal-0002");
  await act(send, {
    action: "assess",
    actor: "county",
    revision: 2,
    minute: 492,
    id: "C0001",
    outcome: "unsubstantiated",
    summary: "调查结论",
    evidenceIds: ["E0001"],
  }, "http-seal-0003");
  await act(send, {
    action: "assess",
    actor: "county",
    revision: 3,
    minute: 493,
    id: second.id,
    outcome: "unsubstantiated",
    summary: "另一结论",
    evidenceIds: ["E0002"],
  }, "http-seal-0004");
  const pending = await get("public-case?id=C0001");
  assert.equal(pending.withdrawals.length, 0);
  assert.equal(pending.reliance.canRely, true);
  assert.equal((await get("case?id=C0001")).redacted, false);
  const requested = await get("case?id=C0001");
  assert.equal(requested.evidence[0].body, undefined);

  await act(send, {
    action: "sealRequest",
    actor: "county",
    revision: 4,
    minute: 494,
    id: "C0001",
    evidenceIds: ["E0001"],
    reason: "原描述附带与案情无关的资料",
    publicSummary: "部分材料限制公开，调查事实仍可核对。",
  }, "http-seal-0005");
  const desk = await get("seals?status=pending");
  assert.equal(desk.seals.length, 1);
  assert.equal(desk.seals[0].id, "S0001");
  assert.deepEqual(desk.seals[0].basis.evidenceIds, ["E0001"]);
  assert.equal(desk.seals[0].copies.length, 0);

  await act(send, {
    action: "sealApprove",
    actor: "oversight",
    revision: 5,
    minute: 495,
    id: "C0001",
    seal: "S0001",
    decision: "approve",
    review: "复核一致",
    reason: "同意限制公开",
  }, "http-seal-0006");
  const approved = await get("seals");
  assert.equal(approved.seals[0].status, "approved");
  assert.equal(approved.seals[0].copies.filter((row) => row.caseId === "C0002" && row.withinScope).length, 1);

  const notice = await get("public-case?id=C0001");
  assert.equal(notice.withdrawals[0].sealId, "S0001");
  assert.equal(notice.withdrawals[0].publicSummary, "部分材料限制公开，调查事实仍可核对。");
  const ordinary = await get("case?id=C0001");
  assert.equal(ordinary.redacted, true);
  assert.equal(ordinary.evidence[0].withdrawn, true);
  assert.equal(JSON.stringify(ordinary).includes(seal), false);
  const body = await get("evidence-body?id=C0001&evidence=E0001");
  assert.equal(body.withdrawn, true);
  assert.equal(body.body, undefined);
  const historical = await get("case?id=C0001&version=4");
  assert.equal(historical.redacted, true);
  assert.equal(historical.evidence[0].withdrawn, true);
  const copy = await get("case?id=C0002");
  assert.equal(copy.redacted, true);
  assert.equal(copy.evidence[0].crossCase, true);
  const search = await get("search?q=" + encodeURIComponent("家庭联系方式"));
  assert.equal(search.total, 0);
  const copies = await get("seal-copies");
  assert.equal(copies.seals[0].copies.filter((row) => row.caseId === "C0002").length, 1);

  await take(
    await send("/api/action", post({
      action: "sealAccess",
      actor: "oversight",
      revision: 6,
      minute: 496,
      id: "C0001",
      seal: "S0001",
      purpose: "复核既有调查事实",
    }, "http-seal-0007")),
    201,
  );
  const accessRow = (await get("seals")).seals[0].accesses[0];
  assert.equal(accessRow.actor, "公益监督");
  assert.equal(accessRow.evidenceIds.join(","), "E0001");
  await get("protected-evidence?id=C0001&seal=S0001&grant=bogus", 403, "grant");
  await get("protected-evidence?id=C0002&seal=S0001", 403, "grant");
});
