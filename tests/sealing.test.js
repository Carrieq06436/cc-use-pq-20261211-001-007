import assert from "node:assert/strict";
import test from "node:test";
import { attachment } from "../intake/evidence.js";
import { detail, evidencePage, attachmentBody, list } from "../casework/projections.js";
import { search } from "../casework/search.js";
import { integrity } from "../casework/integrity.js";
import { freeze, published, dashboard } from "../casework/report.js";
import { reconcile } from "../casework/reconciliation.js";
import {
  originalView,
  publicSeals,
  releasedSeals,
  sealCopies,
  sealDesk,
  sealDetail,
} from "../casework/sealing.js";
import { harness } from "./scenario.js";

const sensitive = "合成材料附带无关家庭联系方式";
const publicText = "调查事实仍可核对，正文限制公开。";

function planted() {
  const app = harness(),
    first = app.observe({
      summary: "合成步道线索 · " + sensitive,
    });
  app.step("evidence", {
    actor: "ranger",
    id: first.id,
    minute: 492,
    evidence: {
      name: "目击摘要",
      kind: "witness-note",
      body: sensitive,
    },
  });
  const second = app.observe({ point: "M-B", summary: "另一案卷线索" });
  app.step("evidence", {
    actor: "ranger",
    id: second.id,
    minute: 493,
    evidence: {
      name: "目击摘要",
      kind: "witness-note",
      body: sensitive,
    },
  });
  app.assess(first.id, "unsubstantiated");
  app.assess(second.id, "unsubstantiated");
  return { app, first: first.id, second: second.id };
}

test("封存申请核准前保留历史引用，核准后普通读取只见撤回留痕", () => {
  const { app, first } = planted();
  const requested = app.seal(first, ["E0001", "E0002"], { publicSummary: publicText });
  assert.equal(requested.revision, 7);
  const pending = app.state();
  assert.equal(pending.cases[first].seals[0].status, "pending");
  assert.equal(detail(pending, first).redacted, false);
  assert.equal(detail(pending, first).evidence[0].body, undefined);
  assert.ok(detail(pending, first).evidence[0].name);
  assert.equal(attachmentBody(pending, first, "E0002").body, sensitive);
  assert.equal(detail(pending, first).reliance.canRely, true);
  assert.equal(publicSeals(pending, first).withdrawals.length, 0);

  app.approve(first, "S0001");
  const approved = app.state();
  assert.equal(approved.cases[first].seals[0].status, "approved");
  const meta = detail(approved, first);
  assert.equal(meta.redacted, true);
  assert.equal(meta.summary, publicText);
  assert.equal(meta.evidence[0].withdrawn, true);
  assert.equal(meta.evidence[0].name, undefined);
  assert.equal(JSON.stringify(meta).includes(sensitive), false);
  assert.equal(attachmentBody(approved, first, "E0001").withdrawn, true);
  assert.equal(attachmentBody(approved, first, "E0001").body, undefined);
  const notice = publicSeals(approved, first);
  assert.equal(notice.withdrawals[0].sealId, "S0001");
  assert.equal(notice.withdrawals[0].publicSummary, publicText);
  assert.deepEqual(notice.withdrawals[0].evidenceIds, ["E0001", "E0002"]);
  assert.equal(JSON.stringify(notice).includes(sensitive), false);
  assert.equal(JSON.stringify(list(approved)).includes(sensitive), false);
  assert.equal(search(approved, { query: "家庭联系方式" }).total, 0);
  assert.equal(search(approved, { query: publicText }).total, 2);
  assert.equal(integrity(approved).failed, 0);
});

test("较早复制到另一案的相同来源摘录同样落入核准范围并可追到封存理由", () => {
  const { app, first, second } = planted();
  app.seal(first, ["E0001", "E0002"], { publicSummary: publicText });
  app.approve(first, "S0001");
  const state = app.state();
  const copy = detail(state, second);
  assert.equal(copy.redacted, true);
  assert.equal(copy.evidence[0].withdrawn, true);
  assert.equal(copy.evidence[0].crossCase, true);
  assert.equal(copy.evidence[0].sealId, "S0001");
  assert.equal(publicSeals(state, second).withdrawals[0].crossCase, true);
  const copies = sealCopies(state, state.cases[first].seals[0]);
  const external = copies.filter((row) => row.caseId === second);
  assert.equal(external.length, 2);
  assert.ok(external.every((row) => row.withinScope && row.cited));
  const released = releasedSeals(state);
  assert.equal(released.length, 1);
  assert.equal(released[0].sealId, "S0001");
  assert.equal(released[0].copies.filter((row) => row.caseId === second).length, 2);
  const grant = app.grant(second, "S0001").grant;
  const viewing = originalView(app.state(), second, "S0001", null, grant);
  assert.equal(viewing.seal.reason, "原描述附带与案情无关的资料");
  assert.equal(viewing.evidence.length, 2);
  assert.equal(viewing.evidence.find((row) => row.id === "E0004").body, sensitive);
  assert.deepEqual(
    viewing.evidence.map((row) => row.id),
    ["E0003", "E0004"],
  );
});

