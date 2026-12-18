import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const cli = fileURLToPath(new URL('../bin/prooflens', import.meta.url));
const deploy = fileURLToPath(new URL('../examples/deploy.json', import.meta.url));
const feature = fileURLToPath(new URL('../examples/feature.json', import.meta.url));
let directory: string;

beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'prooflens-cli-test-')); });
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function run(args: string[], cwd = directory, offline = false, temp?: string) {
  const sandbox = offline && process.platform === 'darwin';
  const executable = sandbox ? '/usr/bin/sandbox-exec' : cli;
  const command = sandbox ? ['-p', '(version 1) (allow default) (deny network*)', cli, ...args] : args;
  const result = spawnSync(executable, command, {
    cwd, encoding: 'utf8', timeout: 30_000,
    env: { PATH: dirname(process.execPath) + ':/usr/bin:/bin', NODE_ENV: 'test', TMPDIR: temp },
  });
  if (result.error) throw result.error;
  return result;
}

function check(file: string, code: number) {
  const result = run(['check', file, '--json']);
  expect(result.status).toBe(code);
  expect(result.stderr === '').toBe(code !== 2);
  return JSON.parse(result.stdout);
}

function save(name: string, input: unknown) {
  writeFileSync(join(directory, name), JSON.stringify(input));
  return name;
}

