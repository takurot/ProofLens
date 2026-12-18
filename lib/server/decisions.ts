import { SCENARIOS, type Decision, type InterpretResult } from '../prooflens';

const source = 'OpenAI Decisions API';
const choices: { value: Decision; description: string }[] = [
  { value: 'ALLOW', description: 'The policy permits deployment.' },
  { value: 'DENY', description: 'The policy forbids deployment.' },
  { value: 'UNSPECIFIED', description: 'No unique answer follows.' },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAnswer(id: string, matches: Record<string, unknown>[]): InterpretResult['rows'][number] {
  if (matches.length === 0) return { id, error: '回答がありません。' };
  if (matches.length > 1) return { id, error: '回答が重複しています。' };

  const answer = matches[0];
  if (answer.type === 'refusal') return { id, error: 'この項目への回答が拒否されました。' };
  const selected = choices.find(({ value }) => value === answer.choice);
  if (answer.type !== 'choice' || !selected) return { id, error: '回答形式が無効です。' };

  const confidence = answer.confidence;
  if (typeof confidence === 'number' && confidence >= 0 && confidence <= 1) {
    return { id, decision: selected.value, confidence };
  }
  return { id, decision: selected.value };
}

export function parseAnswers(payload: unknown): InterpretResult['rows'] {
  const answers = isRecord(payload) && Array.isArray(payload.answers)
    ? payload.answers.filter(isRecord)
    : [];
  return SCENARIOS.map(({ id }) => parseAnswer(id, answers.filter(({ name }) => name === id)));
}

function failure(error: string): InterpretResult {
  return { source, error, rows: SCENARIOS.map(({ id }) => ({ id, error })) };
}

export async function interpretRequirement(
  requirement: string,
  apiKey = process.env.OPENAI_API_KEY,
  send = fetch,
): Promise<InterpretResult> {
  if (!apiKey?.trim()) return failure('サーバーに OPENAI_API_KEY が設定されていません。');

  const questions = SCENARIOS.map(({ id, ci, approved, hotfix }) => ({
    type: 'choice',
    name: id,
    instructions: [
      'Use only the supplied deployment policy. Do not assume defaults.',
      'Is production deployment allowed in this scenario?',
      `CI passed=${ci}, admin approved=${approved}, emergency hotfix=${hotfix}.`,
      'If the policy is silent, ambiguous or contradictory, choose UNSPECIFIED.',
    ].join(' '),
    choices,
  }));

  try {
    const response = await send('https://api.openai.com/v1/decisions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-6-luna', input: requirement, questions }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return failure(`Decisions API の取得に失敗しました（HTTP ${response.status}）。`);
    return { source, rows: parseAnswers(await response.json()) };
  } catch (error) {
    return failure(error instanceof Error && error.name === 'TimeoutError'
      ? 'Decisions API の応答がタイムアウトしました。'
      : 'Decisions API の応答を取得できませんでした。');
  }
}
