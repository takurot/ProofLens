import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { check } from '../lib/core/report';
import type { Run } from '../lib/core/runner';
import { regressions } from './fixtures/rules';

const rule = {
  schemaVersion: 1, requirement: 'private requirement', inputs: ['active'], candidate: 'active',
  expected: { s_0: false, s_1: true }, invariants: [{ id: 'required', assert: '!result || active' }],
};
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const success = (stdout = ''): Run => ({ kind: 'success', stdout, stderr: '' });
const values = success('[false, true]');
const error = { kind: 'error', error: '/private/path API_KEY' } as const;
const simulate = (...runs: Run[]) => async () => runs;

it.each(regressions)('checks both variants with real Lean for $name', async ({ name, rows, changed }) => {
  const file = readFileSync('examples/' + name + '.json');
  const result = await check(file);
  expect(result).toMatchObject({
    reportVersion: 1, exitCode: 0, inputHash: createHash('sha256').update(file).digest('hex'),
    baseline: {
      rows: rows.map(({ id, expected, before }) => ({ id, expected, value: before })),
      summary: { matched: rows.length - changed.length },
      theorems: [{ status: 'counterexample', counterexamples: changed }],
    },
    candidate: {
      rows: rows.map(({ id, expected, after }) => ({ id, expected, value: after })),
      summary: { rate: '100%' },
      theorems: [{ status: 'proved' }],
    },
    changed,
  });
  expect(JSON.stringify(result)).not.toContain(JSON.parse(file.toString()).requirement);
}, 30000);

it('keeps violations independent of agreement and the converse', async () => {
  const deny = await check(bytes({ ...rule, candidate: 'false' }));
  expect(deny).toMatchObject({ exitCode: 1, candidate: {
    summary: { rate: '50%', overdeny: 1 }, theorems: [{ status: 'proved' }],
  } });
  const allow = await check(bytes({ ...rule, candidate: 'true', expected: { s_0: true, s_1: true } }));
  expect(allow).toMatchObject({ exitCode: 1, candidate: {
    summary: { rate: '100%' }, theorems: [{ status: 'counterexample', counterexamples: ['s_0'] }],
  } });
}, 30000);

it('rejects malformed input before starting Lean', async () => {
  const run = vi.fn();
  for (const input of [Buffer.from('{'), bytes({ ...rule, candidate: 'unknown' }),
    bytes({ ...rule, invariants: [{ id: 'bad', assert: '!' }] })]) {
    expect(await check(input, run)).toMatchObject({ reportVersion: 1, exitCode: 2, error: 'invalid-input' });
  }
  expect(run).not.toHaveBeenCalled();
});

it('distinguishes partial and empty comparisons from success', async () => {
  for (const [expected, rate] of [[{ s_1: true }, '100%'], [{}, '—']] as const) {
    expect(await check(bytes({ ...rule, expected }), simulate(values, success()))).toMatchObject({
      exitCode: 1, candidate: { summary: { rate, partial: true } },
    });
  }
});

it('retains valid siblings and counterexamples on proof failures without leaking diagnostics', async () => {
  const input = bytes({ ...rule, invariants: [...rule.invariants, { id: 'other', assert: '!result' }] });
  const result = await check(input, simulate(values, success(), error));
  expect(result).toMatchObject({ exitCode: 2, candidate: {
    theorems: [{ status: 'proved' }, { status: 'error', counterexamples: ['s_1'] }],
  } });
  expect(JSON.stringify(result)).not.toMatch(/private|API_KEY/);
});

it('rejects contradictions, incorrect evaluation order, warnings and truncated output', async () => {
  for (const run of [simulate(success('[true, false]'), success()), simulate(values, success('warning: sorry')),
    simulate(success('[true]'), success()), simulate(values), simulate(error, success())]) {
    expect(await check(bytes(rule), run)).toMatchObject({ exitCode: 2 });
  }
  const bad = bytes({ ...rule, candidate: 'true' });
  expect(await check(bad, simulate(success('[true, true]'), success()))).toMatchObject({
    exitCode: 2, candidate: { theorems: [{ status: 'inconsistent', counterexamples: ['s_0'] }] },
  });
});

