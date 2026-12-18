import { verify } from '../../../lib/core/report';
import { readJsonBytes } from '../../../lib/server/json-request';
import { issueLocalToken, localJson, rejectLocalMutation } from '../../../lib/server/local-request';

export const runtime = 'nodejs';
export const GET = issueLocalToken;

export async function POST(request: Request): Promise<Response> {
  const forbidden = rejectLocalMutation(request);
  if (forbidden) return forbidden;
  const input = await readJsonBytes(request);
  if ('response' in input) return input.response;
  return localJson(await verify(input.bytes, undefined, request.signal));
}
