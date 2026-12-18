import { expect, test, type Page } from "@playwright/test";

const ids = ["s_000", "s_001", "s_010", "s_011", "s_100", "s_101", "s_110", "s_111"];
const counterexamples = ["s_001", "s_011"];
const fixedAllowed = new Set(["s_101", "s_110", "s_111"]);
const revisedRequirement = "緊急修正なら常に許可。通常は CI 成功かつ承認ありの場合のみ許可";

type Decision = "ALLOW" | "DENY" | "UNSPECIFIED";
type DecisionRow = { id: string; decision: Decision } | { id: string; error: string };

function fixedDecisions(overrides: Readonly<Record<string, Decision | "refusal">> = {}): DecisionRow[] {
  return ids.map((id) => {
    const decision = overrides[id] ?? (fixedAllowed.has(id) ? "ALLOW" : "DENY");
    return decision === "refusal" ? { id, error: "refusal" } : { id, decision };
  });
}

async function mockInterpret(page: Page, rows = fixedDecisions()) {
  const requirements: string[] = [];
  await page.route("**/api/interpret", async (route) => {
    requirements.push(route.request().postDataJSON().requirement);
    await route.fulfill({ json: { source: "OpenAI Decisions API", rows } });
  });
  return requirements;
}

function row(page: Page, id: string) {
  return page.getByRole("table").getByRole("row").filter({ hasText: id });
}

async function openJapaneseDemo(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "日本語", exact: true }).click();
}

async function verify(page: Page) {
  await page.getByRole("button", { name: "検証する", exact: true }).click();
}

async function applyFix(page: Page) {
  await page.getByRole("button", { name: "修正版を適用", exact: true }).click();
}

async function expectRate(page: Page, rate: string) {
  await expect(page.getByText(rate, { exact: true }).first()).toBeVisible();
}