it('reports unavailable baseline and never infers changes from missing values', async () => {
  const result = await check(bytes({ ...rule, baseline: 'active' }), simulate(error, success(), values, success()));
  expect(result).toMatchObject({ exitCode: 2, changed: [], baseline: { summary: { failed: 2 } } });
});

it('serializes deterministically and flags vacuous properties', async () => {
  const input = bytes({ ...rule, invariants: [{ id: 'any', assert: 'true' }] });
  const run = simulate(values, success());
  const result = await check(input, run);
  expect(result).toMatchObject({ exitCode: 0, candidate: { theorems: [{ unconstrained: true }] } });
  expect(JSON.stringify(await check(input, run))).toEqual(JSON.stringify(result));
});

it('redacts arbitrary field names in invalid reports', async () => {
  for (const input of [bytes({ ...rule, '/private/path API_KEY': true }),
    Buffer.from('{"/private/path API_KEY":true,"/private/path API_KEY":false}')]) {
    const result = await check(input);
    expect(result).toMatchObject({ exitCode: 2, error: 'invalid-input' });
    expect(JSON.stringify(result)).not.toMatch(/private|API_KEY/);
  }
});

it('separates a proof left open from a contradiction about the same evaluated rule', async () => {
  const failed = (stdout: string): Run => ({ kind: 'failed', stdout, stderr: '' });
  const unproved = await check(bytes(rule), simulate(values, failed('Proof.lean:2:1: error: unsolved goals\n⊢ True\n')));
  expect(unproved).toMatchObject({ exitCode: 1, candidate: { theorems: [{ status: 'unproved' }] } });
  const contradiction = await check(bytes(rule), simulate(values,
    failed('Proof.lean:2:1: error: Tactic `decide` proved that the proposition\n  ∀ x, x\nis false\n')));
  expect(contradiction).toMatchObject({ exitCode: 2, error: 'inconsistent' });
});

it.each([
  ['baseline', { baseline: '(' }, 'Expected a declared input or boolean'],
  ['candidate', { candidate: 'unknown' }, 'Expected a declared input or boolean'],
  ['candidate', { candidate: '!'.repeat(17) + 'true' }, 'Expression exceeds 16 nesting levels'],
  ['invariants[0].assert', { invariants: [{ id: 'bad', assert: '(result' }] }, 'Expected closing parenthesis'],
])('reports the syntax error in %s before starting Lean', async (field, patch, reason) => {
  const run = vi.fn();
  expect(await check(bytes({ ...rule, ...patch }), run)).toMatchObject({
    exitCode: 2, error: 'invalid-input', reason: field + ': ' + reason,
  });
  expect(run).not.toHaveBeenCalled();
});

it('scopes safe diagnostics to the failed variant and proof', async () => {
  const result = await check(bytes({ ...rule, baseline: 'active' }),
    simulate({ ...error, code: 'lean-temp' }, success(), values, { ...error, code: 'lean-timeout' }));
  expect(result).toMatchObject({
    exitCode: 2, changed: [], changedCompared: 0,
    diagnostics: [
      { variant: 'baseline', code: 'lean-temp' },
      { variant: 'candidate', theoremId: 'required', code: 'lean-timeout' },
    ],
  });
  expect(JSON.stringify(result)).not.toMatch(/private|API_KEY/);
});

it('counts change comparisons even when expectations are unavailable', async () => {
  const result = await check(bytes({ ...rule, baseline: 'active', expected: {} }),
    simulate(values, success(), values, success()));
  expect(result).toMatchObject({ exitCode: 1, changed: [], changedCompared: 2, diagnostics: [] });
});
