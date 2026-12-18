import type { Locale } from "./demo-copy";

export const ruleWorkspaceCopy = {
  en: {
    title: "Verify a rule",
    intro: "Compare Boolean rules against expected outcomes and prove invariants with Lean 4.",
    demo: "Deployment demo",
    examples: "Examples",
    feature: "Feature flag",
    deploy: "Deployment",
    file: "Rule file",
    upload: "Upload rule JSON",
    download: "Download JSON",
    verify: "Verify rule",
    verifying: "Verifying…",
    outcome: ["Verified", "Review needed", "Verification failed"],
    definition: "Rule definition",
    requirement: "Requirement",
    review: "Review the expected values after changing the requirement.",
    inputs: "Ordered input names",
    inputHelp: "Separate input names with commas. Apply changes to update the cases.",
    apply: "Apply inputs",
    confirm: "Changing input names or their order clears all expected values. Apply the change?",
    baseline: "Baseline expression (optional)",
    candidate: "Candidate expression",
    expressions: "Use input names, true, false, !, &&, ||, and parentheses.",
    invariants: "Invariants",
    invariantHelp: "Use result to refer to the rule’s output in an invariant.",
    invariantId: "Invariant ID",
    assertion: "Assertion",
    addInvariant: "Add invariant",
    removeInvariant: "Remove invariant",
    expectations: "Expected values",
    case: "Case",
    expected: "Expected value",
    unknown: "Unspecified",
    true: "True",
    false: "False",
    waiting: "Run verification to view the results.",
    requestError: "Could not complete verification. Try again.",
    fileError: "Could not read this rule file.",
  },
  ja: {
    title: "ルールを検証",
    intro: "真偽値を返すルールを期待値と比較し、Lean 4 で不変条件を証明します。",
    demo: "デプロイのデモ",
    examples: "例を読み込む",
    feature: "機能フラグ",
    deploy: "デプロイ",
    file: "ルールファイル",
    upload: "ルール JSON を読み込む",
    download: "JSON をダウンロード",
    verify: "ルールを検証する",
    verifying: "検証中…",
    outcome: ["検証済み", "要確認", "検証失敗"],
    definition: "ルールの定義",
    requirement: "要件",
    review: "要件を変更したため、期待値を確認してください。",
    inputs: "入力名（順序あり）",
    inputHelp: "入力名をコンマで区切ります。入力を適用するとケースが更新されます。",
    apply: "入力を適用",
    confirm: "入力名や順序を変更すると、すべての期待値がクリアされます。変更を適用しますか？",
    baseline: "比較元の式（任意）",
    candidate: "候補の式",
    expressions: "入力名、true、false、!、&&、||、括弧を使用できます。",
    invariants: "不変条件",
    invariantHelp: "不変条件では、result でルールの出力を参照できます。",
    invariantId: "不変条件 ID",
    assertion: "論理式",
    addInvariant: "不変条件を追加",
    removeInvariant: "不変条件を削除",
    expectations: "期待値",
    case: "ケース",
    expected: "期待値",
    unknown: "未確定",
    true: "真",
    false: "偽",
    waiting: "検証を実行すると結果が表示されます。",
    requestError: "検証を完了できませんでした。もう一度実行してください。",
    fileError: "ルールファイルを読み込めませんでした。",
  },
} as const;

const japaneseReasons: Record<string, string> = {
  "exceeds 64 KiB": "64 KiB 以下のファイルを指定してください。",
  "invalid UTF-8": "UTF-8 で保存したファイルを指定してください。",
  "invalid JSON": "有効な JSON を指定してください。",
  "only version 1 is supported": "対応するバージョンは 1 です。",
  "unknown field": "未対応のフィールドです。",
  "expected an object": "オブジェクトを指定してください。",
  "expected an array of 1–8 items": "1〜8 件の要素を持つ配列を指定してください。",
  "expected 1–32 lowercase letters, digits or underscores starting with a letter": "小文字の英字で始まる 1〜32 文字の英小文字・数字・アンダースコアを指定してください。",
  "reserved identifier": "予約語は使用できません。",
  "duplicate identifier": "同じ名前を複数回使用できません。",
  "expected nonblank text of at most 8000 UTF-16 code units": "空白だけの入力を避け、UTF-16 コード単位で 8,000 文字以内にしてください。",
  "expected a nonblank expression of at most 1024 UTF-8 bytes": "空白だけの入力を避け、UTF-8 で 1,024 バイト以内の式を指定してください。",
  "invalid boolean expression": "入力名と演算子を確認し、有効な論理式を指定してください。",
  "expected true, false or null": "true、false、null のいずれかを指定してください。",
};

export function localizeRuleError(message: string, locale: Locale) {
  if (locale === "en") return message;
  const separator = message.indexOf(": ");
  if (separator < 0) return message;
  const path = message.slice(0, separator);
  const reason = message.slice(separator + 2);
  const duplicate = /^duplicate key (.+)$/.exec(reason);
  const width = /^expected s_ followed by (\d+) bits$/.exec(reason);
  const translation = duplicate ? `キー ${duplicate[1]} が重複しています。`
    : width ? `s_ の後に ${width[1]} 桁のビットを指定してください。`
    : japaneseReasons[reason] ?? reason;
  return `${path} — ${translation}`;
}