test("AT01–03: finds both real Lean counterexamples, applies the fix, and rolls back without reinterpreting", async ({ page }) => {
  const requirements = await mockInterpret(page);
  await openJapaneseDemo(page);
  await verify(page);
  await expectRate(page, "75%");
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(9);
  for (const id of ids) await expect(row(page, id)).toBeVisible();

  await page.getByRole("button", { name: /^不一致\s*2件$/ }).click();
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(3);
  await expectRate(page, "75%");
  for (const id of counterexamples) {
    await expect(row(page, id).getByText("ALLOW", { exact: true })).toBeVisible();
    await expect(row(page, id).getByText("DENY", { exact: true })).toBeVisible();
  }
  await page.getByText("CI 成功は必須", { exact: true }).click();
  const proof = page.getByRole("region", { name: "証明詳細" });
  for (const id of counterexamples) await expect(proof.getByRole("button", { name: id })).toBeVisible();
  await proof.getByRole("button", { name: "s_001" }).click();
  await expect(page.getByText(/^canDeploy false false true\s*→\s*true$/)).toBeVisible();

  await page.getByRole("button", { name: /^不一致\s*2件$/ }).click();
  await applyFix(page);
  await expectRate(page, "100%");
  await expect(page.getByText("証明済み", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^すべて\s*8件$/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(9);
  for (const id of counterexamples) {
    await expect(row(page, id).getByText("DENY", { exact: true })).toHaveCount(2);
    await expect(row(page, id)).toContainText("変更");
  }
  await expect(row(page, "s_000")).not.toContainText("変更");
  expect(requirements).toHaveLength(1);

  await page.getByRole("button", { name: "修正前に戻す", exact: true }).click();
  await expectRate(page, "75%");
  await expect(page.getByText("証明済み", { exact: true })).toHaveCount(0);
  await expect(page.getByText("反例あり", { exact: true }).first()).toBeVisible();
  expect(requirements).toHaveLength(1);
});

test("AT04: partial comparisons can be 100% and still require review", async ({ page }) => {
  await mockInterpret(page, fixedDecisions({ s_001: "UNSPECIFIED", s_011: "UNSPECIFIED" }));
  await openJapaneseDemo(page);
  await verify(page);
  await expectRate(page, "100%");
  await applyFix(page);
  await expect(page.getByText("証明済み", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("一部のみ比較", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: /^要確認\s*2件$/ }).click();
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(3);
  for (const id of counterexamples) await expect(row(page, id)).toContainText("未指定");
});

test("AT05: all unspecified hides the percentage even when Lean produces a proof", async ({ page }) => {
  await mockInterpret(page, ids.map((id) => ({ id, decision: "UNSPECIFIED" })));
  await openJapaneseDemo(page);
  await verify(page);
  await expect(page.getByRole("button", { name: /^要確認\s*8件$/ })).toBeVisible();
  await applyFix(page);
  await expect(page.getByText("証明済み", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/要件の明確化が必要/)).toBeVisible();
  await expect(page.getByText(/^\d+(\.\d+)?%$/)).toHaveCount(0);
  for (const id of ids) await expect(row(page, id)).toContainText("未指定");
});

test("AT06: one AI refusal is shown as an acquisition failure and valid siblings are compared", async ({ page }) => {
  await mockInterpret(page, fixedDecisions({ s_001: "refusal" }));
  await openJapaneseDemo(page);
  await verify(page);
  await expect(row(page, "s_001")).toContainText("取得失敗");
  await applyFix(page);
  await expectRate(page, "100%");
  await expect(page.getByText("一部のみ比較", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: /^要確認\s*1件$/ }).click();
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(2);
  await expect(row(page, "s_001")).toContainText("取得失敗");
  await expect(row(page, "s_001")).not.toContainText("未指定");
});

test("AT07: a revised requirement can match all cases while both fixed-theorem counterexamples remain", async ({ page }) => {
  const requirements = await mockInterpret(page, fixedDecisions({ s_001: "ALLOW", s_011: "ALLOW" }));
  await openJapaneseDemo(page);
  await page.getByRole("textbox", { name: "要件", exact: true }).fill(revisedRequirement);
  await verify(page);
  await expectRate(page, "100%");
  await expect(page.getByText("反例あり", { exact: true }).first()).toBeVisible();
  expect(requirements).toEqual([revisedRequirement]);
});

test("AT08: edits invalidate results and later answers for the old requirement", async ({ page }) => {
  const responseGate = Promise.withResolvers<void>();
  const interpretationStarted = Promise.withResolvers<void>();
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window);
    window.fetch = (input, init) => fetchOriginal(input,
      input === "/api/interpret" ? { ...init, signal: undefined } : init);
  });
  await page.route("**/api/interpret", async (route) => {
    if (route.request().postDataJSON().requirement === revisedRequirement) {
      await route.fulfill({ json: {
        source: "OpenAI Decisions API",
        rows: fixedDecisions({ s_001: "ALLOW", s_011: "ALLOW" }),
      } });
      return;
    }
    interpretationStarted.resolve();
    await responseGate.promise;
    await route.fulfill({ json: { source: "OpenAI Decisions API", rows: fixedDecisions() } });
  });
  await openJapaneseDemo(page);
  await verify(page);
  await interpretationStarted.promise;
  await page.getByRole("textbox", { name: "要件", exact: true }).fill(revisedRequirement);
  await expect(page.getByText("要再検証", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("75%", { exact: true })).toHaveCount(0);
  await verify(page);
  await expectRate(page, "100%");

  const staleResponse = page.waitForResponse((response) => response.url().endsWith("/api/interpret"));
  responseGate.resolve();
  await (await staleResponse).finished();
  await expect(row(page, "s_001").getByText("ALLOW", { exact: true })).toHaveCount(2);
  await expectRate(page, "100%");
});

test("AT09: a Lean startup failure preserves AI answers, shows retry, and produces no proof", async ({ page }) => {
  const requirements = await mockInterpret(page);
  const error = "Lean が見つかりません";
  await page.route("**/api/verify", (route) => route.fulfill({
    json: {
      source: "Lean 4 CLI",
      variant: "before",
      rows: ids.map((id) => ({ id, error })),
      theorem: { status: "error", counterexampleIds: [], error },
      error,
    },
  }), { times: 1 });
  await openJapaneseDemo(page);
  await verify(page);
  await expect(page.getByText("実行エラー", { exact: true }).first()).toBeVisible();
  const retry = page.getByRole("button", { name: /Lean.*再試行|再試行.*Lean/ });
  await expect(retry).toBeVisible();
  await expect(row(page, "s_101").getByText("ALLOW", { exact: true })).toHaveCount(1);
  await expect(row(page, "s_101")).toContainText("取得失敗");
  await expect(page.getByText("証明済み", { exact: true })).toHaveCount(0);
  await expect(page.getByText("反例あり", { exact: true })).toHaveCount(0);
  await retry.click();
  await expectRate(page, "75%");
  expect(requirements).toHaveLength(1);
});

test("blank requirements cannot run and resetting a sample restores the original editable state", async ({ page }) => {
  await openJapaneseDemo(page);
  const requirement = page.getByRole("textbox", { name: "要件", exact: true });
  const original = await requirement.inputValue();
  await requirement.fill("  \n  ");
  await expect(page.getByRole("button", { name: "検証する", exact: true })).toBeDisabled();

  await page.getByRole("button", { name: "サンプルを表示", exact: true }).click();
  await expect(page.getByText("サンプル・実行なし").first()).toBeVisible();
  await expect(requirement).toHaveValue(original);
  await expect(requirement).not.toBeEditable();
  await expectRate(page, "75%");
  await applyFix(page);
  await expectRate(page, "100%");
  await expect(page.getByText("証明済み", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "初期値に戻す", exact: true }).click();
  await expect(requirement).toBeEditable();
  await expect(requirement).toHaveValue(original);
  await expect(page.getByRole("button", { name: "修正版を適用", exact: true })).toBeVisible();
  await expect(page.getByText("100%", { exact: true })).toHaveCount(0);
});

test("English is the default and the deployment demo works through the fixed Lean proof", async ({ page }) => {
  const requirements = await mockInterpret(page);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const policy = page.getByRole("textbox", { name: /^Requirements?$/ });
  await expect(policy).toHaveValue(/production deployment/i);
  const initialPolicy = await policy.inputValue();

  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expectRate(page, "75%");
  await page.getByRole("button", { name: /^Mismatches\s*2$/ }).click();
  await expect(row(page, "s_001")).toBeVisible();
  await expect(row(page, "s_011")).toBeVisible();

  await page.getByRole("button", { name: "Apply fix", exact: true }).click();
  await expectRate(page, "100%");
  await expect(page.getByText("Proved", { exact: true })).toBeVisible();
  expect(requirements).toEqual([initialPolicy]);

  const customPolicy = "Require CI to pass for every deployment.";
  await policy.fill(customPolicy);
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByRole("textbox", { name: "要件", exact: true })).toHaveValue(customPolicy);
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(policy).toHaveValue(customPolicy);
});

