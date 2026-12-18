import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

for (const example of [
  { file: "feature", counterexample: "s_01", property: "active_required", count: 4 },
  { file: "deploy", counterexample: "s_001", property: "ci_required", count: 8 },
]) {
  test(`matches the CLI and browses real Lean results for ${example.file}`, async ({ page }) => {
    const input = `examples/${example.file}.json`;
    const cli = JSON.parse(execFileSync("./bin/prooflens", ["check", input, "--json"], { encoding: "utf8" }));
    const paths = new Set<string>();
    page.on("request", req => { if (req.url().includes("/api/")) paths.add(new URL(req.url()).pathname); });
    await page.goto("/");
    await page.getByRole("link", { name: "Rule workspace" }).click();
    await page.getByLabel("Upload rule JSON").setInputFiles(input);
    await expect(page.getByLabel("Requirement", { exact: true })).toHaveValue(JSON.parse(readFileSync(input, "utf8")).requirement);
    const response = page.waitForResponse(res => res.url().endsWith("/api/check") && res.request().method() === "POST");
    await page.getByRole("button", { name: "Verify rule", exact: true }).click();
    expect((await (await response).json()).report).toEqual(cli);
    expect([...paths]).toEqual(["/api/check"]);
    await expect(page.getByRole("heading", { name: "Verification results" })).toBeVisible();
    const summary = page.getByText(`100% · ${example.count}/${example.count}`);
    await expect(summary).toBeVisible();
    await page.getByRole("button", { name: "Changed cases", exact: true }).click();
    await expect(summary).toBeVisible();
    await expect(page.getByRole("rowheader").getByRole("button", { name: example.counterexample })).toBeVisible();
    const proof = page.locator("summary").filter({ hasText: example.property }).filter({ hasText: "Counterexample" });
    await proof.focus();
    await page.keyboard.press("Enter");
    const counterexample = proof.locator("..").getByRole("button", { name: example.counterexample });
    await counterexample.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: `Case details · ${example.counterexample}` })).toBeVisible();
    await expect(page.locator("#rule-case-detail")).toBeFocused();
    await page.getByText("Generated Lean", { exact: true }).click();
    await page.getByText(`Candidate · ${example.property}`, { exact: true }).click();
    await expect(page.locator("pre").filter({ hasText: "theorem property" }).filter({ visible: true })).toHaveCount(1);
  });
}

test("edits and downloads a rule, discards stale work, and preserves content through locale switches", async ({ page }) => {
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window);
    window.fetch = (input, init) => fetchOriginal(input,
      input === "/api/check" && init?.method === "POST" ? { ...init, signal: undefined } : init);
  });
  await page.goto("/rules");
  await page.getByRole("button", { name: "Feature flag", exact: true }).click();
  const fileField = page.getByLabel("Upload rule JSON");
  const candidate = page.getByLabel("Candidate expression");
  const requirement = page.getByLabel("Requirement", { exact: true });
  await expect(candidate).toHaveValue("active && invited");

  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/check", async route => {
    if (route.request().method() !== "POST") return route.continue();
    await delayed;
    await route.fulfill({ json: { report: { reportVersion: 1, exitCode: 2, error: "invalid-input", reason: "stale response" }, sources: [] } });
  });
  const submitted = page.waitForRequest(req => req.url().endsWith("/api/check") && req.method() === "POST");
  await page.getByRole("button", { name: "Verify rule", exact: true }).click();
  await submitted;
  await requirement.fill("Keep this wording.");
  await expect(page.getByText("Review the expected values after changing the requirement.")).toBeVisible();
  const stale = page.waitForResponse(res => res.url().endsWith("/api/check") && res.request().method() === "POST");
  release();
  await (await stale).finished();
  await expect(page.getByText("Run verification to view the results.")).toBeVisible();
  await expect(page.getByText("stale response")).toHaveCount(0);

  await page.getByLabel("Ordered input names").fill("invited, active");
  const apply = page.getByRole("button", { name: "Apply inputs" });
  page.once("dialog", dialog => dialog.dismiss());
  await apply.click();
  expect(await page.getByRole("combobox").last().inputValue()).toBe("true");
  await page.getByLabel("Ordered input names").fill("invited, active");
  page.once("dialog", dialog => dialog.accept());
  await apply.click();
  expect(await page.getByRole("combobox").last().inputValue()).not.toBe("true");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON" }).click();
  const path = (await (await download).path())!;
  const saved = JSON.parse(readFileSync(path, "utf8"));
  expect(saved).toMatchObject({ inputs: ["invited", "active"], expected: {}, requirement: "Keep this wording." });
  await candidate.fill("false");
  page.once("dialog", prompt => prompt.accept());
  await fileField.setInputFiles({ name: "saved.json", mimeType: "application/json", buffer: readFileSync(path) });
  await expect(candidate).toHaveValue("active && invited");
  await page.getByRole("button", { name: "日本語" }).click();
  await expect(page.getByLabel("要件", { exact: true })).toHaveValue("Keep this wording.");
  await expect(page.getByLabel("候補の式")).toHaveValue("active && invited");
});

