import { stages } from "../intake/catalog.js";
import { choose, number } from "../intake/guards.js";
import { classifySignal } from "../intake/triage.js";
import { fileMeta, reliance, sealPolicy, withdrawalSummary, withdrawalTraces } from "./sealing.js";

function summary(record, policy) {
  const fine = record.fine?.amount ?? null,
    rescue = record.rescue?.amount ?? null,
    redaction = withdrawalSummary(record, policy),
    publicSummary = redaction.sealed
      ? withdrawalTraces(record, policy).at(-1)?.publicSummary ?? "该案卷部分材料已限制公开"
      : record.summary;
  return {
    id: record.id,
    source: record.source,
    point: record.point,
    observed: record.observed,
    created: record.created,
    reporter: record.reporter,
    summary: publicSummary,
    redacted: redaction.sealed,
    stage: record.stage,
    status: stages[record.stage],
    concerns: classifySignal({
      ...record,
      summary: publicSummary,
      evidence: record.evidence.filter((file) => !policy.has(file.digest)),
    }),
    evidenceCount: record.evidence.length,
    evidenceSeal: record.evidenceSeal,
    redaction,
    assessment: record.assessment ? { ...record.assessment } : null,
    investigation: record.investigation ? { ...record.investigation } : null,
    fine: record.fine ? { ...record.fine, receipts: [...record.fine.receipts] } : null,
    rescue: record.rescue ? { ...record.rescue, receipts: [...record.rescue.receipts] } : null,
    remedy: record.remedy ? { ...record.remedy, progress: [...record.remedy.progress] } : null,
    review: record.review ? { ...record.review } : null,
  };
}
export function list(state, policy = sealPolicy(state)) {
  return {
    revision: state.revision,
    minute: state.minute,
    cases: Object.values(state.cases)
      .map((record) => summary(record, policy))
      .sort((a, b) => b.created - a.created || b.id.localeCompare(a.id)),
  };
}
export function detail(state, id, policy = sealPolicy(state)) {
  const record = choose(state.cases, id, "案卷");
  return {
    ...summary(record, policy),
    revision: state.revision,
    minute: state.minute,
    evidence: record.evidence.map((file) => fileMeta(record, file, policy)),
    reliance: reliance(record, policy),
    events: state.events.filter((row) => row.id === id),
  };
}
export function evidencePage(state, id, options) {
  const record = choose(state.cases, id, "案卷"),
    policy = options.policy ?? sealPolicy(state),
    version = number(options.version ?? state.revision, 0, state.revision, "证据版本");
  const after = number(options.after ?? 0, 0, version, "证据起点"),
    size = number(options.size ?? 8, 1, 30, "页长");
  const available = new Set(state.events.filter((event) => event.id === id && event.sequence <= version).flatMap((event) => event.evidenceIds ?? []));
  const rows = record.evidence.filter((row) => available.has(row.id));
  const items = rows.slice(after, after + size).map((file) => fileMeta(record, file, policy));
  return {
    id,
    version,
    items,
    next: after + items.length < rows.length ? after + items.length : null,
    total: rows.length,
  };
}
export function attachmentBody(state, id, evidenceId, policy = sealPolicy(state)) {
  const record = choose(state.cases, id, "案卷"),
    file = record.evidence.find((row) => row.id === evidenceId);
  if (file && policy.has(file.digest))
    return { withdrawn: true, ...fileMeta(record, file, policy) };
  return file
    ? {
        id: file.id,
        name: file.name,
        kind: file.kind,
        body: file.body,
        digest: file.digest,
      }
    : null;
}
