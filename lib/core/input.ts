export type Rule = {
  readonly schemaVersion: 1;
  readonly requirement: string;
  readonly inputs: readonly string[];
  readonly baseline?: string;
  readonly candidate: string;
  readonly expected: Readonly<Record<string, boolean | null>>;
  readonly invariants: readonly { readonly id: string; readonly assert: string }[];
};

export const MAX_RULE_BYTES = 64 * 1024;

function checkSize(size: number) {
  if (size > MAX_RULE_BYTES) throw new Error("file: exceeds 64 KiB");
}

function decode(decoder: TextDecoder, chunk?: Uint8Array, stream = false) {
  try {
    return decoder.decode(chunk, { stream });
  } catch {
    throw new Error("file: invalid UTF-8");
  }
}

export function parseRule(bytes: Uint8Array): Rule {
  checkSize(bytes.byteLength);
  return parseText(decode(new TextDecoder("utf-8", { fatal: true }), bytes));
}

export async function parseRuleStream(chunks: AsyncIterable<Uint8Array>): Promise<Rule> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  for await (const chunk of chunks) {
    size += chunk.byteLength;
    checkSize(size);
    text += decode(decoder, chunk, true);
  }
  return parseText(text + decode(decoder));
}

const ruleFields = [
  "schemaVersion", "requirement", "inputs", "baseline", "candidate", "expected", "invariants",
] as const;

function keyLabel(key: string) {
  return [...ruleFields, "id", "assert"].some(field => field === key) || /^s_[01]{1,8}$/.test(key)
    ? JSON.stringify(key)
    : "(unrecognized key)";
}

// JSON.parse guarantees valid structure but discards earlier duplicate values.
function rejectDuplicates(text: string) {
  const scopes: Set<string>[] = [];
  for (const [token, quoted, colon] of text.matchAll(/[{}]|("(?:[^"\\]|\\.)*")\s*(:)?/g)) {
    if (token === "{") scopes.push(new Set());
    else if (token === "}") scopes.pop();
    else if (colon) {
      const key: string = JSON.parse(quoted);
      const scope = scopes[scopes.length - 1];
      if (scope.has(key)) throw new Error("file: duplicate key " + keyLabel(key));
      scope.add(key);
    }
  }
}

function object(value: unknown, path: string, fields?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(path + ": expected an object");
  }
  if (fields) {
    const extra = Object.keys(value).find(key => !fields.includes(key));
    if (extra !== undefined) throw new Error(path + ": unknown field");
  }
  return value as Record<string, unknown>;
}

function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) {
    throw new Error(path + ": expected an array of 1–8 items");
  }
  return value;
}

function identifier(value: unknown, path: string): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]{0,31}$/.test(value)) {
    throw new Error(path + ": expected 1–32 lowercase letters, digits or underscores starting with a letter");
  }
  if (["true", "false", "result"].includes(value)) throw new Error(path + ": reserved identifier");
  return value;
}

function unique(ids: readonly string[], path: string) {
  const index = ids.findIndex((id, i) => ids.indexOf(id) !== i);
  if (index >= 0) throw new Error(path + "[" + index + "]: duplicate identifier");
}

export function parseInputNames(value: unknown): readonly string[] {
  const inputs = list(value, "inputs").map((item, i) => identifier(item, "inputs[" + i + "]"));
  unique(inputs, "inputs");
  return inputs;
}

function expression(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim() || new TextEncoder().encode(value).length > 1024) {
    throw new Error(path + ": expected a nonblank expression of at most 1024 UTF-8 bytes");
  }
  return value;
}

function expectations(value: unknown, width: number): Rule["expected"] {
  const rows = object(value, "expected");
  for (const [id, expected] of Object.entries(rows)) {
    const path = "expected[" + keyLabel(id) + "]";
    if (!/^s_[01]+$/.test(id) || id.length !== width + 2) {
      throw new Error(path + ": expected s_ followed by " + width + " bits");
    }
    if (expected !== null && typeof expected !== "boolean") {
      throw new Error(path + ": expected true, false or null");
    }
  }
  return rows as Rule["expected"];
}

function parseText(text: string): Rule {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("file: invalid JSON");
  }
  rejectDuplicates(text);
  const rule = object(data, "file", ruleFields);
  if (rule.schemaVersion !== 1) throw new Error("schemaVersion: only version 1 is supported");
  const { requirement } = rule;
  if (typeof requirement !== "string" || !requirement.trim() || requirement.length > 8000) {
    throw new Error("requirement: expected nonblank text of at most 8000 UTF-16 code units");
  }
  const inputs = parseInputNames(rule.inputs);
  const invariants = list(rule.invariants, "invariants").map((item, i) => {
    const path = "invariants[" + i + "]";
    const entry = object(item, path, ["id", "assert"]);
    return { id: identifier(entry.id, path + ".id"), assert: expression(entry.assert, path + ".assert") };
  });
  unique(invariants.map(entry => entry.id), "invariants");
  return {
    schemaVersion: 1, requirement, inputs, invariants,
    ...(rule.baseline === undefined ? {} : { baseline: expression(rule.baseline, "baseline") }),
    candidate: expression(rule.candidate, "candidate"),
    expected: expectations(rule.expected, inputs.length),
  };
}
