import { randomBytes } from 'node:crypto';

const COOKIE = 'prooflens-token';
const TOKEN = /^[a-f0-9]{64}$/;
const LOOPBACK = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?$/;

function origin(request: Request) {
  const host = request.headers.get('host');
  const forwarded = request.headers.get('x-forwarded-host');
  const site = request.headers.get('sec-fetch-site');
  if (!host || !LOOPBACK.test(host) || (forwarded !== null && forwarded !== host)) return null;
  if (site !== null && site !== 'same-origin' && site !== 'none') return null;
  const protocol = new URL(request.url).protocol;
  if (protocol !== 'http:' && protocol !== 'https:') return null;
  return protocol + '//' + host;
}

function cookieToken(request: Request) {
  return request.headers.get('cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) ?? '';
}

export function localJson(data: unknown, status = 200, headers?: HeadersInit) {
  const result = new Headers(headers);
  result.set('Cache-Control', 'no-store');
  return Response.json(data, { status, headers: result });
}

function forbidden() {
  return localJson({ error: 'Local request rejected' }, 403);
}

export function issueLocalToken(request: Request) {
  const local = origin(request);
  if (!local || (request.headers.has('origin') && request.headers.get('origin') !== local)) return forbidden();
  const existing = cookieToken(request);
  if (TOKEN.test(existing)) return localJson({ token: existing });
  const token = randomBytes(32).toString('hex');
  const secure = local.startsWith('https:') ? '; Secure' : '';
  return localJson({ token }, 200, { 'Set-Cookie': COOKIE + '=' + token + '; Path=/api; HttpOnly; SameSite=Strict' + secure });
}

export function rejectLocalMutation(request: Request) {
  const local = origin(request);
  const token = cookieToken(request);
  if (!local || request.headers.get('origin') !== local || !TOKEN.test(token) ||
    request.headers.get('x-prooflens-token') !== token) return forbidden();
}
