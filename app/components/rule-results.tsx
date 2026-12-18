"use client";

import { useState } from "react";
import type { LeanSource, VerificationReport } from "../../lib/core/report";

import { localizeRuleError } from "./rule-workspace-copy";

type Locale = "en" | "ja";
type Filter = "all" | "mismatch" | "changed" | "counterexamples";
const filters: readonly Filter[] = ["all", "mismatch", "changed", "counterexamples"];

const copy = {
  en: {
    setup: "Install the required version with",
    diagnostics: {
      "lean-missing": "Lean is missing from the default Elan home (~/.elan).",
      "lean-version": "The installed Lean version does not match the required version.",
      "lean-timeout": "Lean did not finish in time.",
      "lean-cancelled": "Lean verification was cancelled.",
      "lean-temp": "Lean could not use the temporary directory.",
      "lean-output-limit": "Lean exceeded the output limit.",
      "lean-runtime": "Lean could not start or terminated unexpectedly.",
      "lean-invalid-output": "Lean returned an invalid result.",
      "lean-proof-error": "Lean could not complete the proof.",
    },
    title: "Verification results", baseline: "Baseline", candidate: "Candidate",
    all: "All cases", mismatch: "Mismatches", changed: "Changed cases", counterexamples: "Counterexamples",
    case: "Case", expected: "Expected", status: "Status", partial: "Partial comparison",
    related: "Counterexamples", noRows: "No cases match this filter.", details: "Case details", back: "Back to case",
    sources: "Generated Lean", evaluation: "Evaluation", yes: "True", no: "False", unknown: "—",
    match: "✓ Match", overallow: "✕ Overallow", overdeny: "✕ Overdeny", failure: "! Unavailable",
    undetermined: "? Unspecified", proved: "✓ Proved", counterexample: "✕ Counterexample",
    unproved: "? Unproved", error: "! Execution error", inconsistent: "! Inconsistent",
    invalid: "Invalid rule", leanError: "Lean could not finish the check.",
    inconsistency: "Lean and the rule evaluator disagree.", unconstrained: "Does not constrain the output.",
    selected: "Changed", filters: "Case filters",
  },
  ja: {
    setup: "必要な版を次のコマンドで導入してください。",
    diagnostics: {
      "lean-missing": "Lean が見つかりません。Elan の既定の保存先（~/.elan）を確認してください。",
      "lean-version": "インストール済みの Lean の版が必要な版と一致しません。",
      "lean-timeout": "Lean の検証が時間内に完了しませんでした。",
      "lean-cancelled": "Lean の検証がキャンセルされました。",
      "lean-temp": "Lean は一時ディレクトリを使用できませんでした。",
      "lean-output-limit": "Lean の出力が上限を超えました。",
      "lean-runtime": "Lean が起動できなかったか、異常終了しました。",
      "lean-invalid-output": "Lean が無効な結果を返しました。",
      "lean-proof-error": "Lean は証明を完了できませんでした。",
    },
    title: "検証結果", baseline: "比較元", candidate: "候補",
    all: "すべて", mismatch: "不一致", changed: "変更あり", counterexamples: "反例",
    case: "ケース", expected: "期待値", status: "状態", partial: "一部のみ比較",
    related: "反例", noRows: "条件に一致するケースがありません。", details: "ケースの詳細", back: "ケースに戻る",
    sources: "生成された Lean", evaluation: "評価", yes: "真", no: "偽", unknown: "—",
    match: "✓ 一致", overallow: "✕ 過剰許可", overdeny: "✕ 過剰拒否", failure: "! 評価不可",
    undetermined: "? 未指定", proved: "✓ 証明済み", counterexample: "✕ 反例あり",
    unproved: "? 未証明", error: "! 実行エラー", inconsistent: "! 整合性エラー",
    invalid: "ルールが無効です", leanError: "Lean の検査が完了しませんでした。",
    inconsistency: "Lean の評価結果と独立評価が一致しません。", unconstrained: "出力を制約しません。",
    selected: "変更あり", filters: "ケースの絞り込み",
  },
} as const;

type Analyzed = Extract<VerificationReport, { candidate: unknown }>["candidate"];
type Row = Analyzed["rows"][number];

function rowStatus(row: Row, t: typeof copy[Locale]) {
  return row.status === "mismatch" ? row.direction === "overallow" ? t.overallow : t.overdeny : t[row.status];
}

