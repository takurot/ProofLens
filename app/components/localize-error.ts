const englishErrors = new Map([
  ["回答がありません。", "The API did not return an answer."],
  ["回答が重複しています。", "The API returned duplicate answers."],
  ["この項目への回答が拒否されました。", "The API declined to answer this scenario."],
  ["回答形式が無効です。", "The API returned an invalid answer."],
  ["サーバーに OPENAI_API_KEY が設定されていません。", "OPENAI_API_KEY is missing on the server."],
  ["Decisions API の応答がタイムアウトしました。", "The Decisions API request timed out."],
  ["Decisions API の応答を取得できませんでした。", "Could not reach the Decisions API."],
  ["要件判定を取得できませんでした。", "Could not get policy decisions."],
  ["Lean 4 の実行結果を取得できませんでした。", "Could not get results from Lean 4."],
  ["Lean 4 CLI が見つかりません。", "The Lean 4 CLI could not be found."],
  ["Lean の実行がタイムアウトしました。", "Lean timed out."],
  ["Lean を実行できませんでした。", "Could not run Lean."],
  ["証明と評価の結果が矛盾しています。", "The proof and evaluation results conflict."],
  ["証明を実行できませんでした。", "Could not check the proof."],
  ["Lean の評価を実行できませんでした。", "Could not evaluate the scenarios in Lean."],
  ["Lean の評価結果を読み取れませんでした。", "Could not read the evaluation results from Lean."],
  ["Lean の検証ファイルを処理できませんでした。", "Could not process the Lean verification files."],
  ["修正前または修正後を選択してください。", "Choose a version of the implementation."],
  ["JSON 形式で送信してください。", "Send the request as JSON."],
  ["JSON の本文がありません。", "The request is missing a JSON body."],
  ["送信内容が大きすぎます。", "The request exceeds the size limit."],
  ["JSON を読み取れませんでした。", "Could not read the JSON request."],
]);

export function localizeError(message: string, locale: "en" | "ja"): string {
  if (locale === "ja") return message;

  const httpStatus = /^Decisions API の取得に失敗しました（HTTP (\d{3})）。$/u.exec(message);
  if (httpStatus) return `The Decisions API request failed (HTTP ${httpStatus[1]}).`;

  const characterLimit = /^要件を (\d+) 文字以内で入力してください。$/u.exec(message);
  if (characterLimit) return `Enter a requirement of ${characterLimit[1]} characters or fewer.`;

  return englishErrors.get(message) ?? message;
}
