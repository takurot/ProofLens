import { describe, expect, it } from "vitest";
import { localizeError } from "../app/components/localize-error";

describe("demo error messages", () => {
  it.each([
    ["回答が重複しています。", "The API returned duplicate answers."],
    ["Lean 4 CLI が見つかりません。", "The Lean 4 CLI could not be found."],
    ["Lean 4 の実行結果を取得できませんでした。", "Could not get results from Lean 4."],
    ["Decisions API の取得に失敗しました（HTTP 429）。", "The Decisions API request failed (HTTP 429)."],
    ["要件を 8000 文字以内で入力してください。", "Enter a requirement of 8000 characters or fewer."],
  ])("translates %s into English", (message, expected) => {
    expect(localizeError(message, "en")).toBe(expected);
  });

  it("preserves Japanese text in Japanese mode", () => {
    const original = "Decisions API の取得に失敗しました（HTTP 429）。";
    expect(localizeError(original, "ja")).toBe(original);
  });

  it("passes through messages without a translation", () => {
    expect(localizeError("Unexpected response.", "en")).toBe("Unexpected response.");
  });
});
