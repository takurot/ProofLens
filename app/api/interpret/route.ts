import { localJson, rejectLocalMutation } from '../../../lib/server/local-request';
import { MAX_REQUIREMENT_LENGTH } from '../../../lib/prooflens';
import { interpretRequirement } from '../../../lib/server/decisions';
import { readJsonRequest } from '../../../lib/server/json-request';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  const forbidden = rejectLocalMutation(request);
  if (forbidden) return forbidden;
  const input = await readJsonRequest(request);
  if ('response' in input) return input.response;
  const body = input.value;
  const requirement = body && typeof body === 'object' && 'requirement' in body ? body.requirement : null;
  if (typeof requirement !== 'string' || !requirement.trim() || requirement.length > MAX_REQUIREMENT_LENGTH) {
    return Response.json({ error: `要件を ${MAX_REQUIREMENT_LENGTH} 文字以内で入力してください。` }, { status: 400 });
  }

  return localJson(await interpretRequirement(requirement));
}
