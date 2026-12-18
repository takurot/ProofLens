import { describe, expect, it } from "vitest";
import { createExample, encodeRule, readRuleFile, updateInputNames } from "../app/components/rule-editor";

describe("rule editor", () => {
  it("preserves expectations when order and names are unchanged", () => {
    const rule = createExample("feature", "en");
    expect(updateInputNames(rule, " active, invited ")).toBe(rule);
  });

  it.each(["invited, active", "enabled, invited"])("clears expectations for %s", (names) => {
    const rule = createExample("feature", "en");
    const changed = updateInputNames(rule, names);
    expect(changed.inputs).toEqual(names.split(", "));
    expect(changed.expected).toEqual({});
    expect(rule.expected.s_11).toBe(true);
  });

  it("rejects invalid inputs before replacing them", () => {
    const rule = createExample("feature", "en");
    expect(() => updateInputNames(rule, "active, active")).toThrow("duplicate identifier");
    expect(() => updateInputNames(rule, "active,")).toThrow("starting with a letter");
  });

  it("round-trips each example and omits an absent baseline", async () => {
    for (const name of ["feature", "deploy"] as const) {
      for (const locale of ["en", "ja"] as const) {
        const { baseline: _baseline, ...rule } = createExample(name, locale);
        const bytes = encodeRule(rule);
        const loaded = await readRuleFile(new Blob([bytes]));
        expect(loaded.rule).toEqual(rule);
        expect(loaded.bytes).toEqual(bytes);
      }
    }
  });

  it("preserves byte order marks and whitespace on upload", async () => {
    const rule = createExample("feature", "ja");
    const original = "\uFEFF\n" + JSON.stringify(rule) + " \n";
    const loaded = await readRuleFile(new Blob([original]));
    expect(loaded.rule).toEqual(rule);
    expect(loaded.bytes).toEqual(new TextEncoder().encode(original));
  });

  it("rejects malformed, oversized and structurally invalid files", async () => {
    await expect(readRuleFile(new Blob([new Uint8Array([0xff])]))).rejects.toThrow("invalid UTF-8");
    await expect(readRuleFile(new Blob([" ".repeat(65537)]))).rejects.toThrow("exceeds 64 KiB");
    await expect(readRuleFile(new Blob(["{}"]))).rejects.toThrow("schemaVersion");
  });
});
