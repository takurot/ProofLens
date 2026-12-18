import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { POST as interpret } from '../app/api/interpret/route';
import { POST as verify } from '../app/api/verify/route';
import { CODE, SCENARIOS, THEOREM } from '../lib/prooflens';
import { interpretRequirement, parseAnswers } from '../lib/server/decisions';
import { parseEvaluation, verifyVariant } from '../lib/server/lean';

const ids = SCENARIOS.map(({ id }) => id);
const before = '[false, true, false, true, false, true, true, true]';
const after = '[false, false, false, false, false, true, true, true]';
const token = 'a'.repeat(64);
const localHeaders = { host: 'localhost', origin: 'http://localhost', cookie: 'prooflens-token=' + token,
  'x-prooflens-token': token };
const request = (body: unknown) => new Request('http://localhost/api', {
  method: 'POST',
  headers: { ...localHeaders, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));

type LeanCallback = (error: (Error & { code?: string | number; killed?: boolean }) | null, stdout: string, stderr: string) => void;
type LeanExec = (
  binary: string, args: string[], options: { timeout: number }, callback: LeanCallback,
) => void;
const mockExecFile = execFile as unknown as Mock<LeanExec>;
const isCases = (file: string) => basename(file) === 'Cases.lean';

afterEach(() => {
  mockExecFile.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Decisions API', () => {
  it('sends one request containing all eight named choice questions and only the requirement', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      answers: ids.map((name) => ({ name, type: 'choice', choice: 'DENY' })).toReversed(),
    }));
    const result = await interpretRequirement('CI is required.', 'test-key', send);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, options] = send.mock.calls[0];
    const body = JSON.parse(String(options?.body));
    expect(url).toBe('https://api.openai.com/v1/decisions');
    expect(options?.method).toBe('POST');
    expect(body).toMatchObject({ input: 'CI is required.', model: 'gpt-6-luna' });
    expect(Object.keys(body).sort()).toEqual(['input', 'model', 'questions']);
    expect(body.questions.map((item: { name: string }) => item.name)).toEqual(ids);
    expect(result.rows).toEqual(ids.map((id) => ({ id, decision: 'DENY' })));
  });

  it('retains valid answers alongside refusals, duplicates, unknown values and missing IDs', () => {
    const rows = parseAnswers({ answers: [
      { name: 's_000', type: 'choice', choice: 'UNSPECIFIED', confidence: 0.7 },
      { name: 's_001', type: 'refusal' },
      { name: 's_010', type: 'choice', choice: 'ALLOW' },
      { name: 's_010', type: 'choice', choice: 'ALLOW' },
      { name: 's_011', type: 'choice', choice: 'MAYBE' },
      { name: 's_111', type: 'choice', choice: 'DENY' },
      { name: 's_222', type: 'choice', choice: 'ALLOW' },
      null,
    ] });
    expect(rows.map(({ id }) => id)).toEqual(ids);
    expect(rows[0]).toEqual({ id: 's_000', decision: 'UNSPECIFIED', confidence: 0.7 });
    expect(rows[7]).toEqual({ id: 's_111', decision: 'DENY' });
    expect(rows.filter(({ error }) => error)).toHaveLength(6);
    expect(parseAnswers({}).every(({ error }) => error)).toBe(true);
  });

  it('handles upstream failure and avoids leaking upstream information', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response('private details', { status: 403 }));
    const result = await interpretRequirement('policy', 'test-key', send);
    expect(result.rows.filter(({ error }) => error)).toHaveLength(8);
    expect(result.error).toBeTruthy();
    expect(JSON.stringify(result)).not.toContain('private details');
  });

  it.each(['TimeoutError', 'NetworkError'])('returns row errors on %s', async (name) => {
    const send = vi.fn<typeof fetch>().mockRejectedValue(new DOMException('sensitive data', name));
    const result = await interpretRequirement('policy', 'test-key', send);
    expect(result.rows.every(({ error }) => error)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('sensitive data');
  });

  it('rejects invalid requests and returns typed row errors without a key', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    expect((await interpret(request({ requirement: '   ' }))).status).toBe(400);
    expect((await interpret(request(null))).status).toBe(400);
    expect((await interpret(request({ requirement: 'x'.repeat(8001) }))).status).toBe(400);
    const response = await interpret(request({ requirement: 'policy' }));
    expect(response.status).toBe(200);
    expect((await response.json()).rows).toHaveLength(8);
    expect(send).not.toHaveBeenCalled();
  });

  it('only accepts JSON media type and rejects oversized bodies without relying on Content-Length', async () => {
    const textRequest = new Request('http://localhost/api', {
      method: 'POST', headers: { ...localHeaders, 'Content-Type': 'text/plain' }, body: '{"requirement":"policy"}',
    });
    expect((await interpret(textRequest)).status).toBe(415);
    expect((await interpret(request({ requirement: 'policy', padding: 'x'.repeat(65536) }))).status).toBe(413);
    const invalidJson = new Request('http://localhost/api', {
      method: 'POST', headers: { ...localHeaders, 'Content-Type': 'application/json; charset=utf-8' }, body: '{',
    });
    expect((await interpret(invalidJson)).status).toBe(400);
  });
});

