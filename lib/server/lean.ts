import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { CODE, SCENARIOS, THEOREM, type Variant, type VerifyResult } from '../prooflens';

const source = 'Lean 4 CLI';
const evaluation = `def flags : List Bool := [false, true]

#eval flags.flatMap fun ci =>
  flags.flatMap fun approved =>
    flags.map fun hotfix => canDeploy ci approved hotfix`;

type RunResult =
  | { kind: 'success'; stdout: string }
  | { kind: 'failed' }
  | { kind: 'error'; error?: string };
type LeanRunner = (file: string) => Promise<RunResult>;

function leanCommand(file: string, binary: string, fallback: boolean): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(binary, [file], {
      cwd: process.cwd(),
      timeout: 15_000,
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024,
    }, (error, stdout, stderr) => {
      if (!error) return resolve({ kind: 'success', stdout });
      if (error.code === 'ENOENT' && fallback) {
        const elan = process.env.ELAN_HOME || join(homedir(), '.elan');
        return resolve(leanCommand(file, join(elan, 'bin', 'lean'), false));
      }
      if (error.code === 'ENOENT') {
        return resolve({ kind: 'error', error: 'Lean 4 CLI が見つかりません。' });
      }
      if (error.killed) return resolve({ kind: 'error', error: 'Lean の実行がタイムアウトしました。' });

      const diagnostic = new RegExp(`${basename(file).replace('.', '\\.')}:[0-9]+:[0-9]+: error:`);
      if (error.code === 1 && diagnostic.test(`${stdout}\n${stderr}`)) return resolve({ kind: 'failed' });
      return resolve({ kind: 'error', error: 'Lean を実行できませんでした。' });
    });
  });
}

function runLean(file: string): Promise<RunResult> {
  return leanCommand(file, 'lean', true);
}

export function parseEvaluation(stdout: string): boolean[] | undefined {
  const output = stdout.trim();
  if (!/^\[\s*(?:true|false)(?:\s*,\s*(?:true|false)){7}\s*\]$/.test(output)) return undefined;
  return output.slice(1, -1).split(',').map((value) => value.trim() === 'true');
}

function proofStatus(proof: RunResult, counterexampleIds: string[]): VerifyResult['theorem'] {
  if (proof.kind === 'success') {
    if (counterexampleIds.length) {
      return { status: 'inconsistent', counterexampleIds, error: '証明と評価の結果が矛盾しています。' };
    }
    return { status: 'proved', counterexampleIds };
  }
  if (proof.kind === 'error') {
    return { status: 'error', counterexampleIds, error: proof.error ?? '証明を実行できませんでした。' };
  }
  return { status: counterexampleIds.length ? 'counterexample' : 'unproved', counterexampleIds };
}

async function executeTemplates(directory: string, variant: Variant, run: LeanRunner): Promise<VerifyResult> {
  const casesFile = join(directory, 'Cases.lean');
  const proofFile = join(directory, 'Proof.lean');
  const definition = CODE[variant];
  const [cases, proof] = await Promise.allSettled([
    writeFile(casesFile, `${definition}\n\n${evaluation}\n`).then(() => run(casesFile)),
    writeFile(proofFile, `${definition}\n\n${THEOREM}\n`).then(() => run(proofFile)),
  ]);
  const evaluationRun: RunResult = cases.status === 'fulfilled' ? cases.value : { kind: 'error' };
  const proofRun: RunResult = proof.status === 'fulfilled' ? proof.value : { kind: 'error' };
  const values = evaluationRun.kind === 'success' ? parseEvaluation(evaluationRun.stdout) : undefined;
  const error = evaluationRun.kind === 'error'
    ? evaluationRun.error ?? 'Lean の評価を実行できませんでした。'
    : 'Lean の評価結果を読み取れませんでした。';
  const rows = SCENARIOS.map(({ id }, index) => values ? { id, allowed: values[index] } : { id, error });
  const counterexampleIds = SCENARIOS.flatMap(({ id, ci }, index) => !ci && values?.[index] ? [id] : []);
  const theorem = proofStatus(proofRun, counterexampleIds);
  return { source, variant, rows, theorem, ...(values ? {} : { error }) };
}

export async function verifyVariant(variant: Variant, run: LeanRunner = runLean): Promise<VerifyResult> {
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'prooflens-'));
    return await executeTemplates(directory, variant, run);
  } catch {
    const error = 'Lean の検証ファイルを処理できませんでした。';
    return {
      source, variant, error,
      rows: SCENARIOS.map(({ id }) => ({ id, error })),
      theorem: { status: 'error', counterexampleIds: [], error },
    };
  } finally {
    if (directory) {
      try {
        await rm(directory, { recursive: true, force: true });
      } catch {
        console.error('Failed to remove temporary ProofLens files.');
      }
    }
  }
}
