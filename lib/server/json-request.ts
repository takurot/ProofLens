const MAX_JSON_BYTES = 64 * 1024;

type JsonRequest = { value: unknown } | { response: Response };

function reject(status: number, error: string): JsonRequest {
  return { response: Response.json({ error }, { status }) };
}

export async function readJsonRequest(request: Request): Promise<JsonRequest> {
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json') return reject(415, 'JSON 形式で送信してください。');
  if (!request.body) return reject(400, 'JSON の本文がありません。');

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_JSON_BYTES) {
        void reader.cancel().catch(() => undefined);
        return reject(413, '送信内容が大きすぎます。');
      }
      text += decoder.decode(value, { stream: true });
    }
    return { value: JSON.parse(text + decoder.decode()) };
  } catch {
    return reject(400, 'JSON を読み取れませんでした。');
  } finally {
    reader.releaseLock();
  }
}
