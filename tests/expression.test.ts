import { expect, test } from "vitest";
import { evaluate, parseExpression, scenarios, unconstrained } from "../lib/core/expression";

test("enumerates all rows in most significant input order", () => {
  expect(scenarios(1)).toEqual([{ id: "s_0", values: [false] }, { id: "s_1", values: [true] }]);
  const rows = scenarios(8);
  expect(rows).toHaveLength(256);
  expect(rows[129]).toEqual({ id: "s_10000001", values: [true,false,false,false,false,false,false,true] });
  expect(rows[255].id).toBe("s_11111111");
  for (const count of [0, 1.5, 9]) expect(() => scenarios(count)).toThrow();
});

test("honors precedence, whitespace, constants and grouping", () => {
  function truth(source: string) {
    const expression = parseExpression(source, ["a", "b_2", "c"]);
    return scenarios(3).map(({ values }) => Number(evaluate(expression, values))).join("");
  }
  expect(truth("!a || b_2 &&\n c")).toBe("11110001");
  expect(truth("(!a || b_2) && c")).toBe("01010001");
  expect(truth("!(a || b_2) && true || false")).toBe("11000000");
});

test("result is assertion-only and only tautologies are unconstrained", () => {
  const property = (source: string) => parseExpression(source, ["a"], true);
  expect(unconstrained(property("result || !result"), 1)).toBe(true);
  expect(unconstrained(property("a || !a"), 1)).toBe(true);
  for (const source of ["!result || !a", "result || a", "a", "false"]) {
    expect(unconstrained(property(source), 1)).toBe(false);
  }
  expect(() => evaluate(property("result"), [true])).toThrow();
});

test("rejects unknown tokens and incomplete or trailing syntax", () => {
  for (const source of ["", "b", "result", "a /", "(a", "a)", "a a", "a --x", "a /*x*/", "a &&", "a | | a", "a\0", "truea"]) {
    expect(() => parseExpression(source, ["a"])).toThrow();
  }
});

test("counts UTF-8 bytes, nodes and combined nesting at inclusive limits", () => {
  const parse = (source: string) => parseExpression(source, ["a"]);
  const bytes = "a" + "　".repeat(341);
  const nodes = "!" + Array(64).fill("a").join("&&");
  const depth = "(".repeat(8) + "!".repeat(8) + "a" + ")".repeat(8);
  for (const source of [bytes, nodes, depth]) {
    expect(() => parse(source)).not.toThrow();
    expect(() => parse("!" + source)).toThrow();
  }
});
