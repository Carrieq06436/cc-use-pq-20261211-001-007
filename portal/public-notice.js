import { el, link, panel, status, table, minute } from "./ui.js";
import { get, query } from "./api.js";

export function noticePanel(notice) {
  return panel(
    el("h2", {}, notice.id + " · 限制公开说明"),
    el("p", {}, "普通查询仅保留必要的撤回留痕与可继续公开的摘要，原始正文不在普通路径返回。"),
    notice.withdrawals.length
      ? table(
          "撤回留痕",
          ["封存编号", "核准时点", "范围", "可继续公开摘要"],
          notice.withdrawals.map((trace) => [
            trace.sealId,
            minute(trace.approvedAt),
            trace.crossCase ? "跨案同源 " + trace.evidenceIds.join("、") : trace.evidenceIds.join("、"),
            trace.publicSummary,
          ]),
        )
      : status("本卷没有已核准的限制公开记录。"),
  );
}

export async function showPublicNotice(root, id, signal) {
  const notice = await get("public-case?" + query({ id }), { signal });
  if (signal.aborted) return;
  root.replaceChildren(
    el("h1", {}, "公开案卷摘要"),
    noticePanel(notice),
    panel(el("p", {}, "调查事实可用性：" + (notice.reliance.canRely ? "可继续依赖已确认事实" : "不能视为已确认事实")), el("p", { class: "muted" }, notice.reliance.reason)),
    link("返回运营总览", "/"),
  );
}

export async function showPublishedNotice(root, signal) {
  const index = await get("published", { signal });
  if (signal.aborted) return;
  const batches = await Promise.all(
    index.names.map((name) => get("freeze?" + query({ name }), { signal })),
  );
  if (signal.aborted) return;
  root.replaceChildren(
    el("h2", {}, "已发布批次"),
    ...(batches.length
      ? batches.map((report) =>
          panel(
            el("h3", {}, report.name),
            el("p", { class: "muted" }, "冻结版次 " + report.version + " · 冻结时点 " + minute(report.minute)),
            report.withdrawals.length
              ? table(
                  "冻结批次中的撤回留痕",
                  ["案号", "封存编号", "核准时点", "可继续公开摘要"],
                  report.withdrawals.map((trace) => [trace.caseId, trace.sealId, minute(trace.approvedAt), trace.publicSummary]),
                )
              : status("该批次没有已核准的限制公开记录。"),
          ),
        )
      : [status("还没有冻结的发布批次。")]),
  );
}
