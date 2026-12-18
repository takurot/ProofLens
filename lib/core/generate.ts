import { scenarios, type Expr } from "./expression.ts";

function render(expr: Expr, names: readonly string[], result?: string): string {
  const recurse = (child: Expr): string => render(child, names, result);
  switch (expr.kind) {
    case "constant": return expr.value ? "true" : "false";
    case "input": {
      if (!Number.isInteger(expr.index) || !names[expr.index]) throw new Error("Invalid input index");
      return names[expr.index];
    }
    case "result":
      if (!result) throw new Error("Unexpected result outside assertion");
      return result;
    case "not": return "(!" + recurse(expr.operand) + ")";
    case "and":
    case "or": {
      const operator = expr.kind === "and" ? " && " : " || ";
      return "(" + recurse(expr.left) + operator + recurse(expr.right) + ")";
    }
  }
}

export function generate(count: number, expr: Expr, assertion?: Expr): string {
  const rows = scenarios(count);
  const names = Array.from({ length: count }, (_, i) => "_x" + i);
  const parameters = "(" + names.join(" ") + " : Bool)";
  const definition = "def rule " + parameters + " : Bool := " + render(expr, names) + "\n";
  if (assertion) {
    const application = "(rule " + names.join(" ") + ")";
    const property = render(assertion, names, application);
    return definition + "theorem property : ∀ " + parameters + ", " + property + " = true := by decide\n";
  }
  const calls = rows.map(({ values }) => "rule " + values.join(" "));
  return definition + "#eval [" + calls.join(",\n  ") + "]\n";
}
