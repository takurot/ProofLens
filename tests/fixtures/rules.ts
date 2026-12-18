export const regressions = [
  {
    name: "deploy",
    inputs: ["ci", "approved", "hotfix"],
    baseline: "(ci && approved) || hotfix",
    candidate: "ci && (approved || hotfix)",
    invariant: { id: "ci_required", assert: "!result || ci" },
    rows: [
      { id: "s_000", expected: false, before: false, after: false },
      { id: "s_001", expected: false, before: true, after: false },
      { id: "s_010", expected: false, before: false, after: false },
      { id: "s_011", expected: false, before: true, after: false },
      { id: "s_100", expected: false, before: false, after: false },
      { id: "s_101", expected: true, before: true, after: true },
      { id: "s_110", expected: true, before: true, after: true },
      { id: "s_111", expected: true, before: true, after: true },
    ],
    changed: ["s_001", "s_011"],
    counterexamples: { before: ["s_001", "s_011"], after: [] },
  },
  {
    name: "feature",
    inputs: ["active", "invited"],
    baseline: "invited",
    candidate: "active && invited",
    invariant: { id: "active_required", assert: "!result || active" },
    rows: [
      { id: "s_00", expected: false, before: false, after: false },
      { id: "s_01", expected: false, before: true, after: false },
      { id: "s_10", expected: false, before: false, after: false },
      { id: "s_11", expected: true, before: true, after: true },
    ],
    changed: ["s_01"],
    counterexamples: { before: ["s_01"], after: [] },
  },
] as const;

export const variants = {
  denyAll: { candidate: "false" },
  matchWithViolations: {
    candidate: "(ci && approved) || hotfix",
    expected: {
      s_000: false, s_001: true, s_010: false, s_011: true,
      s_100: false, s_101: true, s_110: true, s_111: true,
    },
  },
  partial: {
    expected: {
      s_000: null, s_010: false, s_011: false,
      s_100: false, s_101: true, s_110: true, s_111: true,
    },
  },
  unknown: { expected: {} },
} as const;