it('rejects cross-origin demo mutations before calling Lean or the provider', async () => {
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  for (const [handler, payload] of [
    [interpret, { requirement: 'A rule' }],
    [verify, { variant: 'after' }],
  ] as const) {
    const input = new Request('http://localhost/api', {
      method: 'POST', headers: { ...localHeaders, origin: 'http://localhost:8080', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect((await handler(input)).status).toBe(403);
  }
  expect(mockExecFile).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

describe('Lean verification', () => {
  it('accepts only one list containing exactly eight booleans', () => {
    expect(parseEvaluation(`${before}\n`)).toEqual([false, true, false, true, false, true, true, true]);
    for (const output of ['', `${before}\n${after}`, '[false]', before.replace('true', '1'), `noise\n${before}`]) {
      expect(parseEvaluation(output)).toBeUndefined();
    }
  });

  it('returns evaluation and both counterexamples when the proof fails', async () => {
    const run = vi.fn(async (file: string) => isCases(file)
      ? { kind: 'success' as const, stdout: before }
      : { kind: 'failed' as const });
    const result = await verifyVariant('before', run);
    expect(run).toHaveBeenCalledTimes(2);
    expect(result.rows.map(({ id }) => id)).toEqual(ids);
    expect(result.theorem).toMatchObject({ status: 'counterexample', counterexampleIds: ['s_001', 's_011'] });
  });

  it('detects proof contradictions and preserves confirmed counterexamples on execution failure', async () => {
    const run = (kind: 'success' | 'error') => async (file: string) => ({
      kind: isCases(file) ? 'success' as const : kind,
      stdout: isCases(file) ? before : '',
    });
    expect((await verifyVariant('before', run('success'))).theorem.status).toBe('inconsistent');
    expect((await verifyVariant('before', run('error'))).theorem).toMatchObject({
      status: 'error', counterexampleIds: ['s_001', 's_011'],
    });
  });

  it('separates success, unproved, and evaluation failures', async () => {
    const run = (kind: 'success' | 'failed', stdout: string) => async (file: string) => ({
      kind: isCases(file) ? 'success' as const : kind,
      stdout: isCases(file) ? stdout : '',
    });
    expect((await verifyVariant('after', run('success', after))).theorem.status).toBe('proved');
    const partial = await verifyVariant('after', run('failed', 'bad output'));
    expect(partial.theorem.status).toBe('unproved');
    expect(partial.rows.every(({ error }) => error)).toBe(true);
  });

  it('preserves evaluation even if the proof cannot be started', async () => {
    const run = async (file: string) => {
      if (isCases(file)) return { kind: 'success' as const, stdout: before };
      throw new Error('File could not be opened');
    };
    const result = await verifyVariant('before', run);
    expect(result.rows.every(({ error }) => !error)).toBe(true);
    expect(result.theorem).toMatchObject({ status: 'error', counterexampleIds: ['s_001', 's_011'] });
  });

  it('rejects unknown variants without running a command', async () => {
    const response = await verify(request({ variant: 'other' }));
    expect(response.status).toBe(400);
    expect(mockExecFile).not.toHaveBeenCalled();
  });

  it('rejects non-JSON verification requests without running a command', async () => {
    const textRequest = new Request('http://localhost/api', { method: 'POST', headers: localHeaders, body: '{"variant":"before"}' });
    expect((await verify(textRequest)).status).toBe(415);
    expect(mockExecFile).not.toHaveBeenCalled();
  });

  it('uses the same fixed definition for both CLI calls and classifies a proof diagnostic', async () => {
    mockExecFile.mockImplementation((binary, [file], options, complete) => {
      expect(binary).toBe('lean');
      expect(options.timeout).toBe(15_000);
      const contents = readFileSync(file, 'utf8');
      expect(contents).toContain(CODE.before);
      expect(contents).not.toContain('ignored user code');
      if (isCases(file)) return complete(null, before, '');
      expect(contents).toContain(THEOREM);
      complete(Object.assign(new Error(), { code: 1 }), `${file}:6:3: error: tactic failed`, '');
    });

    const response = await verify(request({ variant: 'before', code: 'ignored user code' }));
    expect(response.status).toBe(200);
    expect((await response.json()).theorem.status).toBe('counterexample');
    expect(mockExecFile).toHaveBeenCalledTimes(2);
  });

  it('reports execution errors when Lean cannot be located', async () => {
    mockExecFile.mockImplementation((_binary, _args, _options, complete) => {
      complete(Object.assign(new Error(), { code: 'ENOENT' }), '', '');
    });
    const response = await verify(request({ variant: 'after' }));
    const result = await response.json();
    expect(result.rows.every(({ error }: { error?: string }) => error)).toBe(true);
    expect(result.theorem).toMatchObject({ status: 'error', counterexampleIds: [] });
    expect(mockExecFile).toHaveBeenCalledTimes(4);
  });

  it('uses the elan install if Lean is outside the server PATH', async () => {
    vi.stubEnv('ELAN_HOME', '/elan-test-home');
    mockExecFile.mockImplementation((binary, [file], _options, complete) => {
      if (binary === 'lean') {
        return complete(Object.assign(new Error(), { code: 'ENOENT' }), '', '');
      }
      expect(binary.endsWith(join('elan-test-home', 'bin', 'lean'))).toBe(true);
      complete(null, isCases(file) ? after : '', '');
    });
    const response = await verify(request({ variant: 'after' }));
    const result = await response.json();
    expect(result.rows.map(({ allowed }: { allowed: boolean }) => allowed)).toEqual(parseEvaluation(after));
    expect(result.theorem.status).toBe('proved');
  });

  it('reports checked process failures without claiming a proof', async () => {
    mockExecFile.mockImplementation((_binary, [file], _options, complete) => {
      const error = Object.assign(new Error(), isCases(file) ? { killed: true } : { code: 1 });
      complete(error, 'private diagnostic without a recognizable Lean error location', '');
    });
    const response = await verify(request({ variant: 'after' }));
    const result = await response.json();
    expect(result.error).toMatch(/タイムアウト/);
    expect(result.theorem).toMatchObject({ status: 'error', counterexampleIds: [] });
    expect(JSON.stringify(result)).not.toContain('private diagnostic');
  });
});
