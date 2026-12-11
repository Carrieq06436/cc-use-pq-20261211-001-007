export const fresh = () => ({
  revision: 0,
  minute: 480,
  nextCase: 1,
  nextEvidence: 1,
  nextSeal: 1,
  nextGrant: 1,
  cases: {},
  events: [],
  published: {},
  grants: {},
});
export function clone(state) {
  return structuredClone(state);
}
export function hydrate(state) {
  state.nextSeal ??= 1;
  state.nextGrant ??= 1;
  state.grants ??= {};
  for (const record of Object.values(state.cases ?? {})) record.seals ??= [];
  return state;
}
