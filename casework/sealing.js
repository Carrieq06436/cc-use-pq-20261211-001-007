import { assertThat, choose } from "../intake/guards.js";

const sealsOf = (record) => record.seals ?? [];

export function sealPolicy(state) {
  const policy = new Map();
  for (const record of Object.values(state.cases ?? {}))
    for (const seal of sealsOf(record))
      if (seal.status === "approved")
        for (const item of seal.scope ?? [])
          if (!policy.has(item.digest))
            policy.set(item.digest, {
              sealId: seal.id,
              origin: record.id,
              publicSummary: seal.publicSummary,
              approvedAt: seal.approvedAt,
              evidenceId: item.evidenceId,
            });
  return policy;
}

export function fileMeta(record, file, policy) {
  const entry = policy.get(file.digest);
  if (entry)
    return {
      id: file.id,
      withdrawn: true,
      sealId: entry.sealId,
      approvedAt: entry.approvedAt,
      publicSummary: entry.publicSummary,
      crossCase: entry.origin !== record.id,
    };
  const { body, ...meta } = file;
  return meta;
}

export function withdrawalTraces(record, policy) {
  const groups = new Map();
  for (const file of record.evidence ?? []) {
    const entry = policy.get(file.digest);
    if (!entry) continue;
    const group = groups.get(entry.sealId) ?? {
      sealId: entry.sealId,
      publicSummary: entry.publicSummary,
      approvedAt: entry.approvedAt,
      evidenceIds: [],
      crossCase: false,
    };
    group.evidenceIds.push(file.id);
    if (entry.origin !== record.id) group.crossCase = true;
    groups.set(entry.sealId, group);
  }
  return [...groups.values()].sort((a, b) => a.approvedAt - b.approvedAt || a.sealId.localeCompare(b.sealId));
}

export function withdrawalSummary(record, policy) {
  const traces = withdrawalTraces(record, policy);
  return {
    sealed: traces.length > 0,
    count: traces.reduce((sum, row) => sum + row.evidenceIds.length, 0),
    latest: traces.at(-1)?.sealId ?? null,
  };
}

export function reliance(record, policy) {
  const assessment = record.assessment;
  if (!assessment)
    return {
      confirmed: false,
      canRely: false,
      reason: record.stage === "investigating" ? "调查尚在办理，暂无可依赖的确认事实" : "尚未形成调查结论",
      assessmentSeal: null,
      verified: false,
      citations: [],
      sealedCitations: [],
    };
  const citations = (assessment.evidenceIds ?? []).map((evidenceId) => {
    const file = record.evidence.find((row) => row.id === evidenceId),
      entry = file ? policy.get(file.digest) : null;
    return {
      evidenceId,
      available: Boolean(file),
      sealed: Boolean(entry),
      publicSummary: entry?.publicSummary ?? null,
      approvedAt: entry?.approvedAt ?? null,
    };
  });
  const verified = assessment.seal === record.evidenceSeal;
  return {
    confirmed: true,
    canRely: verified,
    reason: verified ? "调查结论形成时的证据封印仍与当前案卷一致" : "调查结论与当前证据封印不一致",
    assessmentSeal: assessment.seal,
    verified,
    citations,
    sealedCitations: citations.filter((row) => row.sealed),
  };
}

function cited(record, evidenceId) {
  return Boolean(record.assessment?.evidenceIds?.includes(evidenceId));
}

export function sealCopies(state, seal) {
  const byDigest = new Map((seal.scope ?? []).map((item) => [item.digest, item])),
    originNames = new Set((seal.scope ?? []).map((item) => item.name)),
    rows = [];
  for (const record of Object.values(state.cases ?? {}))
    for (const file of record.evidence ?? []) {
      const exact = byDigest.get(file.digest);
      if (exact)
        rows.push({
          caseId: record.id,
          evidenceId: file.id,
          name: file.name,
          digest: file.digest,
          withinScope: true,
          origin: record.id === seal.caseId,
          cited: cited(record, file.id),
          note: "摘要相同，已纳入核准范围",
        });
      else if (originNames.has(file.name))
        rows.push({
          caseId: record.id,
          evidenceId: file.id,
          name: file.name,
          digest: file.digest,
          withinScope: false,
          origin: false,
          cited: cited(record, file.id),
          note: "同名材料摘要不同，需单独申请",
        });
    }
  return rows.sort(
    (a, b) =>
      Number(b.withinScope) - Number(a.withinScope) ||
      a.caseId.localeCompare(b.caseId) ||
      a.evidenceId.localeCompare(b.evidenceId),
  );
}

