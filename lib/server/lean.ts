import { runLean, type Run } from '../core/runner.ts';
import { CODE, SCENARIOS, THEOREM, type Variant, type VerifyResult } from '../prooflens';

const source = 'Lean 4 CLI';
const evaluation = `def flags : List Bool := [false, true]

#eval flags.flatMap fun ci =>
  flags.flatMap fun approved =>
    flags.map fun hotfix => canDeploy ci approved hotfix`;

export function parseEvaluation(stdout: string): boolean[] | undefined {
  const output = stdout.trim();
  if (!/^\[\s*(?:true|false)(?:\s*,\s*(?:true|false)){7}\s*\]$/.test(output)) return undefined;
  return output.slice(1, -1).split(',').map((value) => value.trim() === 'true');
}

function executionMessage(run: Run | undefined) {
  if (run?.kind !== 'error') return undefined;
  switch (run.code) {
    case 'lean-missing': return 'Lean 4 CLI が見つかりません。';
    case 'lean-timeout': return 'Lean の実行がタイムアウトしました。';
    case 'lean-temp': return 'Lean の検証ファイルを処理できませんでした。';
  }
}

function proofStatus(proof: Run | undefined, counterexampleIds: string[]): VerifyResult['theorem'] {
  if (proof?.kind === 'success' && !proof.stdout.trim() && !proof.stderr.trim()) {
    if (counterexampleIds.length) {
      return { status: 'inconsistent', counterexampleIds, error: '証明と評価の結果が矛盾しています。' };
    }
    return { status: 'proved', counterexampleIds };
  }
  if (proof?.kind === 'failed') {
    const diagnostics = (proof.stdout + '\n' + proof.stderr).trim();
    const errors = diagnostics.match(/^Proof\.lean:\d+:\d+: (?:error|warning): .*$/gm);
    if (errors?.every(line => /: error: (?:Tactic `decide` proved that the proposition|unsolved goals)$/.test(line))) {
      return { status: counterexampleIds.length ? 'counterexample' : 'unproved', counterexampleIds };
    }
  }
  return { status: 'error', counterexampleIds, error: executionMessage(proof) ?? '証明を実行できませんでした。' };
}

export async function verifyVariant(variant: Variant, signal?: AbortSignal): Promise<VerifyResult> {
  const definition = CODE[variant];
  const [cases, proof] = await runLean([
    `${definition}\n\n${evaluation}\n`,
    `${definition}\n\n${THEOREM}\n`,
  ], signal).catch(() => []);

  const values = cases?.kind === 'success' && !cases.stderr.trim() ? parseEvaluation(cases.stdout) : undefined;
  const error = cases?.kind === 'success'
    ? 'Lean の評価結果を読み取れませんでした。'
    : executionMessage(cases) ?? 'Lean の評価を実行できませんでした。';
  const rows = SCENARIOS.map(({ id }, index) => values ? { id, allowed: values[index] } : { id, error });
  const counterexampleIds = SCENARIOS.flatMap(({ id, ci }, index) => !ci && values?.[index] ? [id] : []);
  const theorem = proofStatus(proof, counterexampleIds);
  return { source, variant, rows, theorem, ...(values ? {} : { error }) };
}
