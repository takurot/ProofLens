import { MAX_RULE_BYTES } from '../core/input';
import { localJson } from './local-request';

type JsonBytes = { bytes: Uint8Array } | { response: Response };
type JsonRequest = { value: unknown } | { response: Response };

function reject(status: number, error: string) {
  return { response: localJson({ error }, status) };
}

export async function readJsonBytes(request: Request): Promise<JsonBytes> {
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json') return reject(415, 'JSON 形式で送信してください。');
  if (!request.body) return reject(400, 'JSON の本文がありません。');

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RULE_BYTES) {
        void reader.cancel().catch(() => undefined);
        return reject(413, '送信内容が大きすぎます。');
      }
      chunks.push(value);
    }
  } catch {
    return reject(400, 'JSON を読み取れませんでした。');
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes };
}

export async function readJsonRequest(request: Request): Promise<JsonRequest> {
  const input = await readJsonBytes(request);
  if ('response' in input) return input;
  try {
    return { value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input.bytes)) };
  } catch {
    return reject(400, 'JSON を読み取れませんでした。');
  }
}
