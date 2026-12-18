import type { Rule } from './input.ts';

export type Expr = Readonly<
  | { kind: "constant"; value: boolean }
  | { kind: "input"; index: number }
  | { kind: "result" }
  | { kind: "not"; operand: Expr }
  | { kind: "and" | "or"; left: Expr; right: Expr }
>;

export function parseExpression(source: string, inputs: readonly string[], assertion = false): Expr {
  if (typeof source !== "string" || source.length > 1024 || new TextEncoder().encode(source).length > 1024) {
    throw new Error("Expected an expression of at most 1024 bytes");
  }
  const tokens = source.match(/[a-z][a-z0-9_]*|&&|\|\||\S/gu) ?? [];
  let position = 0;
  let nodes = 0;

  function node(expr: Expr): Expr {
    if (++nodes > 128) throw new Error("Expression exceeds 128 nodes");
    return expr;
  }

  function atom(depth: number): Expr {
    if (depth > 16) throw new Error("Expression exceeds 16 nesting levels");
    const token = tokens[position++];
    if (token === "!") return node({ kind: "not", operand: atom(depth + 1) });
    if (token === "(") {
      const inner = disjunction(depth + 1);
      if (tokens[position++] !== ")") throw new Error("Expected closing parenthesis");
      return inner;
    }
    if (token === "true" || token === "false") return node({ kind: "constant", value: token === "true" });
    if (token === "result" && assertion) return node({ kind: "result" });
    const index = inputs.indexOf(token);
    if (index < 0 || token === "result") throw new Error("Expected a declared input or boolean");
    return node({ kind: "input", index });
  }

  function conjunction(depth: number): Expr {
    let left = atom(depth);
    while (tokens[position] === "&&") {
      position++;
      left = node({ kind: "and", left, right: atom(depth) });
    }
    return left;
  }

  function disjunction(depth: number): Expr {
    let left = conjunction(depth);
    while (tokens[position] === "||") {
      position++;
      left = node({ kind: "or", left, right: conjunction(depth) });
    }
    return left;
  }

  const expression = disjunction(0);
  if (position !== tokens.length) throw new Error("Unexpected trailing token");
  return expression;
}

export function prepareRuleExpressions(rule: Rule) {
  function parse(source: string, field: string, assertion = false): Expr {
    try {
      return parseExpression(source, rule.inputs, assertion);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Invalid boolean expression';
      throw new Error(field + ': ' + reason);
    }
  }

  return {
    baseline: rule.baseline === undefined ? undefined : parse(rule.baseline, 'baseline'),
    candidate: parse(rule.candidate, 'candidate'),
    assertions: rule.invariants.map(({ id, assert }, i) => ({
      id, expr: parse(assert, 'invariants[' + i + '].assert', true),
    })),
  };
}

export function evaluate(expr: Expr, values: readonly boolean[], result?: boolean): boolean {
  const recurse = (child: Expr) => evaluate(child, values, result);
  switch (expr.kind) {
    case "constant": return expr.value;
    case "input": return values[expr.index];
    case "result":
      if (result === undefined) throw new Error("Missing expression result");
      return result;
    case "not": return !recurse(expr.operand);
    case "and": return recurse(expr.left) && recurse(expr.right);
    case "or": return recurse(expr.left) || recurse(expr.right);
  }
}

export function scenarios(count: number) {
  if (!Number.isInteger(count) || count < 1 || count > 8) throw new Error("Expected 1 to 8 inputs");
  return Array.from({ length: 2 ** count }, (_, row) => {
    const bits = row.toString(2).padStart(count, "0");
    return { id: "s_" + bits, values: Array.from(bits, bit => bit === "1") };
  });
}

export function unconstrained(expr: Expr, count: number): boolean {
  return scenarios(count).every(({ values }) => evaluate(expr, values, false) && evaluate(expr, values, true));
}