export default function RuleResults({ report, sources, locale }: {
  report: VerificationReport;
  sources: readonly LeanSource[];
  locale: Locale;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string>();
  const t = copy[locale];
  if (!("candidate" in report)) return <p role="alert">{t.invalid} · {localizeRuleError(report.reason, locale)}</p>;

  const { candidate, baseline, inputs, changed } = report;
  const diagnosticCodes = [...new Set((report.diagnostics ?? []).map(({ code }) => code))];
  const needsInstall = diagnosticCodes.includes("lean-missing") || diagnosticCodes.includes("lean-version");
  const variants = baseline ? [{ variant: "baseline" as const, data: baseline }, { variant: "candidate" as const, data: candidate }]
    : [{ variant: "candidate" as const, data: candidate }];
  const counterexamples = new Set(variants.flatMap(({ data }) => data.theorems.flatMap(proof => proof.counterexamples)));
  const cases = candidate.rows.map((row, index) => ({ row, previous: baseline?.rows[index] }));
  function matches({ row, previous }: (typeof cases)[number], option: Filter) {
    if (option === "mismatch") return row.status === "mismatch" || previous?.status === "mismatch";
    if (option === "changed") return changed.includes(row.id);
    if (option === "counterexamples") return counterexamples.has(row.id);
    return true;
  }
  const visible = cases.filter(item => matches(item, filter));
  const detail = visible.find(({ row }) => row.id === selected);
  const bool = (value: boolean | null) => value === null ? t.unknown : value ? t.yes : t.no;

  function showCase(id: string) {
    if (!visible.some(({ row }) => row.id === id)) setFilter("counterexamples");
    setSelected(id);
    document.getElementById("rule-case-detail")?.focus();
  }

  return (
    <section className="results rule-results" aria-labelledby="rule-results-heading">
      <h2 id="rule-results-heading">{t.title}</h2>
      {report.error && <div role="alert">
        <p>{report.error === "inconsistent" ? t.inconsistency : t.leanError}</p>
        {diagnosticCodes.length > 0 && <ul>{diagnosticCodes.map(code => <li key={code}>{t.diagnostics[code]}</li>)}</ul>}
        {needsInstall && <p>{t.setup} <code>elan toolchain install leanprover/lean4:v{report.leanVersion}</code></p>}
      </div>}
      <div className="rule-summaries">
        {variants.map(({ variant, data }) => <section key={variant} className="panel rule-result-card">
          <h3>{t[variant]}</h3>
          <p><strong>{data.summary.rate}</strong> · {data.summary.comparable}/{data.summary.total}
            {data.summary.partial && ` · ${t.partial}`}</p>
          {data.theorems.map(proof => <details key={proof.id}>
            <summary><code>{proof.id}</code> <span className={`proof-status ${proof.status}`}>{t[proof.status]}</span></summary>
            {proof.unconstrained && <p>{t.unconstrained}</p>}
            {proof.counterexamples.length > 0 && <div className="counterexamples">
              <span>{t.related}</span>
              {proof.counterexamples.map(id => <button key={id} type="button" className="button outline"
                onClick={() => showCase(id)}>{id}</button>)}
            </div>}
          </details>)}
        </section>)}
      </div>
      <div className="panel rule-result-card">
        <div className="rule-results-filters" role="group" aria-label={t.filters}>
          {filters.map(option => <button key={option} type="button" aria-pressed={filter === option}
            className={`button ${filter === option ? "primary" : "outline"}`}
            onClick={() => {
              if (detail && !matches(detail, option)) setSelected(undefined);
              setFilter(option);
            }}>{t[option]}</button>)}
          <span role="status">{visible.length}/{cases.length}</span>
        </div>
        <div className="rule-result-scroll" tabIndex={0} role="region" aria-label={t.title}>
          <table className="rule-result-table">
            <thead><tr><th scope="col">{t.case}</th>{inputs.map(name => <th scope="col" key={name}>{name}</th>)}
              <th scope="col">{t.expected}</th>{baseline && <th scope="col">{t.baseline}</th>}<th scope="col">{t.candidate}</th>
              <th scope="col">{t.status}</th>
            </tr></thead>
            <tbody>{visible.map(({ row, previous }) => <tr key={row.id}>
              <th scope="row"><button type="button" className="button text-button" id={`rule-case-${row.id}`} onClick={() => showCase(row.id)}>{row.id}</button></th>
              {row.values.map((value, i) => <td key={inputs[i]}>{bool(value)}</td>)}
              <td>{bool(row.expected)}</td>{previous && <td>{bool(previous.value)} · {rowStatus(previous, t)}</td>}
              <td>{bool(row.value)} · {rowStatus(row, t)}</td>
              <td>{[changed.includes(row.id) && t.selected, counterexamples.has(row.id) && t.counterexample].filter(Boolean).join(" · ")}</td>
            </tr>)}</tbody>
          </table>
          {visible.length === 0 && <p>{t.noRows}</p>}
        </div>
        <div id="rule-case-detail" tabIndex={-1} aria-live="polite">
          {detail && <section className="rule-case-detail">
            <h3>{t.details} · {detail.row.id}</h3>
            <button type="button" className="button outline"
              onClick={() => document.getElementById(`rule-case-${detail.row.id}`)?.focus()}>{t.back}</button>
            <p>{inputs.map((name, i) => `${name} = ${bool(detail.row.values[i])}`).join(", ")}</p>
            <p>{t.expected} · {bool(detail.row.expected)}</p>
            {variants.map(({ variant, data }) => {
              const row = data.rows.find(({ id }) => id === detail.row.id)!;
              const proofs = data.theorems.filter(proof => proof.counterexamples.includes(row.id));
              return <p key={variant}>{t[variant]} · {bool(row.value)} · {rowStatus(row, t)}
                {proofs.map(proof => ` · ${t.related} ${proof.id}`)}</p>;
            })}
          </section>}
        </div>
      </div>
      <details className="panel rule-result-card">
        <summary>{t.sources}</summary>
        {sources.map(({ variant, theoremId, code }) => <details key={variant + ":" + (theoremId ?? "")}>
          <summary>{t[variant]} · {theoremId ?? t.evaluation}</summary>
          <pre tabIndex={0} aria-label={`${t[variant]} · ${theoremId ?? t.evaluation}`}><code>{code}</code></pre>
        </details>)}
      </details>
    </section>
  );
}
