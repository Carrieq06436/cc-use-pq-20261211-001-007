import { button, el, field, form, input, metrics, panel, status, table, minute } from "./ui.js";
import { get, operate, query } from "./api.js";

const statusLabel = { pending: "待核准", approved: "已核准", rejected: "未核准" };

function copyTable(seal) {
  return table(
    "跨案同源核对",
    ["案卷", "证据", "材料", "核准范围", "调查引用", "说明"],
    seal.copies.map((copy) => [
      copy.caseId + " / " + copy.evidenceId,
      copy.name,
      copy.digest.slice(0, 10),
      copy.withinScope ? "在范围内" : "范围外",
      copy.cited ? "已引用" : "未引用",
      copy.note,
    ]),
  );
}

function pendingCard(seal, revision, now, send) {
  return panel(
    el("h3", {}, seal.id + " · " + statusLabel[seal.status]),
    el("p", {}, seal.caseId + " · " + seal.reason),
    el("p", { class: "muted" }, "申请 " + seal.requestedBy + " · " + minute(seal.requestedAt)),
    seal.basis
      ? panel(
          el("h4", {}, "既有调查依据"),
          el("p", {}, seal.basis.outcome + " · " + seal.basis.summary),
          el("p", { class: "muted" }, "引用 " + seal.basis.evidenceIds.join("、") + " · 封印 " + seal.basis.seal?.slice(0, 12)),
        )
      : status("尚无调查依据"),
    form(
      [
        field("核准结论", (() => {
          const s = document.createElement("select");
          s.name = "decision";
          for (const [value, label] of [["approve", "核准封存"], ["reject", "不予核准"]])
            s.append(el("option", { value }, label));
          return s;
        })()),
        field("可继续公开摘要", el("textarea", { name: "publicSummary" }, seal.publicSummary)),
        field("复核说明", input("review", "复核原件摘要与调查引用一致", { required: true })),
        field("核准说明", el("textarea", { name: "reason", required: true }, "同意限制公开正文，保留撤回留痕")),
      ],
      "提交核准意见",
      (values) =>
        send({
          action: "sealApprove",
          actor: "oversight",
          revision,
          minute: now,
          id: seal.caseId,
          seal: seal.id,
          decision: values.decision,
          publicSummary: values.publicSummary,
          review: values.review,
          reason: values.reason,
        }),
    ),
  );
}

function approvedCard(seal, revision, now, send, signal) {
  const area = el("div"),
    open = button("申请查阅受保护原件");
  open.addEventListener("click", async () => {
    open.disabled = true;
    try {
      const result = await operate({
        action: "sealAccess",
        actor: "oversight",
        revision,
        minute: now,
        id: seal.caseId,
        seal: seal.id,
        purpose: "复核既有调查事实与原件摘要",
      });
      const token = result.grant,
        grant = await get("protected-evidence?" + query({ id: seal.caseId, seal: seal.id, grant: token }));
      area.replaceChildren(
        metrics([
          ["授权岗位", grant.grant.department],
          ["授权时点", minute(grant.grant.minute)],
          ["到期时点", minute(grant.grant.expiresAt)],
          ["核准范围", grant.seal.scope.length],
        ]),
        el("p", {}, "封存理由：" + grant.seal.reason),
        table(
          "核准范围",
          ["证据", "材料", "摘要"],
          grant.seal.scope.map((row) => [row.evidenceId, row.name, row.digest.slice(0, 12)]),
        ),
        ...grant.evidence.map((file) =>
          panel(el("h4", {}, file.name + " · " + file.kind), el("p", {}, file.body), el("p", { class: "muted" }, file.digest)),
        ),
        table(
          "核准留痕",
          ["结论", "岗位", "时点", "说明"],
          grant.seal.decisions.map((row) => [statusLabel[row.status] ?? row.status, row.by, minute(row.minute), row.note]),
        ),
      );
    } catch (error) {
      area.replaceChildren(status(error.message, true));
    } finally {
      open.disabled = false;
    }
  });
  return panel(
    el("h3", {}, seal.id + " · 已核准"),
    el("p", {}, seal.caseId + " · " + seal.reason),
    el("p", {}, "核准 " + seal.approvedBy + " · " + minute(seal.approvedAt)),
    el("p", {}, seal.publicSummary),
    table(
      "核准留痕",
      ["结论", "岗位", "时点", "说明"],
      seal.decisions.map((row) => [statusLabel[row.status] ?? row.status, row.by, minute(row.minute), row.note]),
    ),
    copyTable(seal),
    panel(open, area),
  );
}

export async function renderSeals(root, signal) {
  const data = await get("seals", { signal });
  if (signal.aborted) return;
  const feedback = el("div", { "aria-live": "polite" });
  const refreshButton = button("刷新封存台");
  let generation = 0;
  async function load() {
    const current = ++generation;
    refreshButton.disabled = true;
    try {
      const page = await get("seals", { signal });
      if (signal.aborted || current !== generation) return;
      const send = async (payload) => {
        try {
          await operate(payload);
          feedback.replaceChildren(status("已记录核准意见。"));
          await load();
        } catch (error) {
          if (!signal.aborted) feedback.replaceChildren(status(error.message, true));
        }
      };
      const pending = page.seals.filter((row) => row.status === "pending"),
        approved = page.seals.filter((row) => row.status === "approved");
      root.replaceChildren(
        metrics([
          ["待核准", pending.length],
          ["已核准", approved.length],
          ["封存记录", page.seals.length],
        ]),
        feedback,
        ...pending.map((seal) => pendingCard(seal, page.revision, page.minute, send)),
        ...approved.map((seal) => approvedCard(seal, page.revision, page.minute, send, signal)),
      );
    } catch (error) {
      if (!signal.aborted) root.replaceChildren(status(error.message, true));
    } finally {
      refreshButton.disabled = false;
    }
  }
  refreshButton.addEventListener("click", load);
  root.replaceChildren(el("h2", {}, "封存核准台"), refreshButton, el("div"));
  await load();
}
