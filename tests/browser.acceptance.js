import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { createApp } from "../casework/server.js";
import { session } from "./browser-profile.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
async function start(mode) {
  const server = createApp(resolve("dist", mode));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { server, url: "http://127.0.0.1:" + server.address().port };
}
async function api(page, path, options) {
  return page.evaluate(
    async ([path, options]) => {
      const response = await fetch("/api/" + path, options);
      return { status: response.status, data: await response.json() };
    },
    [path, options],
  );
}
async function workflow(browser, mode) {  const { server, url } = await start(mode),
    clients = [];
  try {
    for (const mobile of [true, false, false]) clients.push(await session(browser, mobile));
    const [fieldDesk, county, rescue] = clients;
    let caseId;
    await fieldDesk.step(
      "线索采集工作台冷开",
      async (page) => {
        await page.goto(url + "/field");
        await page.getByRole("heading", { name: "巡护线索", exact: true }).waitFor();
        await page.locator("[data-revision='0']").waitFor();
      },
      { navigation: true },
    );
    await fieldDesk.step("线索确认已提交但回执丢失", async (page) => {
      await page.getByLabel("线索来源").fill("合成巡护");
      await page.getByLabel("虚构风险点").fill("M-A");
      await page.getByLabel("发现时点").fill("490");
      await page.getByLabel("线索说明").fill("合成步道边界发现重复踩踏痕迹");
      await page.getByLabel("首条证据名称").fill("巡护摘要");
      await page.getByLabel("证据摘要").fill("本地合成证据，不含实地坐标");
      await page.route(
        "**/api/action",
        async (route) => {
          const response = await route.fetch();
          assert.equal(response.status(), 201);
          await route.abort("connectionreset");
        },
        { times: 1 },
      );
      await button(page, "登记线索").click();
      await button(page, "重试原操作").waitFor();
      const accepted = page.waitForResponse((response) => response.url().endsWith("/api/action"));
      await button(page, "重试原操作").click();
      assert.equal((await accepted).status(), 200);
      await page.getByRole("table", { name: "待处理治理线索" }).waitFor();
    });
    const list = await api(fieldDesk.page, "cases");
    caseId = list.data.cases[0].id;
    assert.equal(caseId, "C0001");
    await county.step(
      "属地执法结论引用本案证据",
      async (page) => {
        await page.goto(url + "/county");
        await button(page, "办理 " + caseId).click();
        await page.getByLabel("结论说明").fill("已核对合成现场材料");
        await page
          .getByLabel("证据名称", { exact: true })
          .check()
          .catch(async () => page.locator('input[name="evidenceIds"]').first().check());
        await button(page, "确认调查").click();
        await page.getByText("已确认 · 第 2 版").waitFor();
        const result = await api(page, "case?id=" + caseId);
        assert.equal(result.data.stage, "dual");
        await button(page, "办理 " + caseId).click();
        await page.getByLabel("行政处理金额").fill("800");
        await button(page, "核定行政处理").click();
        await page.getByText("已确认 · 第 3 版").waitFor();
      },
      { navigation: true },
    );
    await rescue.step(
      "救援岗位独立核算费用",
      async (page) => {
        await page.goto(url + "/rescue");
        await button(page, "核算 " + caseId).click();
        await page.getByLabel("合成救援行动编号").fill("RES-DEMO-77");
        await page.getByLabel("救援时长（分钟）").fill("125");
        await page.getByLabel("核定费用").fill("9200");
        await button(page, "确认救援核算").click();
        await page.getByText("已确认 · 第 4 版").waitFor();
      },
      { navigation: true },
    );
    await clients[2].step("监督复查并正式闭环", async (page) => {
      await page.goto(url + "/oversight");
      await button(page, "发出整改要求").click();
      await page.getByText("已确认 · 第 5 版").waitFor();
      const recommended = await api(page, "case?id=" + caseId);
      assert.equal(recommended.data.stage, "remedy", JSON.stringify(recommended));
      await page.goto(url + "/county");
      const resumed = await api(page, "case?id=" + caseId);
      assert.equal(resumed.data.stage, "remedy", JSON.stringify(resumed));
      const currentCases = await api(page, "cases");
      assert.equal(currentCases.data.cases[0].stage, "remedy", JSON.stringify(currentCases));
      await button(page, "刷新联办案卷").click();
      await page.locator('[data-revision="5"]').waitFor();
      assert.match(await page.locator("tr").filter({ hasText: caseId }).innerText(), /整改跟踪/);
      await button(page, "办理 " + caseId).click();
      await page.getByLabel("完成比例").fill("60");
      await page.getByLabel("进度说明").fill("合成警示与巡护整改进行中");
      await button(page, "登记整改进度").click();
      await page.getByText("已确认 · 第 6 版").waitFor();
      await button(page, "办理 " + caseId).click();
      await page.getByLabel("完成比例").fill("100");
      await page.getByLabel("进度说明").fill("合成风险点警示已完成");
      await button(page, "登记整改进度").click();
      await page.getByText("已确认 · 第 7 版").waitFor();
      await page.goto(url + "/oversight");
      await page.getByLabel("复查结论").fill("合成现场已复核");
      await page.getByLabel("确认整改通过").check();
      await button(page, "复查整改").click();
      await page.getByText("已确认 · 第 8 版").waitFor();
      await button(page, "确认闭环").click();
      await page.getByText("已确认 · 第 9 版").waitFor();
    });
    await fieldDesk.step("案卷页面冷开", async (page) => {
      await page.goto(url + "/case?id=" + caseId);
      await page.getByRole("heading", { name: caseId + " · 已闭环" }).waitFor();
      assert.equal(await page.getByText("本地合成证据，不含实地坐标").count(), 0);
    }, true);
    await fieldDesk.step("访客端按需读取调查证据", async (page) => {
      await button(page, "按需查阅证据摘要").click();
      await button(page, "展开 巡护摘要").click();
      await page.getByText("本地合成证据，不含实地坐标").waitFor();
    });
    await clients[2].step("运营首页按需读取趋势与原据", async (page) => {
      await page.goto(url + "/");
      await page.getByRole("heading", { name: "运营总览" }).waitFor();
      assert.equal(await page.locator("canvas").count(), 0);
      await button(page, "查看办理趋势").click();
      await page.locator("canvas").waitFor();
      await button(page, "展开批次原据").click();
      await page.getByRole("table", { name: "冻结范围内的办理事件" }).waitFor();
      const response = page.waitForEvent("download");
      await page.getByRole("link", { name: "下载当班 CSV" }).click();
      const download = await response;
      assert.ok(download.suggestedFilename().endsWith(".csv"));
    });
    await fieldDesk.step("封存前普通案卷与旧摘要", async (page) => {
      await page.goto(url + "/case?id=" + caseId);
      await page.getByRole("heading", { name: caseId + " · 已闭环" }).waitFor();
      await page.locator("dt", { hasText: "公开状态" }).waitFor();
      await button(page, "按需查阅证据摘要").click();
      await page.getByText("原始证据 · 第 9 版").waitFor();
      assert.equal(await page.getByText("已限制公开 · S0001").count(), 0);
      assert.equal(await page.getByText("本地合成证据，不含实地坐标").count(), 0);
    }, true);
    await county.step("提交限制公开申请", async (page) => {
      await page.goto(url + "/case?id=" + caseId);
      await page.getByRole("heading", { name: caseId + " · 已闭环" }).waitFor();
      await button(page, "申请限制公开").click();
      await page.getByLabel("拟限制公开的证据编号").selectOption("E0001");
      await page.getByLabel("可继续公开摘要").fill("该案卷部分材料限制公开，调查事实仍可核对。");
      await button(page, "提交封存申请").click();
      await page.getByText("封存申请已提交").waitFor();
    }, true);
    await clients[2].step("监督岗位核准封存并查阅受保护原件", async (page) => {
      await page.goto(url + "/oversight");
      await button(page, "打开封存核准台").click();
      await page.getByRole("heading", { name: "S0001 · 待核准" }).waitFor();
      await page.getByLabel("核准结论").selectOption("approve");
      await page.getByLabel("可继续公开摘要").fill("该案卷部分材料限制公开，调查事实仍可核对。");
      await page.getByLabel("复核说明").fill("复核原件摘要与调查引用一致");
      await page.getByLabel("核准说明").fill("同意限制公开正文并保留撤回留痕");
      await button(page, "提交核准意见").click();
      await page.getByText("已记录核准意见").waitFor();
      await page.getByRole("heading", { name: "S0001 · 已核准" }).waitFor();
      await button(page, "申请查阅受保护原件").click();
      await page.getByText("本地合成证据，不含实地坐标").waitFor();
      await page.getByText("封存理由：原描述附带与案情无关的资料").waitFor();
    }, { navigation: true });
    await fieldDesk.step("封存后普通案卷冷开只见撤回留痕", async (page) => {
      await page.goto(url + "/case?id=" + caseId);
      await page.getByRole("heading", { name: caseId + " · 已闭环" }).waitFor();
      await page.getByRole("heading", { name: "限制公开说明" }).waitFor();
      assert.equal(await page.getByText("本地合成证据，不含实地坐标").count(), 0);
      await button(page, "按需查阅证据摘要").click();
      await page.getByText("已限制公开 · S0001").waitFor();
      assert.equal(await page.getByText("本地合成证据，不含实地坐标").count(), 0);
    }, true);
    const summary = (await api(rescue.page, "dashboard")).data;
    assert.equal(summary.total, 1);
    assert.equal(summary.dual.administrative, 800);
    assert.equal(summary.dual.rescue, 9200);
    assert.equal(summary.byStage.find((row) => row.id === "closed").count, 1);
    const profiles = await Promise.all(clients.map((item) => item.finish()));
    for (const profile of profiles) {
      assert.deepEqual(profile.errors, []);
      assert.ok(profile.steps.every((row) => !row.overflow));
    }
    return {
      summary,
      profiles,
      case: await api(rescue.page, "case?id=" + caseId),
      notice: await api(rescue.page, "public-case?id=" + caseId),
    };
  } finally {
    await Promise.all(clients.map((item) => item.close()));
    await new Promise((done) => server.close(done));
  }
}
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
try {
  const manifest = JSON.parse(await readFile("dist/split/manifest.json", "utf8"));
  const split = await workflow(browser, "split"),
    single = await workflow(browser, "single");
  assert.deepEqual(split.summary, single.summary);
  assert.deepEqual(split.case.data, single.case.data);
  const first = split.profiles[0].steps[0],
    bytes = first.scripts.bytes,
    full = single.profiles[0].steps[0].scripts.bytes;
  assert.ok(bytes < full * 0.72);
  const files = new Set(
    manifest.chunks
      .filter((row) => first.scripts.rows.some((item) => item.path === row.path))
      .flatMap((row) => row.modules),
  );
  for (const file of [
    "portal/county.js",
    "portal/rescue.js",
    "portal/oversight.js",
    "portal/chart.js",
    "portal/case-detail.js",
  ])
    assert.equal(files.has(file), false);
  assert.ok(
    split.profiles[0].steps.some((step) =>
      step.api.rows.some((row) => row.path === "/api/evidence-body"),
    ),
  );
  const coldOpen = split.profiles[0].steps.find((step) => step.title === "封存后普通案卷冷开只见撤回留痕");
  assert.ok(coldOpen, "缺少封存后普通案卷读取步骤");
  assert.ok(coldOpen.scripts.bytes < 14 * 1024, "普通案卷冷开脚本应低于 14 KiB");
  assert.equal(
    coldOpen.api.rows.some((row) => row.path === "/api/evidence-body"),
    false,
    "普通案卷读取不应请求受保护正文",
  );
  const protectedStep = split.profiles[2].steps.find(
    (step) => step.title === "监督岗位核准封存并查阅受保护原件",
  );
  assert.ok(protectedStep, "缺少授权复核步骤");
  assert.ok(
    protectedStep.api.rows.some((row) => row.path === "/api/protected-evidence"),
    "授权复核应请求受保护原件",
  );
  const before = split.profiles[0].steps.find((step) => step.title === "封存前普通案卷与旧摘要");
  const after = coldOpen;
  assert.ok(after.api.bytes > before.api.bytes, "封存后普通读取应比封存前多出撤回留痕数据");
  assert.equal(split.notice.data.withdrawals.length, 1);
  assert.equal(split.notice.data.withdrawals[0].sealId, "S0001");
  assert.deepEqual(split.notice.data, single.notice.data);
  console.log(
    JSON.stringify(
      {
        chromium: browser.version(),
        firstScreen: { split: bytes, single: full },
        split: split.profiles,
        single: single.profiles,
        summary: split.summary,
        notice: split.notice.data,
        resourceDiffs: {
          beforeSeal: { api: before.api.bytes, scripts: before.scripts.bytes },
          afterSeal: { api: after.api.bytes, scripts: after.scripts.bytes },
          protectedReview: {
            api: protectedStep.api.bytes,
            scripts: protectedStep.scripts.bytes,
          },
        },
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
