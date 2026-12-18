import deployment from "../../examples/deploy.json";
import feature from "../../examples/feature.json";
import { MAX_RULE_BYTES, parseInputNames, parseRule, type Rule } from "../../lib/core/input";
import type { Locale } from "./demo-copy";

export type Example = "feature" | "deploy";

const englishRequirements = {
  feature: "Enable the feature only for active accounts that have been invited.",
  deploy: "Require passing CI for every production deployment. With passing CI, allow regular releases only with administrator approval, and allow emergency hotfixes regardless of approval. Deny every deployment if CI fails.",
};

export function createExample(name: Example, locale: Locale): Rule {
  const example = name === "deploy" ? deployment : feature;
  return {
    ...example,
    schemaVersion: 1,
    requirement: locale === "ja" ? example.requirement : englishRequirements[name],
  };
}

export function updateInputNames(rule: Rule, text: string): Rule {
  const inputs = parseInputNames(text.split(",").map((name) => name.trim()));
  if (inputs.length === rule.inputs.length && inputs.every((name, index) => name === rule.inputs[index])) {
    return rule;
  }
  return { ...rule, inputs, expected: {} };
}

export function encodeRule(rule: Rule) {
  return new TextEncoder().encode(JSON.stringify(rule, null, 2) + "\n");
}

export async function readRuleFile(file: Blob) {
  if (file.size > MAX_RULE_BYTES) throw new Error("file: exceeds 64 KiB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { rule: parseRule(bytes), bytes };
}
