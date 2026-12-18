import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runLean } from '../lib/core/runner';

vi.mock('node:os', async (original) => {
  const os = await original<typeof import('node:os')>();
  return { ...os, tmpdir: vi.fn(os.tmpdir), userInfo: vi.fn(os.userInfo) };
});

let home: string;
let binary: string;
let scratch: string;
let log: string;

function install(version = '4.37.0') {
  writeFileSync(binary, `#!${process.execPath}
const fs = require('node:fs');
const record = value => fs.appendFileSync(${JSON.stringify(log)}, value + '\\n');
if (process.argv[2] === '--version') {
  console.log('Lean (version ${version}, test)');
  process.exit(0);
}
const input = fs.readFileSync(process.argv[2], 'utf8');
record('start ' + process.pid);
process.on('exit', () => record('end'));
switch (input) {
  case 'env': console.log(JSON.stringify([process.cwd(), process.env])); break;
  case 'hang': setInterval(() => {}, 1000); break;
  case 'bad': process.exitCode = 1; break;
  case 'crash': process.exitCode = 2; break;
  case 'slow': setTimeout(() => console.log(input), 150); break;
  default:
    process.stdout.write('あ'.repeat(20000));
    process.stderr.write('x'.repeat(Number(input)));
}
`, { mode: 0o700 });
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'runner-test-'));
  scratch = join(home, 'scratch');
  mkdirSync(scratch);
  const bin = join(home, '.elan/toolchains/leanprover--lean4---v4.37.0/bin');
  mkdirSync(bin, { recursive: true });
  binary = join(bin, 'lean');
  log = join(home, 'events');
  vi.mocked(userInfo).mockReturnValue({ ...userInfo(), homedir: home });
  vi.mocked(tmpdir).mockReturnValue(scratch);
  install();
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  const leftovers = readdirSync(scratch);
  rmSync(home, { recursive: true, force: true });
  expect(leftovers).toEqual([]);
});

it('isolates cwd, PATH, secrets and Lean configuration', async () => {
  for (const key of ['PATH', 'LEAN_PATH', 'OPENAI_API_KEY', 'ELAN_HOME']) vi.stubEnv(key, 'secret');
  const [result] = await runLean(['env']);
  expect(result.kind).toBe('success');
  if (result.kind !== 'success') return;
  const [cwd, env] = JSON.parse(result.stdout);
  expect(cwd).toContain(scratch.split('/').at(-2));
  expect(existsSync(cwd)).toBe(false);
  expect(JSON.stringify(env)).not.toContain('secret');
});

it('counts bytes across both streams and preserves individual exit results', async () => {
  const runs = await runLean(['5536', '5537', 'bad', 'crash']);
  expect(runs.map(run => run.kind)).toEqual(['success', 'error', 'failed', 'error']);
  expect(runs[1]).toMatchObject({ code: 'lean-output-limit', error: expect.stringContaining('64 KiB') });
});

it.each(['missing', 'wrong version', 'spawn failure'])('provides installation help on %s', async mode => {
  if (mode === 'missing') rmSync(binary);
  if (mode === 'wrong version') install('4.37.01');
  if (mode === 'spawn failure') writeFileSync(binary, '#!/missing/interpreter\n');
  const code = { missing: 'lean-missing', 'wrong version': 'lean-version', 'spawn failure': 'lean-runtime' }[mode];
  expect(await runLean(['env'])).toEqual([{ kind: 'error', code,
    error: expect.stringContaining('elan toolchain install leanprover/lean4:v4.37.0') }]);
  expect(existsSync(log)).toBe(false);
});

it('limits parallel invocations across batches', async () => {
  const runs = await Promise.all([runLean(['slow', 'slow']), runLean(['slow', 'slow'])]);
  expect(runs.flat().every(run => run.kind === 'success')).toBe(true);
  const events = readFileSync(log, 'utf8').trim().split('\n');
  let active = 0;
  expect(Math.max(...events.map(event => active += event === 'end' ? -1 : 1))).toBe(2);
});

it.each(['abort', 'process', 'batch'])('reaps blocked jobs on %s', async mode => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const controller = new AbortController();
  const runs = runLean(['hang', 'hang', 'bad'], controller.signal);
  await vi.waitUntil(() => existsSync(log) && readFileSync(log, 'utf8').trim().split('\n').length === 2, { timeout: 4000 });
  const pids = readFileSync(log, 'utf8').trim().split('\n').map(line => Number(line.split(' ')[1]));
  if (mode === 'abort') controller.abort();
  else vi.advanceTimersByTime(mode === 'batch' ? 120000 : 15000);
  const results = await runs;
  expect(results.map(run => run.kind)).toEqual(['error', 'error', mode === 'process' ? 'failed' : 'error']);
  const code = mode === 'abort' ? 'lean-cancelled' : 'lean-timeout';
  for (const result of results.slice(0, 2)) expect(result).toMatchObject({ kind: 'error', code });
  for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow();
});

it('never launches cancelled work', async () => {
  expect(await runLean(['slow'], AbortSignal.abort())).toMatchObject([{ kind: 'error' }]);
  expect(existsSync(log)).toBe(false);
});
