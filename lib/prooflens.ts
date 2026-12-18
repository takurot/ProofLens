export type Variant = "before" | "after";
export type Decision = "ALLOW" | "DENY" | "UNSPECIFIED";

type Scenario = { id: string; ci: boolean; approved: boolean; hotfix: boolean };

export type InterpretResult = {
  source: string;
  rows: { id: string; decision?: Decision; error?: string; confidence?: number }[];
  error?: string;
};

export type VerifyResult = {
  source: string;
  variant: Variant;
  rows: { id: string; allowed?: boolean; error?: string }[];
  theorem: {
    status: "proved" | "counterexample" | "unproved" | "error" | "inconsistent";
    counterexampleIds: string[];
    error?: string;
  };
  error?: string;
};

type ComparisonStatus = "pending" | "match" | "mismatch" | "unspecified" | "failure";

export type ComparisonRow = Scenario & {
  decision?: Decision;
  allowed?: boolean;
  decisionError?: string;
  leanError?: string;
  status: ComparisonStatus;
  direction?: "overallow" | "overdeny";
  counterexample: boolean;
};

export const SCENARIOS: readonly Scenario[] = Array.from({ length: 8 }, (_, index) => ({
  id: "s_" + index.toString(2).padStart(3, "0"),
  ci: Boolean(index & 4),
  approved: Boolean(index & 2),
  hotfix: Boolean(index & 1),
}));

export const MAX_REQUIREMENT_LENGTH = 8000;

export const INITIAL_REQUIREMENT =
  "本番デプロイには、すべての場合で CI の成功が必要です。CI が成功した場合、通常リリースは管理者の承認があれば許可し、承認がなければ拒否します。緊急修正は管理者の承認の有無にかかわらず許可します。CI が失敗した場合は緊急修正も拒否します。";

export const INITIAL_REQUIREMENT_EN =
  "Production deployments require passing CI in all cases. When CI passes, allow regular releases only with administrator approval, and allow emergency hotfixes regardless of approval. If CI fails, deny all deployments, including emergency hotfixes.";

const signature = "def canDeploy (ci approved hotfix : Bool) : Bool :=";

export const CODE: Record<Variant, string> = {
  before: signature + "\n  (ci && approved) || hotfix",
  after: signature + "\n  ci && (approved || hotfix)",
};

export const PROOF_STATEMENT =
  "theorem ci_required (ci approved hotfix : Bool) :\n" +
  "    canDeploy ci approved hotfix = true → ci = true";

export const THEOREM =
  PROOF_STATEMENT + " := by\n" +
  "  cases ci <;> cases approved <;> cases hotfix <;> decide";

function compareStatus(
  decision: Decision | undefined,
  allowed: boolean | undefined,
  interpret: InterpretResult | undefined,
  verify: VerifyResult | undefined,
): ComparisonStatus {
  if ((interpret && decision === undefined) || (verify && allowed === undefined)) return "failure";
  if (decision === undefined || allowed === undefined) return "pending";
  if (decision === "UNSPECIFIED") return "unspecified";
  return (decision === "ALLOW") === allowed ? "match" : "mismatch";
}

export function compareRows(interpret?: InterpretResult, verify?: VerifyResult): ComparisonRow[] {
  const decisions = new Map(interpret?.rows.map(row => [row.id, row]));
  const values = new Map(verify?.rows.map(row => [row.id, row]));
  return SCENARIOS.map(scenario => {
    const ai = decisions.get(scenario.id);
    const lean = values.get(scenario.id);
    const decision = ai?.decision;
    const allowed = lean?.allowed;
    const status = compareStatus(decision, allowed, interpret, verify);
    return {
      ...scenario,
      decision,
      allowed,
      decisionError: ai?.error,
      leanError: lean?.error,
      status,
      direction: status === "mismatch" ? (allowed ? "overallow" : "overdeny") : undefined,
      counterexample: scenario.ci === false && allowed === true,
    };
  });
}

export function summarize(rows: readonly ComparisonRow[]) {
  const matched = rows.filter(row => row.status === "match").length;
  const mismatched = rows.filter(row => row.status === "mismatch").length;
  const comparable = matched + mismatched;
  return {
    matched,
    mismatched,
    comparable,
    unspecified: rows.filter(row => row.status === "unspecified").length,
    failed: rows.filter(row => row.status === "failure").length,
    overallow: rows.filter(row => row.direction === "overallow").length,
    overdeny: rows.filter(row => row.direction === "overdeny").length,
    rate: comparable === 0 ? "—" : Number((matched * 100 / comparable).toFixed(1)) + "%",
  };
}

const sampleExpected = new Set(["s_101", "s_110", "s_111"]);
const sampleCounterexamples = new Set(["s_001", "s_011"]);
const sampleSource = "サンプル・実行なし";

export const sampleInterpretation: InterpretResult = {
  source: sampleSource,
  rows: SCENARIOS.map(({ id }) => ({ id, decision: sampleExpected.has(id) ? "ALLOW" : "DENY" })),
};

export function sampleVerification(variant: Variant): VerifyResult {
  const counterexampleIds = variant === "before" ? [...sampleCounterexamples] : [];
  return {
    source: sampleSource,
    variant,
    rows: SCENARIOS.map(({ id }) => ({
      id,
      allowed: sampleExpected.has(id) || counterexampleIds.includes(id),
    })),
    theorem: {
      status: variant === "before" ? "counterexample" : "unproved",
      counterexampleIds,
    },
  };
}
