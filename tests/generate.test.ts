import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";
import { parseExpression } from "../lib/core/expression";
import { generate } from "../lib/core/generate";

function run(input: string, valid = true) {
  expect(input).not.toMatch(/\b(sorry|admit|axiom|ci|approved|hotfix|active|invited|result)\b/);
  const { status, stdout, stderr } = spawnSync("lean", ["--stdin"], {
    input, encoding: "utf8", timeout: 15000,
  });
  expect(stderr).toBe("");
  expect(status, stdout).toBe(valid ? 0 : 1);
  return stdout.trim();
}

test.each([
  { inputs: ["active", "invited"], source: "active && invited", expected: "0001" },
  { inputs: ["ci", "approved", "hotfix"], source: "ci && (approved || hotfix)", expected: "00000111" },
  { inputs: Array.from("abcdefgh"), source: "a && !h || false", expected: "0".repeat(128) + "10".repeat(64) },
])("Lean evaluates and independently checks $source", ({ inputs, source, expected }) => {
  const expression = parseExpression(source, inputs);
  const evaluation = generate(inputs.length, expression);
  const check = (assertion: string) => generate(inputs.length, expression, parseExpression(assertion, inputs, true));
  const positive = check("!result || " + inputs[0]);
  const negative = check("!result");
  for (const proof of [positive, negative]) {
    expect(proof.split("\n")[0]).toEqual(evaluation.split("\n")[0]);
  }
  expect(JSON.parse(run(evaluation))).toEqual(Array.from(expected, bit => bit === "1"));
  expect(run(positive)).toBe("");
  expect(run(negative, false)).toMatch(/error: Tactic `decide` proved that the proposition[\s\S]*is false$/);
}, 50000);

test("rejects a mismatched input count or a result in the rule definition", () => {
  expect(() => generate(1, parseExpression("b", ["a", "b"]))).toThrow("Invalid input index");
  expect(() => generate(1, parseExpression("result", ["a"], true))).toThrow("Unexpected result");
});

test("uses internal numbers even for Lean keywords", () => {
  const source = generate(1, parseExpression("theorem || true", ["theorem"]));
  expect(source).toContain("(_x0 || true)");
  expect(source).not.toContain("theorem");
});
