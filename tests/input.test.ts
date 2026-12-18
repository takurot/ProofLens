import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { evaluate, parseExpression, scenarios } from "../lib/core/expression";
import { parseRule, parseRuleStream } from "../lib/core/input";
import { regressions, variants } from "./fixtures/rules";

const encode = (source: string) => new TextEncoder().encode(source);
const bytes = (data: unknown) => encode(JSON.stringify(data));
const read = (name: string) => parseRule(readFileSync(`examples/${name}.json`));

test.each(regressions)("pins the changed rows and violations in $name", fixture => {
  const rule = read(fixture.name);
  expect(rule.inputs).toEqual(fixture.inputs);
  expect(rule.baseline).toBe(fixture.baseline);
  expect(rule.candidate).toBe(fixture.candidate);
  expect(rule.invariants).toEqual([fixture.invariant]);
  const before = parseExpression(fixture.baseline, rule.inputs);
  const after = parseExpression(rule.candidate, rule.inputs);
  const property = parseExpression(rule.invariants[0].assert, rule.inputs, true);
  const rows = scenarios(rule.inputs.length).map(({ id, values }) => ({
    id, values, expected: rule.expected[id],
    before: evaluate(before, values), after: evaluate(after, values),
  }));
  expect(rows).toMatchObject(fixture.rows);
  const changed = rows.filter(row => row.before !== row.after);
  expect(changed.map(row => row.id)).toEqual(fixture.changed);
  expect(rule.expected).toEqual(Object.fromEntries(fixture.rows.map(row => [row.id, row.expected])));
  for (const side of ["before", "after"] as const) {
    const violations = rows.filter(row => !evaluate(property, row.values, row[side]));
    expect(violations.map(row => row.id)).toEqual(fixture.counterexamples[side]);
  }
});

test.each(Object.entries(variants))("valid deploy variant %s", (_, changes) => {
  const rule = { ...read("deploy"), ...changes };
  expect(parseRule(bytes(rule))).toEqual(rule);
});

const valid = {
  schemaVersion: 1, inputs: ["a"], requirement: "x", candidate: "a",
  expected: { s_1: null }, invariants: [{ id: "ok", assert: "true" }],
};

test("accepts one to eight identifiers and counts UTF-16 units", () => {
  expect(parseRule(bytes(valid))).toEqual(valid);
  const inputs = Array.from({ length: 8 }, (_, i) => "a".repeat(31) + i);
  const rule = { ...valid, requirement: "🐈".repeat(4000), inputs,
    expected: { s_11111111: false }, invariants: inputs.map(id => ({ id, assert: "true" })) };
  expect(parseRule(bytes(rule))).toEqual(rule);
});

test.each([
  ["schemaVersion", 2], ["unknown", true], ["requirement", " \n"], ["requirement", "🐈".repeat(4001)],
  ["inputs", []], ["inputs", Array(9).fill("a")], ["inputs", ["a", "a"]],
  ["inputs", ["true"]], ["inputs", ["result"]], ["inputs", ["false"]],
  ["inputs", ["A"]], ["inputs", ["a".repeat(33)]], ["inputs", [0]],
  ["candidate", null], ["candidate", "  "], ["baseline", "あ".repeat(342)],
  ["expected", undefined], ["expected", []], ["expected", null],
  ["expected", { s_00: false }], ["expected", { s_2: true }], ["expected", { s_1: 0 }],
  ["invariants", []], ["invariants", Array(9).fill(valid.invariants[0])],
  ["invariants", [...valid.invariants, { id: "ok", assert: "false" }]],
  ["invariants", [{ id: "a", assert: "true", more: 1 }]],
  ["invariants", [{ id: "result", assert: "true" }]], ["invariants", [{}]],
] as const)("rejects invalid %s (%#)", (field, value) => {
  expect(() => parseRule(bytes({ ...valid, [field]: value }))).toThrow(field);
});

test("rejects malformed JSON and decoded duplicate keys including nested keys", () => {
  expect(() => parseRule(encode("{"))).toThrow(/JSON/);
  expect(() => read("invalid")).toThrow(/expected/);
  expect(() => parseRule(encode('{"inputs": [], "inp\\u0075ts": []}'))).toThrow(/duplicate.*inputs/);
  expect(() => parseRule(encode('{"expected":{"s_0":true,"s_0":null}}'))).toThrow(/duplicate.*s_0/);
  const tricky = { ...valid, requirement: '"id": {} \\ "id":' };
  expect(parseRule(bytes(tricky))).toEqual(tricky);
});

async function* stream(...parts: Uint8Array[]) {
  yield* parts;
}

test("streams split codepoints and permits exactly 64 KiB", async () => {
  const rule = { ...valid, requirement: "試験" };
  const data = bytes(rule);
  const cut = data.indexOf(0xe8) + 1;
  const spaces = encode(" ".repeat(65536 - data.length));
  expect(await parseRuleStream(stream(data.slice(0, cut), data.slice(cut), spaces))).toEqual(rule);
});

test("stops reading on overflow or bad UTF-8", async () => {
  async function* limited(part: Uint8Array) {
    yield encode(" ");
    yield part;
    throw new Error("read past limit");
  }
  expect(() => parseRule(new Uint8Array(65537))).toThrow(/64 KiB/);
  await expect(parseRuleStream(limited(new Uint8Array(65536)))).rejects.toThrow(/64 KiB/);
  await expect(parseRuleStream(limited(Uint8Array.of(255)))).rejects.toThrow(/UTF-8/);
  await expect(parseRuleStream(stream(Uint8Array.of(0xe8)))).rejects.toThrow(/UTF-8/);
  expect(() => parseRule(Uint8Array.of(255))).toThrow(/UTF-8/);
});
