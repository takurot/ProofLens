import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { GET, POST } from '../app/api/check/route';
import { verify } from '../lib/core/report';

vi.mock('../lib/core/report', () => ({ verify: vi.fn(async () => ({ report: { reportVersion: 1 }, sources: [] })) }));

const origin = 'http://127.0.0.1:3000';
const url = origin + '/api/check';

async function credentials() {
  const response = await GET(new Request(url, { headers: { Host: '127.0.0.1:3000' } }));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('set-cookie')).toContain('HttpOnly');
  return {
    host: '127.0.0.1:3000', origin,
    cookie: response.headers.get('set-cookie')!.split(';')[0],
    'x-prooflens-token': (await response.json()).token,
    'content-type': 'application/json',
  };
}

it('checks the origin, host, and mutation token before sending anything to Lean', async () => {
  const headers = await credentials();
  vi.mocked(verify).mockClear();
  expect((await GET(new Request(url, { headers: { host: 'other.example' } }))).status).toBe(403);
  expect((await GET(new Request(url, { headers: { ...headers, 'sec-fetch-site': 'cross-site' } }))).status).toBe(403);
  const invalidHeaders: Record<string, string>[] = [
    { origin: 'http://localhost:3000' },
    { origin: 'http://127.0.0.1:8080' },
    { origin: '' },
    { host: 'other.example' },
    { cookie: '' },
    { 'x-prooflens-token': 'bad' },
    { 'x-forwarded-host': 'other.example' },
  ];
  for (const changed of invalidHeaders) {
    expect((await POST(new Request(url, { method: 'POST', headers: { ...headers, ...changed }, body: '{}' }))).status).toBe(403);
  }
  expect(verify).not.toHaveBeenCalled();
});

it('bounds actual bytes and forwards accepted JSON without re-encoding it', async () => {
  const headers = await credentials();
  vi.mocked(verify).mockClear();
  const send = (body: string | Uint8Array<ArrayBuffer>, overrides = {}) =>
    POST(new Request(url, { method: 'POST', headers: { ...headers, ...overrides }, body }));
  expect((await send('{}', { 'content-type': 'text/plain' })).status).toBe(415);
  expect((await send(' '.repeat(65537), { 'content-length': '1' })).status).toBe(413);
  expect(verify).not.toHaveBeenCalled();

  const source = readFileSync('examples/feature.json', 'utf8');
  const response = await send(source);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ report: { reportVersion: 1 }, sources: [] });
  expect(verify).toHaveBeenCalledWith(new TextEncoder().encode(source), undefined, expect.any(AbortSignal));
});
