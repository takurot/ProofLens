import { describe, expect, it } from "vitest";
import { compareRows, sampleInterpretation, sampleVerification, SCENARIOS, summarize } from "../lib/prooflens";

const expected = sampleInterpretation;
const before = sampleVerification("before");
const after = sampleVerification("after");

describe("ProofLens comparison", () => {
  it("lists every scenario exactly once in bit order", () => {
    expect(SCENARIOS.map(({ id }) => id)).toEqual([
      "s_000", "s_001", "s_010", "s_011", "s_100", "s_101", "s_110", "s_111",
    ]);
    expect(SCENARIOS[5]).toEqual({ id: "s_101", ci: true, approved: false, hotfix: true });
  });

  it("identifies two over-allowed rows before the change", () => {
    const rows = compareRows(expected, before);
    expect(rows.filter(({ status }) => status === "mismatch").map(({ id, direction }) => [id, direction]))
      .toEqual([["s_001", "overallow"], ["s_011", "overallow"]]);
    expect(rows.filter(({ counterexample }) => counterexample).map(({ id }) => id))
      .toEqual(["s_001", "s_011"]);
    expect(summarize(rows)).toMatchObject({ rate: "75%", matched: 6, mismatched: 2, comparable: 8 });
  });

  it("shows eight matches after the change without claiming a sample proof", () => {
    expect(summarize(compareRows(expected, after))).toMatchObject({ rate: "100%", comparable: 8 });
    expect(after.theorem.status).not.toBe("proved");
  });

  it("calculates the rate from comparable rows only", () => {
    const interpretation = {
      ...expected,
      rows: expected.rows.map(row => ["s_001", "s_011"].includes(row.id)
        ? { id: row.id, decision: "UNSPECIFIED" as const }
        : row),
    };
    expect(summarize(compareRows(interpretation, after)))
      .toMatchObject({ rate: "100%", comparable: 6, unspecified: 2 });
  });

  it("returns no rate if every policy decision is unspecified", () => {
    const interpretation = {
      ...expected,
      rows: SCENARIOS.map(({ id }) => ({ id, decision: "UNSPECIFIED" as const })),
    };
    expect(summarize(compareRows(interpretation, after)))
      .toMatchObject({ rate: "—", comparable: 0, unspecified: 8, mismatched: 0 });
  });

  it("prioritizes a failed result over an unspecified decision", () => {
    const interpretation = { ...expected, rows: [{ id: "s_000", decision: "UNSPECIFIED" as const }] };
    const verification = { ...after, rows: [{ id: "s_000", error: "invalid output" }] };
    expect(compareRows(interpretation, verification)[0]?.status).toBe("failure");
  });

  it("retains confirmed counterexamples without a policy response", () => {
    const rows = compareRows(undefined, before);
    expect(rows[1]).toMatchObject({ status: "pending", allowed: true, counterexample: true });
  });

  it("identifies an over-denial and rounds the agreement rate to one decimal", () => {
    const interpretation = { ...expected, rows: expected.rows.map(row =>
      row.id === "s_000" ? { id: row.id, decision: "ALLOW" as const } : row) };
    const verified = { ...after, rows: after.rows.filter(row => row.id !== "s_001") };
    const rows = compareRows(interpretation, verified);
    expect(rows[0]).toMatchObject({ direction: "overdeny", status: "mismatch" });
    expect(summarize(rows)).toMatchObject({ failed: 1, overdeny: 1, comparable: 7, rate: "85.7%" });
  });
});