test("正办理调查不能依赖未确认事实，已确认案卷封存后仍可核对确认封印", () => {
  const { app, first } = planted();
  const third = app.observe({ point: "M-C", summary: "仍在调查的合成线索" });
  app.step("investigate", { actor: "county", id: third.id, minute: 495, summary: "启动合成调查" });
  const open = app.state();
  assert.equal(detail(open, third.id).reliance.confirmed, false);
  assert.equal(detail(open, third.id).reliance.canRely, false);
  assert.equal(detail(open, first).reliance.canRely, true);
  app.seal(first, ["E0001", "E0002"]);
  app.approve(first, "S0001");
  const sealed = app.state();
  const reliance = detail(sealed, first).reliance;
  assert.equal(reliance.confirmed, true);
  assert.equal(reliance.canRely, true);
  assert.equal(reliance.verified, true);
  assert.equal(reliance.sealedCitations.length, 2);
  assert.equal(JSON.stringify(reliance).includes(sensitive), false);
});

test("授权查阅只返回核准范围，越权、未核准与外案请求均被拒绝", () => {
  const { app, first, second } = planted();
  app.reject("sealAccess", { actor: "oversight", id: first, seal: "S0001", purpose: "未核准" }, "seal");
  app.seal(first, ["E0001", "E0002"]);
  app.reject("sealAccess", { actor: "oversight", id: first, seal: "S0001", purpose: "未核准" }, "seal");
  app.approve(first, "S0001");
  const before = app.state();
  const receipt = app.grant(first, "S0001");
  const state = app.state();
  const view = originalView(state, first, "S0001", null, receipt.grant);
  assert.deepEqual(
    view.evidence.map((row) => row.id),
    ["E0001", "E0002"],
  );
  assert.equal(view.basis.canRely, true);
  assert.equal(view.seal.reason, "原描述附带与案情无关的资料");
  assert.deepEqual(
    view.seal.decisions.map((row) => row.status),
    ["pending", "approved"],
  );
  assert.equal(view.grant.actor, "公益监督");
  assert.throws(() => originalView(state, first, "S0001", "E9999", receipt.grant), {
    code: "scope",
  });
  assert.throws(() => originalView(state, second, "S0001", null, receipt.grant), {
    code: "grant",
  });
  assert.throws(() => originalView(state, first, "S0001", null, "G999999"), {
    code: "grant",
  });
  const dup = app.grant(first, "S0001", { evidenceIds: ["E0002"] });
  const narrow = originalView(app.state(), first, "S0001", "E0002", dup.grant);
  assert.deepEqual(
    narrow.evidence.map((row) => row.id),
    ["E0002"],
  );
  assert.equal(before.cases[first].seals[0].accesses.length, 0);
  assert.equal(app.state().cases[first].seals[0].accesses.length, 2);
  assert.equal(JSON.stringify(app.state().cases[first].seals[0].accesses[0]).includes(sensitive), false);
});

test("复核申请封存的条件、角色与阶段边界", () => {
  const app = harness(),
    { id } = app.observe(),
    other = app.observe({ point: "M-B" });
  app.reject(
    "sealRequest",
    { actor: "county", id, evidenceIds: ["E0001"], reason: "尚未调查", publicSummary: "摘要" },
    "seal",
  );
  app.assess(id);
  app.reject(
    "sealRequest",
    { actor: "rescue", id, evidenceIds: ["E0001"], reason: "无权限", publicSummary: "摘要" },
    "role",
  );
  app.reject(
    "sealRequest",
    {
      actor: "county",
      id,
      evidenceIds: [app.state().cases[other.id].evidence[0].id],
      reason: "外案证据",
      publicSummary: "摘要",
    },
    "evidence",
  );
  app.seal(id, ["E0001"]);
  app.reject(
    "sealRequest",
    { actor: "county", id, evidenceIds: ["E0001"], reason: "重复", publicSummary: "摘要" },
    "seal",
  );
  app.reject(
    "sealApprove",
    { actor: "county", id, seal: "S0001", decision: "approve", review: "复核", reason: "同意" },
    "role",
  );
  app.reject(
    "sealApprove",
    { actor: "oversight", id, seal: "S9999", decision: "approve", review: "复核", reason: "同意" },
    "seal",
  );
  app.reject(
    "sealApprove",
    { actor: "oversight", id, seal: "S0001", decision: "maybe", review: "复核", reason: "同意" },
    "decision",
  );
  app.approve(id, "S0001", "reject");
  assert.equal(app.state().cases[id].seals[0].status, "rejected");
  assert.equal(detail(app.state(), id).redacted, false);
  const again = app.seal(id, ["E0001"], { publicSummary: "第二次公开摘要" });
  assert.equal(again.id, id);
});

