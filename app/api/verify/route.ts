import { localJson, rejectLocalMutation } from '../../../lib/server/local-request';
import { verifyVariant } from '../../../lib/server/lean';
import { readJsonRequest } from '../../../lib/server/json-request';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  const forbidden = rejectLocalMutation(request);
  if (forbidden) return forbidden;
  const input = await readJsonRequest(request);
  if ('response' in input) return input.response;
  const body = input.value;
  const variant = body && typeof body === 'object' && 'variant' in body ? body.variant : null;
  if (variant !== 'before' && variant !== 'after') {
    return Response.json({ error: '修正前または修正後を選択してください。' }, { status: 400 });
  }

  return localJson(await verifyVariant(variant, request.signal));
}
