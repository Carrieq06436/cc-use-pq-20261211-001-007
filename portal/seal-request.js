import { button, el, field, form, panel, status, minute } from "./ui.js";
import { get, operate, query } from "./api.js";

export function render(root, data, signal) {
  const body = el("div"),
    chosen = el(
      "select",
      { name: "evidenceIds", multiple: true },
      data.assessment?.evidenceIds.map((id) => {
        const file = data.evidence.find((item) => item.id === id);
        return el("option", { value: id }, id + " · " + (file?.name ?? "已引用材料"));
      }) ?? [],
    );
  const row = data.assessment
    ? form(
        [
          field("拟限制公开的证据编号", chosen),
          field("限制公开理由", el("textarea", { name: "reason", required: true }, "原描述附带与案情无关的资料")),
          field("可继续公开摘要", el("textarea", { name: "publicSummary", required: true }, "该案卷涉及合成风险点的调查，部分材料限制公开。")),
        ],
        "提交封存申请",
        async (values) => {
          try {
            const evidenceIds = [...chosen.selectedOptions].map((node) => node.value);
            await operate({
              action: "sealRequest",
              actor: "county",
              revision: data.revision,
              minute: data.minute ?? 480,
              id: data.id,
              evidenceIds,
              reason: values.reason,
              publicSummary: values.publicSummary,
            });
            body.replaceChildren(status("封存申请已提交，等待公益监督核准。"));
          } catch (error) {
            body.replaceChildren(status(error.message, true));
          }
        },
      )
    : status("调查结论形成后才能申请限制公开。");
  const desk = button("查看封存进度");
  desk.addEventListener("click", async () => {
    desk.disabled = true;
    try {
      const seals = await get("seals?" + query({ case: data.id }), { signal });
      body.replaceChildren(
        panel(
          el("h3", {}, "本卷封存记录"),
          ...seals.seals.map((seal) =>
            panel(
              el("p", {}, seal.id + " · " + seal.status),
              el("p", { class: "muted" }, seal.reason),
              el("p", {}, "申请 " + seal.requestedBy + " · " + minute(seal.requestedAt)),
              el("p", {}, seal.publicSummary),
            ),
          ),
        ),
      );
    } catch (error) {
      if (!signal.aborted) body.replaceChildren(status(error.message, true));
    } finally {
      desk.disabled = false;
    }
  });
  root.replaceChildren(panel(el("h2", {}, "限制公开申请"), row, desk, body));
}
