import { button, el, metrics, panel, status, table, minute } from "./ui.js";
import { get, query } from "./api.js";

function tracedEvidence(files) {
  return table(
    "证据目录",
    ["编号", "材料", "公开状态"],
    files.map((file) => [
      file.id,
      file.withdrawn ? "该材料已限制公开" : file.name,
      file.withdrawn
        ? "撤回留痕 " + file.sealId + (file.crossCase ? " · 跨案同源" : "")
        : "可公开元数据",
    ]),
  );
}

export async function openEvidence(target, id, version, signal) {
  const page = await get("evidence?" + query({ id, version, size: 5 }), {
    signal,
  });
  const list = el("div");
  for (const file of page.items) {
    if (file.withdrawn) {
      list.append(
        panel(
          el("h3", {}, "已限制公开 · " + file.sealId),
          el("p", {}, "核准时点 " + minute(file.approvedAt) + " · 撤回留痕保留"),
          el("p", {}, file.publicSummary),
        ),
      );
      continue;
    }
    const reveal = button("展开 " + file.name),
      body = el("div");
    reveal.addEventListener("click", async () => {
      reveal.disabled = true;
      try {
        const content = await get("evidence-body?" + query({ id, version, evidence: file.id }), { signal });
        if (signal.aborted) return;
        if (content.withdrawn) {
          body.replaceChildren(
            status("该材料已限制公开 · " + content.sealId),
            el("p", {}, content.publicSummary),
          );
        } else {
          body.replaceChildren(el("p", {}, content.body), el("p", { class: "muted" }, content.digest));
        }
        reveal.hidden = true;
      } catch (error) {
        if (!signal.aborted) body.replaceChildren(status(error.message, true));
      } finally {
        reveal.disabled = false;
      }
    });
    list.append(panel(el("h3", {}, file.name + " · " + file.kind), el("p", {}, "来源 " + file.author + " · " + minute(file.created)), reveal, body));
  }
  target.replaceChildren(el("h2", {}, "原始证据 · 第 " + version + " 版"), list);
}
export async function detail(root, signal) {
  const id = new URLSearchParams(location.search).get("id");
  const data = await get("case?" + query({ id }), { signal });
  if (signal.aborted) return;
  const evidence = el("div"),
    show = button("按需查阅证据摘要");
  show.addEventListener("click", async () => {
    show.disabled = true;
    try {
      await openEvidence(evidence, id, data.revision, signal);
      show.hidden = true;
    } catch (error) {
      if (!signal.aborted) evidence.replaceChildren(status(error.message, true));
    } finally {
      show.disabled = false;
    }
  });
  const events = table(
    "案卷状态事件",
    ["版次", "时点", "办理", "阶段", "部门"],
    data.events.map((row) => [row.sequence, minute(row.minute), row.action, row.stage, row.actor]),
  );
  const assessment = data.assessment ? panel(el("h2", {}, "调查结论"), el("p", {}, data.assessment.summary), el("p", {}, data.assessment.outcome), el("p", { class: "muted" }, "引用证据封印 " + data.assessment.seal)) : null;
  const redaction = data.redaction.sealed
    ? panel(
        el("h2", {}, "限制公开说明"),
        el("p", {}, "本页仅展示撤回留痕与可继续公开的摘要。原始材料正文不在普通查询中返回。"),
        el("p", {}, data.summary),
      )
    : null;
  const reliance = panel(
    el("h2", {}, "调查事实可用性"),
    el("p", {}, data.reliance.canRely ? "可继续依赖已确认事实" : "不能视为已确认事实"),
    el("p", { class: "muted" }, data.reliance.reason),
    data.reliance.sealedCitations.length
      ? el("p", {}, "调查引用中有 " + data.reliance.sealedCitations.length + " 项已限制公开，但确认封印仍可核对。")
      : null,
  );
  const requestArea = el("div"),
    request = button("申请限制公开");
  request.addEventListener("click", async () => {
    request.disabled = true;
    try {
      const { render } = await import("./seal-request.js");
      await render(requestArea, data, signal);
      request.hidden = true;
    } catch (error) {
      if (!signal.aborted) requestArea.replaceChildren(status(error.message, true));
    } finally {
      request.disabled = false;
    }
  });
  root.replaceChildren(
    el("h1", {}, data.id + " · " + data.status),
    panel(
      el("p", {}, data.source + " · " + data.point),
      metrics([
        ["发现", minute(data.observed)],
        ["登记", minute(data.created)],
        ["证据条数", data.evidenceCount],
        ["证据封印", data.evidenceSeal?.slice(0, 12)],
        ["公开状态", data.redacted ? "限制公开" : "可公开"],
      ]),
      el("p", {}, data.summary),
    ),
    redaction,
    assessment,
    reliance,
    panel(tracedEvidence(data.evidence)),
    panel(show, evidence),
    panel(request, requestArea),
    events,
  );
}