test("renders all 256 cases and keeps counts when the table is filtered", async ({ page }) => {
  await page.goto("/rules");
  const rule = {
    schemaVersion: 1,
    requirement: "Return a.",
    inputs: ["a", "b", "c", "d", "e", "f", "g", "h"],
    candidate: "a",
    expected: { s_00000000: false },
    invariants: [{ id: "outputs_a", assert: "!result || a" }],
  };
  await page.getByLabel("Upload rule JSON").setInputFiles({
    name: "eight-inputs.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(rule)),
  });
  await expect(page.getByLabel("Ordered input names")).toHaveValue(rule.inputs.join(", "));
  await page.getByRole("button", { name: "Verify rule", exact: true }).click();
  const table = page.getByRole("region", { name: "Verification results", exact: true });
  await expect(table.getByRole("row")).toHaveCount(257);
  await expect(table.getByRole("button", { name: "s_11111111" })).toBeVisible();
  const first = table.getByRole("button", { name: "s_00000000" });
  await first.press("Enter");
  await expect(page.locator("#rule-case-detail")).toBeFocused();
  await page.getByRole("button", { name: "Back to case" }).press("Enter");
  await expect(first).toBeFocused();
  const summary = page.getByText("100% · 1/256 · Partial comparison", { exact: true });
  await expect(summary).toBeVisible();
  await page.getByRole("button", { name: "Counterexamples", exact: true }).click();
  await expect(table.getByRole("row")).toHaveCount(1);
  await expect(summary).toBeVisible();
});

test("preserves line breaks in expressions and explains syntax errors before saving", async ({ page }) => {
  await page.goto("/rules");
  const rule = JSON.parse(readFileSync("examples/feature.json", "utf8"));
  const serialize = (candidate: string) => JSON.stringify({ ...rule, candidate });
  const upload = (candidate: string) => page.getByLabel("Upload rule JSON").setInputFiles({
    name: "multiline.json", mimeType: "application/json",
    buffer: Buffer.from(serialize(candidate)),
  });
  const candidate = page.getByLabel("Candidate expression");
  await upload("act\nive && invited");
  await expect(candidate).toHaveValue("act\nive && invited");
  await page.getByRole("button", { name: "Download JSON" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("candidate: Expected a declared input or boolean");

  const multiline = "active\n&& invited";
  await upload(multiline);
  await expect(candidate).toHaveValue(multiline);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON" }).click();
  expect(readFileSync((await (await download).path())!, "utf8")).toBe(serialize(multiline));
  const check = page.waitForRequest(req => req.url().endsWith("/api/check") && req.method() === "POST");
  await page.getByRole("button", { name: "Verify rule", exact: true }).click();
  expect((await check).postData()).toBe(serialize(multiline));
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
});

test("requires confirmation to replace a rule with unsaved edits", async ({ page }) => {
  await page.goto("/rules");
  const candidate = page.getByLabel("Candidate expression");
  await candidate.fill("false");
  const example = page.getByRole("button", { name: "Feature flag" });
  const dialog = page.waitForEvent("dialog");
  const click = example.click();
  await (await dialog).dismiss();
  await click;
  await expect(candidate).toHaveValue("false");

  await page.getByLabel("Upload rule JSON").setInputFiles({
    name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("{"),
  });
  await expect(page.getByRole("main").getByRole("alert")).toContainText("invalid JSON");
  await expect(candidate).toHaveValue("false");

  const uploadPrompt = page.waitForEvent("dialog");
  const upload = page.getByLabel("Upload rule JSON").setInputFiles("examples/deploy.json");
  await (await uploadPrompt).dismiss();
  await upload;
  await expect(candidate).toHaveValue("false");

  page.once("dialog", prompt => prompt.accept());
  await example.click();
  await expect(candidate).toHaveValue("active && invited");
});

test("clears hidden case details and can return focus to the selected row", async ({ page }) => {
  await page.goto("/rules");
  await page.getByRole("button", { name: "Verify rule", exact: true }).click();
  const first = page.getByRole("rowheader").getByRole("button", { name: "s_00", exact: true });
  await first.press("Enter");
  await expect(page.getByRole("heading", { name: "Case details · s_00" })).toBeVisible();
  await page.getByRole("button", { name: "Back to case" }).press("Enter");
  await expect(first).toBeFocused();
  await page.getByRole("button", { name: "Mismatches" }).click();
  await expect(page.getByRole("heading", { name: "Case details · s_00" })).toHaveCount(0);
  await expect(page.getByRole("rowheader").getByRole("button", { name: "s_01", exact: true })).toBeVisible();
});

test("distinguishes missing Lean from a timeout and translates the setup instructions", async ({ page }) => {
  const report = JSON.parse(execFileSync("./bin/prooflens", ["check", "examples/feature.json", "--json"], { encoding: "utf8" }));
  let code = "lean-missing";
  await page.route("**/api/check", async route => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({ json: {
      report: {
        ...report, exitCode: 2, error: "lean-execution",
        diagnostics: [{ variant: "candidate", code }],
      },
      sources: [],
    } });
  });
  await page.goto("/rules");
  await page.getByRole("button", { name: "Verify rule", exact: true }).click();
  const setup = `elan toolchain install leanprover/lean4:v${report.leanVersion}`;
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Lean is missing");
  await expect(page.getByText(setup, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "日本語" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Lean が見つかりません");
  await expect(page.getByText(setup, { exact: true })).toBeVisible();

  code = "lean-timeout";
  await page.getByRole("button", { name: "ルールを検証する", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("時間内に完了しませんでした");
  await expect(page.getByText(setup, { exact: true })).toHaveCount(0);
});
