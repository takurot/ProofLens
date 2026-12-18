import { createHash } from 'node:crypto';
import packageInfo from '../../package.json' with { type: 'json' };
import { evaluate, prepareRuleExpressions, scenarios, unconstrained, type Expr } from './expression.ts';
import { generate } from './generate.ts';
import { parseRule, type Rule } from './input.ts';
import { LEAN_VERSION, runLean, type LeanFailureCode, type Run } from './runner.ts';

const { version } = packageInfo;

type ExitCode = 0 | 1 | 2;
type TheoremStatus = 'proved' | 'counterexample' | 'unproved' | 'error' | 'inconsistent';
type RowStatus = 'failure' | 'undetermined' | 'match' | 'mismatch';
type Case = ReturnType<typeof scenarios>[number];
type Assertion = { id: string; expr: Expr };
export type LeanSource = { variant: 'baseline' | 'candidate'; theoremId?: string; code: string };
export type LeanDiagnosticCode = LeanFailureCode | 'lean-invalid-output' | 'lean-proof-error';
export type LeanDiagnostic = Omit<LeanSource, 'code'> & { code: LeanDiagnosticCode };

function hash(input: Uint8Array | string) {
  return createHash('sha256').update(input).digest('hex');
}

function readValues(run: Run | undefined, count: number) {
  if (run?.kind !== 'success' || run.stderr.trim()) return undefined;
  try {
    const output: unknown = JSON.parse(run.stdout);
    return Array.isArray(output) && output.length === count && output.every(v => typeof v === 'boolean')
      ? output as boolean[]
      : undefined;
  } catch {
    return undefined;
  }
}

function theoremStatus(run: Run | undefined, counterexamples: string[], evaluated: boolean): TheoremStatus {
  if (run?.kind === 'success' && !run.stdout.trim() && !run.stderr.trim()) {
    return counterexamples.length ? 'inconsistent' : 'proved';
  }
  if (run?.kind === 'failed') {
    const diagnostic = run.stdout + run.stderr;
    const prefix = /^Proof\.lean:2:\d+: error: /;
    if (!prefix.test(diagnostic) || /\n[^\n]*\b(?:warning|error):/.test(diagnostic)) return 'error';
    const message = diagnostic.replace(prefix, '');
    if (/^Tactic `decide` proved that the proposition\n[\s\S]+\nis false\s*$/.test(message)) {
      if (counterexamples.length) return 'counterexample';
      return evaluated ? 'inconsistent' : 'unproved';
    }
    if (/^unsolved goals\n/.test(message)) return counterexamples.length ? 'counterexample' : 'unproved';
  }
  return 'error';
}

function compareRow(testCase: Case, expected: boolean | null, value?: boolean) {
  const status: RowStatus = value === undefined ? 'failure'
    : expected === null ? 'undetermined' : expected === value ? 'match' : 'mismatch';
  return {
    ...testCase, expected, value: value ?? null, status,
    ...(status === 'mismatch' ? { direction: value ? 'overallow' : 'overdeny' } : {}),
  };
}

function summarize(rows: readonly ReturnType<typeof compareRow>[]) {
  const matched = rows.filter(row => row.status === 'match').length;
  const mismatched = rows.filter(row => row.status === 'mismatch').length;
  const comparable = matched + mismatched;
  return {
    matched, mismatched, comparable, total: rows.length, partial: comparable < rows.length,
    failed: rows.filter(row => row.status === 'failure').length,
    undetermined: rows.filter(row => row.status === 'undetermined').length,
    overallow: rows.filter(row => row.direction === 'overallow').length,
    overdeny: rows.filter(row => row.direction === 'overdeny').length,
    rate: comparable ? Number((100 * matched / comparable).toFixed(1)) + '%' : '—',
  };
}

