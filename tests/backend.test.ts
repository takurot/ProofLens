import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as interpret } from '../app/api/interpret/route';
import { POST as verify } from '../app/api/verify/route';
import { CODE, SCENARIOS, THEOREM } from '../lib/prooflens';
import { runLean, type Run } from '../lib/core/runner.ts';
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

vi.mock('../lib/core/runner.ts', () => ({ runLean: vi.fn() }));

const mockRunLean = vi.mocked(runLean);
const success = (stdout = ''): Run => ({ kind: 'success', stdout, stderr: '' });
const proofFailure: Run = {
  kind: 'failed',
  stdout: 'Proof.lean:6:51: error: Tactic `decide` proved that the proposition\n  False\nis false\n',
  stderr: '',
};

afterEach(() => {
  mockRunLean.mockReset();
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
  expect(mockRunLean).not.toHaveBeenCalled();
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
    mockRunLean.mockResolvedValueOnce([success(before), proofFailure]);
    const result = await verifyVariant('before');
    expect(mockRunLean).toHaveBeenCalledTimes(1);
    expect(result.rows.map(({ id }) => id)).toEqual(ids);
    expect(result.theorem).toMatchObject({ status: 'counterexample', counterexampleIds: ['s_001', 's_011'] });
  });

  it('detects proof contradictions and preserves confirmed counterexamples on execution failure', async () => {
    mockRunLean.mockResolvedValueOnce([success(before), success()]);
    expect((await verifyVariant('before')).theorem.status).toBe('inconsistent');
    mockRunLean.mockResolvedValueOnce([success(before), { kind: 'failed', stdout: 'private diagnostic', stderr: '' }]);
    const result = await verifyVariant('before');
    expect(result.theorem).toMatchObject({ status: 'error', counterexampleIds: ['s_001', 's_011'] });
    expect(JSON.stringify(result)).not.toContain('private diagnostic');
  });

  it('separates success, unproved, and evaluation failures', async () => {
    mockRunLean.mockResolvedValueOnce([success(after), success()]);
    expect((await verifyVariant('after')).theorem.status).toBe('proved');
    mockRunLean.mockResolvedValueOnce([success('bad output'), proofFailure]);
    const partial = await verifyVariant('after');
    expect(partial.theorem.status).toBe('unproved');
    expect(partial.rows.every(({ error }) => error)).toBe(true);
  });

  it('reports a batch that failed before starting', async () => {
    mockRunLean.mockRejectedValueOnce(new Error('File could not be opened'));
    const result = await verifyVariant('before');
    expect(result.rows.every(({ error }) => !!error)).toBe(true);
    expect(result.theorem.status).toBe('error');
  });

  it('rejects unknown variants without running a command', async () => {
    const response = await verify(request({ variant: 'other' }));
    expect(response.status).toBe(400);
    expect(mockRunLean).not.toHaveBeenCalled();
  });

  it('rejects non-JSON verification requests without running a command', async () => {
    const textRequest = new Request('http://localhost/api', { method: 'POST', headers: localHeaders, body: '{"variant":"before"}' });
    expect((await verify(textRequest)).status).toBe(415);
    expect(mockRunLean).not.toHaveBeenCalled();
  });

  it('runs both fixed sources through the shared Lean runner with the request signal', async () => {
    mockRunLean.mockResolvedValueOnce([success(before), proofFailure]);
    const req = request({ variant: 'before', code: 'ignored user code' });
    const response = await verify(req);
    expect(response.status).toBe(200);
    expect((await response.json()).theorem.status).toBe('counterexample');
    expect(mockRunLean).toHaveBeenCalledExactlyOnceWith([
      expect.stringContaining('#eval'), expect.stringContaining(THEOREM),
    ], req.signal);
    for (const source of mockRunLean.mock.calls[0][0]) {
      expect(source).toContain(CODE.before);
      expect(source).not.toContain('ignored user code');
    }
  });

  it('returns safe localized execution errors and preserves confirmed counterexamples', async () => {
    mockRunLean.mockResolvedValueOnce([success(before),
      { kind: 'error', code: 'lean-timeout', error: 'private diagnostic' },
    ]);
    const result = await verifyVariant('before');
    expect(result.theorem).toMatchObject({
      status: 'error', counterexampleIds: ['s_001', 's_011'], error: 'Lean の実行がタイムアウトしました。',
    });
    expect(JSON.stringify(result)).not.toContain('private diagnostic');
  });

  it('does not claim a proof when Lean emits diagnostics despite exit 0', async () => {
    mockRunLean.mockResolvedValueOnce([success(after), { kind: 'success', stdout: '', stderr: 'unexpected warning' }]);
    const result = await verifyVariant('after');
    expect(result.theorem.status).toBe('error');
    expect(JSON.stringify(result)).not.toContain('unexpected warning');
  });
});
