import { departments, stages, outcomes } from "../intake/catalog.js";
import { attachment, seal } from "../intake/evidence.js";
import { assertThat, choose, number, text } from "../intake/guards.js";
import { clone } from "./state.js";
import { freeze } from "./report.js";
import { postReceipt } from "./financial.js";
import { sourceReview } from "../intake/triage.js";

function actor(state, raw, capability) {
  const person = choose(departments, raw.actor, "办理部门");
  assertThat(person.can.includes(capability), "role", "当前部门不能执行此办理", 403);
  return person;
}
function getCase(state, id) {
  assertThat(typeof id === "string" && Object.hasOwn(state.cases, id), "case", "找不到线索案卷", 404);
  return state.cases[id];
}
function phase(item, expected) {
  assertThat(item.stage === expected, "stage", "案卷已推进，请刷新", 409, {
    current: item.stage,
  });
}
function observation(state, raw) {
  const item = actor(state, raw, "observe");
  const evidence = attachment({ ...raw.evidence, minute: raw.minute, actor: item.name }, state.nextEvidence++);
  const id = "C" + String(state.nextCase++).padStart(4, "0");
  const record = {
    id,
    source: text(raw.source, "线索来源", 50),
    point: text(raw.point, "合成风险点", 30),
    observed: number(raw.observed, 0, 1440, "发现时点"),
    created: raw.minute,
    reporter: item.name,
    summary: text(raw.summary, "线索说明"),
    stage: "signal",
    evidence: [evidence],
    evidenceSeal: null,
    investigation: null,
    assessment: null,
    fine: null,
    rescue: null,
    remedy: null,
    review: null,
    seals: [],
  };
  record.evidenceSeal = seal(record);
  state.cases[id] = record;
  return record;
}
function addEvidence(state, raw) {
  const item = actor(state, raw, "evidence"),
    record = getCase(state, raw.id);
  assertThat(["signal", "investigating"].includes(record.stage), "stage", "调查决定后证据封印已固定，不能追加");
  const file = attachment({ ...raw.evidence, minute: raw.minute, actor: item.name }, state.nextEvidence++);
  record.evidence.push(file);
  record.evidenceSeal = seal(record);
  return record;
}
function investigate(state, raw) {
  const item = actor(state, raw, "assess"),
    record = getCase(state, raw.id);
  phase(record, "signal");
  record.investigation = {
    department: item.name,
    minute: raw.minute,
    summary: text(raw.summary, "调查登记"),
  };
  record.stage = "investigating";
  return record;
}
function assess(state, raw) {
  const item = actor(state, raw, "assess"),
    record = getCase(state, raw.id);
  assertThat(["signal", "investigating"].includes(record.stage), "stage", "案卷已推进，请刷新", 409);
  assertThat(outcomes.includes(raw.outcome), "outcome", "需要有效调查结论");
  assertThat(raw.evidenceIds && Array.isArray(raw.evidenceIds) && raw.evidenceIds.length > 0, "evidence", "调查必须引用至少一项证据");
  const available = new Set(record.evidence.map((file) => file.id));
  for (const id of raw.evidenceIds) assertThat(available.has(id), "evidence", "调查引用了其他案卷的证据");
  const evidenceReview = sourceReview(record, raw.evidenceIds);
  record.assessment = {
    department: item.name,
    outcome: raw.outcome,
    summary: text(raw.summary, "调查结论"),
    evidenceIds: evidenceReview.selected,
    evidenceReview,
    seal: record.evidenceSeal,
    minute: raw.minute,
  };
  record.stage = raw.outcome === "substantiated" ? "dual" : "review";
  return record;
}
function fine(state, raw) {
  const item = actor(state, raw, "fine"),
    record = getCase(state, raw.id);
  phase(record, "dual");
  assertThat(record.assessment?.outcome === "substantiated", "assessment", "须先确认属实调查");
  assertThat(!record.fine, "decision", "行政处理已经核定", 409);
  const amount = number(raw.amount, 0, 1000000, "行政处理金额");
  record.fine = {
    department: item.name,
    amount,
    reference: text(raw.reference, "处理依据", 80),
    minute: raw.minute,
    status: amount === 0 ? "not-issued" : "issued",
    receipts: [],
  };
  return record;
}
function rescue(state, raw) {
  const item = actor(state, raw, "cost"),
    record = getCase(state, raw.id);
  phase(record, "dual");
  assertThat(record.assessment?.outcome === "substantiated", "assessment", "须先确认属实调查");
  assertThat(!record.rescue, "decision", "救援费用已经核定", 409);
  const amount = number(raw.amount, 0, 5000000, "救援费用");
  record.rescue = {
    department: item.name,
    amount,
    operationId: text(raw.operationId, "救援行动编号", 60),
    minutes: number(raw.minutes, 0, 10000, "救援时长"),
    minute: raw.minute,
    status: amount === 0 ? "not-invoiced" : "assessed",
    receipts: [],
  };
  return record;
}
function recommendation(state, raw) {
  const item = actor(state, raw, "recommend"),
    record = getCase(state, raw.id);
  phase(record, "dual");
  assertThat(record.fine && record.rescue, "dual", "行政处理与救援核算均须独立核定");
  record.remedy = {
    department: item.name,
    deadline: number(raw.deadline, raw.minute, 1440, "整改截止"),
    requirements: text(raw.requirements, "整改要求"),
    progress: [],
    verified: null,
  };
  record.stage = "remedy";
  return record;
}
function remedy(state, raw) {
  const item = actor(state, raw, "remedy"),
    record = getCase(state, raw.id);
  phase(record, "remedy");
  assertThat(record.remedy, "remedy", "尚无整改要求");
  record.remedy.progress.push({
    department: item.name,
    minute: raw.minute,
    percent: number(raw.percent, 0, 100, "完成比例"),
    note: text(raw.note, "整改进度"),
    evidenceId: raw.evidenceId ?? null,
  });
  return record;
}
function collectFine(state, raw) {
  const department = actor(state, raw, "collect-fine"),
    record = getCase(state, raw.id);
  postReceipt(record, "fine", raw, department.name);
  return record;
}
function collectRescue(state, raw) {
  const department = actor(state, raw, "collect-rescue"),
    record = getCase(state, raw.id);
  postReceipt(record, "rescue", raw, department.name);
  return record;
}
function verifyRemedy(state, raw) {
  const item = actor(state, raw, "verify"),
    record = getCase(state, raw.id);
  phase(record, "remedy");
  assertThat(record.remedy, "remedy", "尚无整改要求");
  const passed = raw.passed === true;
  assertThat(!passed || record.remedy.progress.at(-1)?.percent === 100, "progress", "须先登记完成整改", 409);
  record.remedy.verified = {
    department: item.name,
    minute: raw.minute,
    passed,
    summary: text(raw.summary, "复查结论"),
    evidenceIds: Array.isArray(raw.evidenceIds) ? raw.evidenceIds : [],
  };
  record.stage = passed ? "review" : "remedy";
  return record;
}
function close(state, raw) {
  const item = actor(state, raw, "close"),
    record = getCase(state, raw.id);
  phase(record, "review");
  assertThat(record.assessment?.outcome !== "substantiated" || Boolean(record.fine && record.rescue), "dual", "双项责任未核定");
  assertThat(record.assessment?.outcome !== "substantiated" || record.remedy?.verified?.passed, "remedy", "整改尚未通过复查");
  record.review = {
    department: item.name,
    minute: raw.minute,
    summary: text(raw.summary, "监督闭环结论"),
    evidenceSeal: record.evidenceSeal,
  };
  record.stage = "closed";
  return record;
}
function publish(state, raw) {
  actor(state, raw, "publish");
  const report = freeze(state, raw);
  return { id: null, stage: "published", published: report };
}
function sealRequest(state, raw) {
  const item = actor(state, raw, "seal-request"),
    record = getCase(state, raw.id);
  assertThat(record.assessment, "seal", "调查结论形成前的材料不能申请封存", 409);
  assertThat(Array.isArray(raw.evidenceIds) && raw.evidenceIds.length > 0, "evidence", "须选择拟限制公开的证据");
  const available = new Set(record.evidence.map((file) => file.id));
  for (const id of raw.evidenceIds) assertThat(available.has(id), "evidence", "申请证据不属于当前案卷");
  assertThat(
    raw.evidenceIds.every((id) => record.assessment.evidenceIds.includes(id)),
    "evidence",
    "封存申请只针对调查已引用的证据",
  );
  assertThat(
    (record.seals ?? []).every((row) => row.status === "rejected" || !row.evidenceIds.some((id) => raw.evidenceIds.includes(id))),
    "seal",
    "所选证据已有待核或已核准的封存申请",
    409,
  );
  const seal = {
    id: "S" + String(state.nextSeal++).padStart(4, "0"),
    caseId: record.id,
    status: "pending",
    reason: text(raw.reason, "限制公开理由"),
    requestedBy: item.name,
    requestedAt: raw.minute,
    evidenceIds: [...new Set(raw.evidenceIds)],
    publicSummary: text(raw.publicSummary, "可公开摘要"),
    scope: [],
    decision: null,
    decidedBy: null,
    decidedAt: null,
    approvedAt: null,
    approvedBy: null,
    decisions: [
      { status: "pending", by: item.name, minute: raw.minute, note: text(raw.reason, "限制公开理由") },
    ],
    accesses: [],
  };
  record.seals.push(seal);
  return record;
}
function sealApprove(state, raw) {
  const item = actor(state, raw, "seal-approve"),
    record = getCase(state, raw.id),
    seal = (record.seals ?? []).find((row) => row.id === raw.seal);
  assertThat(seal, "seal", "找不到封存申请", 404);
  assertThat(seal.status === "pending", "seal", "该封存申请已处理", 409);
  const approved = raw.decision === "approve";
  assertThat(approved || raw.decision === "reject", "decision", "需要明确的核准意见");
  const reason = text(raw.reason, "核准说明");
  if (approved) {
    const review = raw.review ? text(raw.review, "复核说明") : null;
    seal.status = "approved";
    seal.approvedAt = raw.minute;
    seal.approvedBy = item.name;
    seal.publicSummary = raw.publicSummary ? text(raw.publicSummary, "可公开摘要") : seal.publicSummary;
    seal.scope = seal.evidenceIds.map((evidenceId) => {
      const file = record.evidence.find((row) => row.id === evidenceId);
      return {
        evidenceId,
        name: file.name,
        digest: file.digest,
        reviewedBy: review,
        reviewMinute: review ? raw.minute : null,
      };
    });
  } else {
    seal.status = "rejected";
    seal.decidedBy = item.name;
    seal.decidedAt = raw.minute;
  }
  seal.decision = { status: seal.status, by: item.name, minute: raw.minute, note: reason };
  seal.decisions.push(seal.decision);
  return record;
}
function sealAccess(state, raw) {
  const item = actor(state, raw, "seal-access"),
    record = getCase(state, raw.id),
    found = Object.values(state.cases)
      .flatMap((row) => (row.seals ?? []).map((seal) => ({ seal, owner: row })))
      .find((entry) => entry.seal.id === raw.seal);
  assertThat(found, "seal", "找不到封存申请", 404);
  const seal = found.seal;
  assertThat(seal.status === "approved", "seal", "封存尚未核准，不能查阅受保护原件", 409);
  const covered = new Set(record.evidence.filter((file) => seal.scope.some((row) => row.digest === file.digest)).map((file) => file.id));
  const evidenceIds = Array.isArray(raw.evidenceIds) && raw.evidenceIds.length ? [...new Set(raw.evidenceIds)] : [...covered];
  assertThat(evidenceIds.length > 0, "scope", "本案卷没有落入该封存核准范围的材料", 403);
  for (const id of evidenceIds) assertThat(covered.has(id), "scope", "请求超出核准范围", 403);
  const token = "G" + String(state.nextGrant++).padStart(6, "0") + "-" + state.revision.toString(36);
  state.grants[token] = {
    actor: item.name,
    department: item.name,
    caseId: record.id,
    sealId: seal.id,
    evidenceIds,
    minute: raw.minute,
    purpose: text(raw.purpose, "复核用途"),
    expiresAt: raw.minute + 30,
  };
  seal.accesses.push({
    actor: item.name,
    minute: raw.minute,
    purpose: state.grants[token].purpose,
    caseId: record.id,
    origin: found.owner.id,
    evidenceIds: [...evidenceIds],
    token,
  });
  return { id: record.id, stage: record.stage, grant: token };
}
function tick(state, raw) {
  actor(state, raw, "publish");
  return { id: null, stage: "clock" };
}
const handlers = {
  observe: observation,
  evidence: addEvidence,
  investigate,
  assess,
  fine,
  cost: rescue,
  recommend: recommendation,
  remedy,
  verify: verifyRemedy,
  close,
  publish,
  tick,
  collectFine,
  collectRescue,
  sealRequest,
  sealApprove,
  sealAccess,
};
export function apply(before, raw) {
  assertThat(raw.revision === before.revision, "stale", "案卷状态已更新，请刷新", 409, { revision: before.revision });
  number(raw.minute, before.minute, 1440, "办理时点");
  const state = clone(before),
    fn = choose(handlers, raw.action, "办理动作"),
    record = fn(state, raw);
  state.minute = raw.minute;
  const sealId = raw.action === "sealRequest" ? record.seals.at(-1)?.id
    : raw.action === "sealApprove" || raw.action === "sealAccess" ? (raw.seal ?? null)
    : null;
  const sequence = ++state.revision;
  state.events.push({
    sequence,
    id: record.id,
    action: raw.action,
    stage: record.stage,
    minute: raw.minute,
    actor: raw.actor,
    evidenceSeal: record.evidenceSeal,
    evidenceIds: record.evidence?.map((file) => file.id) ?? [],
    published: record.published?.name ?? null,
    receipt: record.receipt ?? null,
    sealId,
  });
  return {
    state,
    receipt: {
      revision: sequence,
      id: record.id,
      stage: record.stage,
      minute: raw.minute,
      grant: record.grant ?? null,
    },
  };
}