function analyze(rule: Rule, cases: readonly Case[], expr: Expr, assertions: readonly Assertion[], runs: readonly Run[]) {
  const output = readValues(runs[0], cases.length);
  const inconsistent = output?.some((value, i) => value !== evaluate(expr, cases[i].values));
  const values = inconsistent ? undefined : output;
  const rows = cases.map((row, i) => compareRow(row, rule.expected[row.id] ?? null, values?.[i]));
  const theorems = assertions.map(({ id, expr }, i) => {
    const counterexamples = values ? cases.filter((row, j) => !evaluate(expr, row.values, values[j])).map(row => row.id) : [];
    return {
      id, status: inconsistent ? 'inconsistent' as const : theoremStatus(runs[i + 1], counterexamples, values !== undefined),
      counterexamples, unconstrained: unconstrained(expr, rule.inputs.length),
    };
  });
  const summary = summarize(rows);
  const executionError = inconsistent || theorems.some(({ status }) => status === 'inconsistent')
    ? 'inconsistent' as const
    : !values || theorems.some(({ status }) => status === 'error') ? 'lean-execution' as const : null;
  const passed = summary.matched === cases.length && theorems.every(({ status }) => status === 'proved');
  return { rows, summary, theorems, executionError, passed };
}

export async function verify(input: Uint8Array, run = runLean, signal?: AbortSignal) {
  const header = { reportVersion: 1 as const, toolVersion: version, leanVersion: LEAN_VERSION, inputHash: hash(input) };
  let prepared: ReturnType<typeof prepareRuleExpressions>;
  let rule: Rule;
  try {
    rule = parseRule(input);
    prepared = prepareRuleExpressions(rule);
  } catch (error) {
    return { report: { ...header, exitCode: 2 as const, error: 'invalid-input' as const,
      reason: error instanceof Error ? error.message : 'Invalid rule' }, sources: [] };
  }

  const { baseline: before, candidate: after, assertions } = prepared;
  const cases = scenarios(rule.inputs.length);
  const forVariant = (variant: LeanSource['variant'], expr: Expr): LeanSource[] => [
    { variant, code: generate(rule.inputs.length, expr) },
    ...assertions.map(({ id, expr: assertion }) => ({
      variant, theoremId: id, code: generate(rule.inputs.length, expr, assertion),
    })),
  ];
  const baselineSources = before === undefined ? [] : forVariant('baseline', before);
  const sources = [...baselineSources, ...forVariant('candidate', after)];
  const generated = sources.map(({ code }) => code);
  const runs = await run(generated, signal).catch(() => []);
  const baseline = before === undefined ? null
    : analyze(rule, cases, before, assertions, runs.slice(0, baselineSources.length));
  const candidate = analyze(rule, cases, after, assertions, runs.slice(baselineSources.length));
  const comparisons = baseline ? candidate.rows.flatMap(({ id, value }, i) => {
    const previous = baseline.rows[i].value;
    return value !== null && previous !== null ? [{ id, changed: value !== previous }] : [];
  }) : [];
  const changed = comparisons.filter(row => row.changed).map(row => row.id);
  const diagnostics = sources.flatMap(({ variant, theoremId }, i): LeanDiagnostic[] => {
    const result = variant === 'baseline' ? baseline : candidate;
    const run = runs[i];
    const scope = theoremId === undefined ? { variant } : { variant, theoremId };
    if (!run || run.kind === 'error') return [{ ...scope, code: run?.code ?? 'lean-runtime' }];
    if (theoremId === undefined && result?.summary.failed && result.executionError !== 'inconsistent') {
      return [{ ...scope, code: 'lean-invalid-output' }];
    }
    if (result?.theorems.some(theorem => theorem.id === theoremId && theorem.status === 'error')) {
      return [{ ...scope, code: 'lean-proof-error' }];
    }
    return [];
  });
  const errors = [baseline?.executionError, candidate.executionError];
  const error = errors.includes('inconsistent') ? 'inconsistent' : errors.includes('lean-execution') ? 'lean-execution' : null;
  const exitCode: ExitCode = error ? 2 : candidate.passed ? 0 : 1;
  return { report: { ...header, exitCode, error, generatedHash: hash(JSON.stringify(generated)),
    inputs: rule.inputs, baseline, candidate, changed, changedCompared: comparisons.length, diagnostics }, sources };
}

export type VerificationReport = Awaited<ReturnType<typeof verify>>['report'];

export async function check(input: Uint8Array, run = runLean, signal?: AbortSignal): Promise<VerificationReport> {
  return (await verify(input, run, signal)).report;
}