function fixture(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

it('T01 reports the expected deploy regression and verifies exact input bytes using real Lean', () => {
  expect(check(deploy, 0)).toMatchObject({
    reportVersion: 1, leanVersion: '4.37.0',
    inputHash: createHash('sha256').update(readFileSync(deploy)).digest('hex'),
    generatedHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    baseline: { summary: { matched: 6, total: 8 },
      theorems: [{ status: 'counterexample', counterexamples: ['s_001', 's_011'] }] },
    candidate: { summary: { matched: 8, total: 8 }, theorems: [{ status: 'proved' }] },
    changed: ['s_001', 's_011'],
  });
}, 35_000);

it('T02 creates the invite example once, shows the diff, and rejects the reversed candidate', () => {
  const name = 'feature.json';
  const path = join(directory, name);
  expect(run(['init', name]).status).toBe(0);
  const created = readFileSync(path, 'utf8');
  expect(created).toBe(readFileSync(feature, 'utf8'));
  expect(run(['init', name]).status).toBe(2);
  expect(readFileSync(path, 'utf8')).toBe(created);
  expect(check(name, 0)).toMatchObject({
    changed: ['s_01'], candidate: { summary: { matched: 4, total: 4 } },
  });

  const text = run(['check', name]);
  expect(text.status).toBe(0);
  expect(text.stderr).toBe('');
  expect(text.stdout).toMatch(/Changed: s_01/);
  expect(text.stdout).toMatch(/s_01.*active=false.*invited=true.*overallow/);
  expect(text.stdout).toMatch(/active_required: counterexample \(s_01\)/);
  expect(text.stdout).toMatch(/active_required: proved/);

  const rule = JSON.parse(created);
  expect(check(save(name, { ...rule, baseline: rule.candidate, candidate: rule.baseline }), 1))
    .toMatchObject({ changed: ['s_01'], exitCode: 1 });
}, 95_000);

it('T03 reports overdenials and counterexamples independently of agreement', () => {
  const rule = fixture(deploy);
  expect(check(save('deny.json', { ...rule, candidate: 'false' }), 1)).toMatchObject({
    candidate: { summary: { overdeny: 3 }, theorems: [{ status: 'proved' }] },
  });
  const expected = { ...rule.expected, s_001: true, s_011: true };
  expect(check(save('allow.json', { ...rule, candidate: rule.baseline, expected }), 1)).toMatchObject({
    candidate: { summary: { rate: '100%' },
      theorems: [{ status: 'counterexample', counterexamples: ['s_001', 's_011'] }] },
  });
}, 65_000);

it('T04 distinguishes partial 100% agreement from no resolved expectations', () => {
  const rule = fixture(feature);
  for (const [expected, rate, undetermined] of [[{ s_00: false, s_11: true }, '100%', 2], [{}, '—', 4]]) {
    expect(check(save('pending.json', { ...rule, expected }), 1)).toMatchObject({
      candidate: { summary: { rate, partial: true, undetermined } },
    });
  }
}, 65_000);

it('T05 enumerates boundary widths and rejects invalid rules and unreadable files', () => {
  const rule = { ...fixture(feature), baseline: undefined, candidate: 'false', expected: {},
    invariants: [{ id: 'always', assert: '!result' }] };
  const width = (count: number) => ({ ...rule, inputs: Array.from({ length: count }, (_, i) => 'x' + i) });
  for (const size of [1, 8]) {
    const result = check(save('width.json', width(size)), 1);
    expect(result.candidate.rows).toHaveLength(2 ** size);
    expect(result.candidate.rows.at(-1).id).toBe('s_' + '1'.repeat(size));
  }

  for (const invalid of [width(9), { ...rule, candidate: 'unknown' }, { ...rule, candidate: '!'.repeat(17) + 'true' }]) {
    expect(check(save('invalid.json', invalid), 2)).toMatchObject({ error: 'invalid-input' });
  }
  const malformed = join(directory, 'malformed.json');
  writeFileSync(malformed, '{"schemaVersion":1,"schemaVersion":1}');
  expect(check(malformed, 2)).toMatchObject({ error: 'invalid-input', reason: expect.stringContaining('duplicate') });
  writeFileSync(malformed, Buffer.alloc(64 * 1024 + 1, ' '));
  expect(check(malformed, 2)).toMatchObject({ error: 'invalid-input', reason: expect.stringContaining('64 KiB') });
  expect(check('missing.json', 2)).toMatchObject({ error: 'invalid-input', reason: expect.any(String) });
  expect(check(directory, 2)).toMatchObject({ error: 'invalid-input' });
  symlinkSync(feature, join(directory, 'symlink.json'));
  expect(check('symlink.json', 2)).toMatchObject({ error: 'invalid-input' });
}, 95_000);

it('T06 preserves real proved and disproved siblings for the candidate', () => {
  const rule = fixture(feature);
  const input = { ...rule, invariants: [...rule.invariants, { id: 'always_allow', assert: 'result' }] };
  expect(check(save('multiple.json', input), 1).candidate.theorems).toEqual([
    expect.objectContaining({ id: 'active_required', status: 'proved', counterexamples: [] }),
    expect.objectContaining({ id: 'always_allow', status: 'counterexample', counterexamples: ['s_00', 's_01', 's_10'] }),
  ]);
}, 35_000);

it('T07 produces byte-identical output from distinct working directories without API keys', () => {
  const name = 'copied.json';
  writeFileSync(join(directory, name), readFileSync(feature));
  const first = run(['check', name, '--json'], directory, true);
  const second = run(['check', join(directory, name), '--json'], tmpdir(), true);
  expect([first.status, second.status, first.stderr, second.stderr]).toEqual([0, 0, '', '']);
  expect(second.stdout).toBe(first.stdout);
  expect(first.stdout).not.toContain(fixture(feature).requirement);
  expect(first.stdout).not.toContain(directory);
}, 65_000);

it('does not present failed evaluations as unchanged and reports the cause in JSON', () => {
  const blockedTemp = join(directory, 'blocked-temp');
  writeFileSync(blockedTemp, 'not a directory');
  const result = run(['check', feature], directory, false, blockedTemp);
  expect(result.status).toBe(2);
  expect(result.stdout).toContain('Changed: unavailable (0/4 compared)');
  const json = run(['check', feature, '--json'], directory, false, blockedTemp);
  expect(json.status).toBe(2);
  expect(JSON.parse(json.stdout)).toMatchObject({
    error: 'lean-execution', changedCompared: 0,
    diagnostics: expect.arrayContaining([
      { variant: 'baseline', code: 'lean-temp' }, { variant: 'candidate', code: 'lean-temp' },
    ]),
  });
  expect(json.stdout).not.toContain(blockedTemp);
}, 35_000);

it('prints no changes only if all outputs could be compared', () => {
  const rule = fixture(feature);
  const input = save('same.json', { ...rule, baseline: rule.candidate, expected: {} });
  const result = run(['check', input]);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain('Changed: none');
}, 35_000);