test("switching the default policy language keeps an in-flight Lean proof", async ({ page }) => {
  await mockInterpret(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expectRate(page, "75%");

  const releaseLean = Promise.withResolvers<void>();
  await page.route("**/api/verify", async (route) => {
    await releaseLean.promise;
    await route.continue();
  }, { times: 1 });
  await page.getByRole("button", { name: "Apply fix", exact: true }).click();
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  releaseLean.resolve();

  await expect(page.getByText("証明済み", { exact: true })).toBeVisible();
  await expect(page.getByText("要再検証", { exact: true })).toBeVisible();
  await expect(page.locator(".rate")).toHaveText("—");
});

test("switching languages during the initial check keeps Lean and discards the old AI answers", async ({ page }) => {
  const releaseAI = Promise.withResolvers<void>();
  const aiStarted = Promise.withResolvers<void>();
  const releaseLean = Promise.withResolvers<void>();
  const leanStarted = Promise.withResolvers<void>();
  let leanRequests = 0;
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = (input, init) => original(input, input === "/api/interpret" ? { ...init, signal: undefined } : init);
  });
  await page.route("**/api/interpret", async (route) => {
    aiStarted.resolve();
    await releaseAI.promise;
    await route.fulfill({ json: { source: "OpenAI Decisions API", rows: fixedDecisions() } });
  });
  await page.route("**/api/verify", async (route) => {
    leanRequests++;
    leanStarted.resolve();
    await releaseLean.promise;
    await route.continue();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await Promise.all([aiStarted.promise, leanStarted.promise]);
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  const stale = page.waitForResponse(res => res.url().endsWith("/api/interpret"));
  releaseAI.resolve();
  await (await stale).finished();
  releaseLean.resolve();

  await expect(page.getByText("反例あり", { exact: true })).toBeVisible();
  await expect(page.getByText("要再検証", { exact: true })).toBeVisible();
  await expect(page.locator(".rate")).toHaveText("—");
  expect(leanRequests).toBe(1);
});