test("普通历史读取不因回退版次绕过已核准封存", () => {
  const { app, first } = planted();
  const beforeSeal = structuredClone(app.state());
  app.seal(first, ["E0001", "E0002"], { publicSummary: publicText });
  app.approve(first, "S0001");
  const current = app.state();
  const oldDetail = detail(beforeSeal, first);
  assert.equal(oldDetail.redacted, false);
  assert.equal(oldDetail.evidence[0].name, "入口踏痕记录");
  assert.equal(attachmentBody(beforeSeal, first, "E0001").body, "中性合成记录说明");
  const currentNotice = publicSeals(current, first);
  assert.equal(currentNotice.withdrawals[0].sealId, "S0001");
  assert.equal(evidencePage(current, first, { size: 8 }).items[0].withdrawn, true);
  assert.equal(evidencePage(current, first, { size: 8 }).total, 2);
});

test("发布批次与核对视图同样只展示撤回留痕", () => {
  const app = harness(),
    { id: first } = app.observe({ summary: "合成步道线索 · " + sensitive });
  app.step("evidence", {
    actor: "ranger",
    id: first,
    minute: 492,
    evidence: { name: "目击摘要", kind: "witness-note", body: sensitive },
  });
  app.assess(first);
  app.fine(first, 500);
  app.cost(first, 900);
  app.recommend(first);
  app.remedy(first);
  app.verify(first);
  app.close(first);
  const frozen = freeze(app.state(), {
    name: "shift-seal-1",
    version: app.state().revision,
  });
  assert.equal(frozen.records[0].withdrawal.length, 0);
  app.seal(first, ["E0001"], { publicSummary: publicText });
  const pending = published(app.state(), "shift-seal-1");
  assert.equal(pending.withdrawals.length, 0);
  app.approve(first, "S0001");
  const state = app.state();
  const report = published(state, "shift-seal-1");
  assert.equal(report.withdrawals.length, 1);
  assert.equal(report.withdrawals[0].publicSummary, publicText);
  assert.equal(report.records[0].withdrawal.length, 0);
  const board = dashboard(state);
  assert.equal(JSON.stringify(board).includes(sensitive), false);
  assert.ok(board.concerns.every((row) => !row.label.includes(sensitive)));
  const audit = reconcile(state);
  assert.equal(audit.seals.length, 1);
  assert.equal(audit.seals[0].copies.filter((row) => row.withinScope).length, 1);
  assert.equal(audit.seals[0].outsideScope, 0);
  assert.equal(audit.consistent, true);
});

test("封存台与封存详情提供依据、范围、留痕和跨案副本", () => {
  const { app, first, second } = planted();
  app.seal(first, ["E0001", "E0002"], { publicSummary: publicText });
  const pendingDesk = sealDesk(app.state(), { status: "pending" });
  assert.equal(pendingDesk.seals.length, 1);
  assert.equal(pendingDesk.seals[0].basis.outcome, "unsubstantiated");
  assert.deepEqual(pendingDesk.seals[0].basis.evidenceIds, ["E0001", "E0002"]);
  assert.equal(pendingDesk.seals[0].copies.length, 0);
  app.approve(first, "S0001");
  const desk = sealDesk(app.state());
  assert.equal(desk.seals[0].status, "approved");
  assert.equal(desk.seals[0].copies.some((row) => row.caseId === second && row.withinScope), true);
  assert.equal(desk.seals[0].decisions.length, 2);
  const detailView = sealDetail(app.state(), "S0001");
  assert.equal(detailView.approvedBy, "公益监督");
  assert.equal(detailView.publicSummary, publicText);
  assert.equal(JSON.stringify(detailView).includes(sensitive), false);
  assert.throws(() => sealDetail(app.state(), "S9999"), { code: "missing" });
});

test("宽泛的案卷摘要仅保留可公开摘要", () => {
  const app = harness(),
    { id } = app.observe({ summary: "线索描述包含无关资料" });
  app.assess(id);
  app.seal(id, ["E0001"], { publicSummary: "可公开摘要" });
  app.approve(id, "S0001");
  assert.equal(detail(app.state(), id).summary, "可公开摘要");
  assert.equal(search(app.state(), { query: "无关资料" }).total, 0);
  assert.equal(search(app.state(), { query: "可公开摘要" }).total, 1);
});

test("同名不同摘要的摘录不会被误纳入核准范围", () => {
  const app = harness(),
    first = app.observe({ summary: "原始线索" });
  app.step("evidence", {
    actor: "ranger",
    id: first.id,
    minute: 492,
    evidence: { name: "同名摘录", kind: "witness-note", body: "原始内容" },
  });
  const second = app.observe({ point: "M-B", summary: "另一线索" });
  app.step("evidence", {
    actor: "ranger",
    id: second.id,
    minute: 493,
    evidence: { name: "同名摘录", kind: "witness-note", body: "不同内容" },
  });
  app.assess(first.id);
  app.assess(second.id);
  app.seal(first.id, ["E0002"], { publicSummary: publicText });
  app.approve(first.id, "S0001");
  const state = app.state();
  const copies = sealCopies(state, state.cases[first.id].seals[0]);
  const sameName = copies.filter((row) => row.name === "同名摘录" && row.caseId === second.id);
  assert.equal(sameName.length, 1);
  assert.equal(sameName[0].withinScope, false);
  assert.equal(detail(state, second.id).evidence[0].withdrawn, undefined);
  assert.equal(releasedSeals(state)[0].copies.filter((row) => !row.withinScope).length, 1);
});