function deskSeal(state, record, seal) {
  const assessment = record.assessment;
  return {
    id: seal.id,
    caseId: record.id,
    status: seal.status,
    reason: seal.reason,
    requestedBy: seal.requestedBy,
    requestedAt: seal.requestedAt,
    evidenceIds: [...seal.evidenceIds],
    scope: (seal.scope ?? []).map((item) => ({ ...item })),
    publicSummary: seal.publicSummary,
    approvedAt: seal.approvedAt,
    approvedBy: seal.approvedBy,
    decisions: seal.decisions.map((row) => ({ ...row })),
    accesses: (seal.accesses ?? []).map(({ token, ...row }) => ({ ...row })),
    basis: assessment
      ? {
          outcome: assessment.outcome,
          summary: assessment.summary,
          evidenceIds: [...assessment.evidenceIds],
          seal: assessment.seal,
          minute: assessment.minute,
        }
      : null,
    copies: seal.status === "approved" ? sealCopies(state, seal) : [],
  };
}

export function sealDesk(state, filters = {}) {
  const rows = [];
  for (const record of Object.values(state.cases ?? {}))
    for (const seal of sealsOf(record)) {
      if (filters.status && seal.status !== filters.status) continue;
      if (filters.case && record.id !== filters.case) continue;
      rows.push(deskSeal(state, record, seal));
    }
  return {
    revision: state.revision,
    minute: state.minute,
    seals: rows.sort((a, b) => b.requestedAt - a.requestedAt || b.id.localeCompare(a.id)),
  };
}

export function sealDetail(state, sealId) {
  for (const record of Object.values(state.cases ?? {}))
    for (const seal of sealsOf(record)) if (seal.id === sealId) return deskSeal(state, record, seal);
  return choose({}, sealId, "封存记录");
}
function originSeal(state, sealId) {
  for (const record of Object.values(state.cases ?? {}))
    for (const seal of sealsOf(record)) if (seal.id === sealId) return seal;
  return null;
}

export function publicSeals(state, caseId, policy = sealPolicy(state)) {
  const record = choose(state.cases, caseId, "案卷");
  return {
    revision: state.revision,
    minute: state.minute,
    id: record.id,
    withdrawals: withdrawalTraces(record, policy),
    reliance: reliance(record, policy),
  };
}

export function releasedSeals(state, policy = sealPolicy(state)) {
  return [...policy.values()].reduce((rows, entry) => {
    const known = rows.find((row) => row.sealId === entry.sealId);
    if (known) return rows;
    const record = state.cases[entry.origin];
    const seal = record?.seals?.find((row) => row.id === entry.sealId);
    if (seal)
      rows.push({
        sealId: seal.id,
        caseId: seal.caseId,
        approvedAt: seal.approvedAt,
        publicSummary: seal.publicSummary,
        copies: sealCopies(state, seal),
      });
    return rows;
  }, []);
}

export function originalView(state, caseId, sealId, evidenceId, token) {
  const grant = state.grants?.[token];
  assertThat(grant, "grant", "需要有效的复核授权", 403);
  assertThat(grant.caseId === caseId && grant.sealId === sealId, "grant", "复核授权与案卷或封存不符", 403);
  assertThat(grant.expiresAt >= state.minute, "grant", "复核授权已过期", 403);
  assertThat(!evidenceId || grant.evidenceIds.includes(evidenceId), "scope", "请求超出核准范围", 403);
  const record = choose(state.cases, caseId, "案卷"),
    seal = sealsOf(record).find((row) => row.id === sealId && row.status === "approved") ?? originSeal(state, sealId);
  assertThat(seal?.status === "approved", "seal", "封存尚未核准", 403);
  const scope = new Map((seal.scope ?? []).map((item) => [item.evidenceId, item]));
  const files = grant.evidenceIds
    .filter((id) => !evidenceId || id === evidenceId)
    .map((id) => record.evidence.find((file) => file.id === id))
    .filter(Boolean);
  assertThat(files.length > 0, "scope", "授权范围没有可读取材料", 403);
  for (const file of files) {
    const item = (seal.scope ?? []).find((row) => row.digest === file.digest);
    assertThat(item, "seal", "原件摘要未落入封存核准范围", 409);
  }
  const policy = sealPolicy(state);
  return {
    grant: {
      actor: grant.actor,
      department: grant.department,
      minute: grant.minute,
      purpose: grant.purpose,
      expiresAt: grant.expiresAt,
      evidenceIds: [...grant.evidenceIds],
    },
    caseId,
    originCaseId: seal.caseId,
    seal: {
      id: seal.id,
      caseId: seal.caseId,
      reason: seal.reason,
      requestedBy: seal.requestedBy,
      requestedAt: seal.requestedAt,
      decisions: seal.decisions.map((row) => ({ ...row })),
      approvedAt: seal.approvedAt,
      approvedBy: seal.approvedBy,
      publicSummary: seal.publicSummary,
      scope: (seal.scope ?? []).map((item) => ({ ...item })),
    },
    evidence: files.map((file) => ({ ...file })),
    basis: reliance(record, policy),
  };
}
