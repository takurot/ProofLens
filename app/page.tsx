"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  CODE, MAX_REQUIREMENT_LENGTH, PROOF_STATEMENT, SCENARIOS,
  compareRows, summarize,
  type Decision,
} from "../lib/prooflens";
import { demoCopy, type DemoCopy, type Locale } from "./components/demo-copy";
import { localizeError } from "./components/localize-error";
import { useVerification } from "./components/use-verification";

type Row = ReturnType<typeof compareRows>[number];
type Filter = "all" | "mismatch" | "review";

function Value({ decision }: { decision?: Decision }) {
  return <span className={`value ${decision?.toLowerCase() ?? "empty"}`}>{decision ?? "—"}</span>;
}

function describeRow(row: Row, variant: "before" | "after", locale: Locale) {
  const t = demoCopy[locale];
  if (locale === "en") {
    const outcome = row.allowed === undefined
      ? "Lean’s result is unavailable."
      : `The function ${row.allowed ? "allows" : "denies"} deployment ${variant === "before" ? "before" : "after"} the fix.`;
    const expected = row.decision
      ? `The interpreted policy returns ${row.decision}.`
      : "The policy interpretation is unavailable.";
    return [
      `CI ${row.ci ? "passed" : "failed"}. Administrator approval: ${row.approved ? "yes" : "no"}. This is ${row.hotfix ? "an emergency hotfix" : "a regular release"}.`,
      outcome,
      expected,
      row.counterexample ? "This input is a counterexample to the CI requirement." : "",
    ].join(" ").trimEnd();
  }
  const output = row.allowed ? "許可しました" : "拒否しました";
  const expectation = { ALLOW: "許可", DENY: "拒否", UNSPECIFIED: "未指定" };
  return [
    `CI は${row.ci ? t.passed : t.failedCI}、管理者の承認は${row.approved ? t.yes : t.no}、種別は${row.hotfix ? "緊急修正" : "通常リリース"}です。`,
    row.allowed === undefined ? "Lean の実行結果は取得できていません。" : `${t[variant]}の関数はデプロイを${output}。`,
    row.decision ? `要件の判定は${expectation[row.decision]}です。` : "要件の判定は取得できていません。",
    row.counterexample ? "この入力は「CI 成功は必須」の反例です。" : "",
  ].join("");
}

function Detail({ row, variant, locale }: { row: Row; variant: "before" | "after"; locale: Locale }) {
  const t = demoCopy[locale];
  return (
    <section className="row-detail" id="scenario-detail" tabIndex={-1} aria-labelledby="scenario-detail-title">
      <h3 id="scenario-detail-title">{locale === "en" ? `Details for ${row.id}` : `${row.id} の詳細`}</h3>
      <p>{describeRow(row, variant, locale)}</p>
      {row.decisionError && <p>{t.aiDetail} — {localizeError(row.decisionError, locale)}</p>}
      {row.leanError && <p>{t.leanDetail} — {localizeError(row.leanError, locale)}</p>}
      <code>canDeploy {String(row.ci)} {String(row.approved)} {String(row.hotfix)} → {row.allowed === undefined ? "—" : String(row.allowed)}</code>
      <span className={`status ${row.counterexample ? "mismatch" : "pending"}`}>
        {row.counterexample ? t.rowCounterexample : row.allowed === undefined ? t.rowUnchecked : t.rowNoCounterexample}
      </span>
    </section>
  );
}

function Progress({ working, ready, error, source, label, t }: {
  working: boolean; ready: boolean; error: boolean; source: string; label: string; t: DemoCopy;
}) {
  const state = working ? t.processing : error ? t.unavailable : ready ? t.ready : t.idle;
  return (
    <div className="progress" aria-live="polite" aria-label={label}>
      <i className={working ? "working" : error ? "failed" : ready ? "complete" : ""} />
      <span>{source}</span><span>{state}</span>
    </div>
  );
}

export default function Page() {
  const v = useVerification();
  const t = demoCopy[v.locale];
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string>();
  const focusDetail = useRef(false);
  const rows = compareRows(v.interpret, v.verify);
  const total = summarize(rows);
  const theorem = v.verify?.theorem;
  const selectedRow = rows.find(({ id }) => id === selected);
  const visibleRows = rows.filter(({ status }) => filter === "all"
    || (filter === "mismatch" && status === "mismatch")
    || (filter === "review" && (status === "unspecified" || status === "failure")));
  const aiError = Boolean(v.interpret?.error || v.interpret?.rows.some((row) => row.error || row.decision === undefined));
  const leanError = Boolean(v.verify?.error || theorem?.status === "error" || theorem?.status === "inconsistent"
    || v.verify?.rows.some((row) => row.error || row.allowed === undefined));
  const comparisonReady = Boolean(v.interpret && v.verify);
  const currentCode = CODE[v.variant].trimEnd().split("\n");

  useEffect(() => {
    document.documentElement.lang = v.locale;
    document.title = `ProofLens | ${t.title}`;
  }, [v.locale, t.title]);

  useEffect(() => {
    if (!selected || !focusDetail.current) return;
    focusDetail.current = false;
    document.getElementById("scenario-detail")?.focus();
  }, [selected]);

  function resetView(run: () => void) {
    setFilter("all");
    setSelected(undefined);
    run();
  }

  function revealCounterexample(id: string) {
    setFilter("all");
    if (selected === id) {
      document.getElementById("scenario-detail")?.focus();
      return;
    }
    focusDetail.current = true;
    setSelected(id);
  }

  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <a href="/" className="brand" aria-label={t.home}><span className="brand-icon">⌗</span>Proof<span>Lens</span></a>
          <div className="header-controls">
            <Link href="/rules" className="button outline">{v.locale === "en" ? "Rule workspace" : "ルール検証"}</Link>
            <span className={`mode ${v.sample ? "sample" : ""}`}><i />{v.sample ? t.sampleMode : t.local}</span>
            {v.locale === "en"
              ? <button type="button" className="button text-button" lang="ja" onClick={() => v.changeLocale("ja")}>日本語</button>
              : <button type="button" className="button text-button" lang="en" onClick={() => v.changeLocale("en")}>English</button>}
          </div>
        </div>
      </header>
      <main className="workspace">
        <section className="intro">
          <div>
            <h1>{t.title}</h1>
            <p>{t.intro}</p>
          </div>
          <div className="actions">
            {!v.sample && <button type="button" className="button subtle" disabled={v.busy} onClick={() => resetView(v.showSample)}>{t.sample}</button>}
            <button type="button" className="button primary" disabled={v.busy || !v.requirement.trim()} onClick={v.validate}>
              <span aria-hidden="true">▶</span> {v.busy ? t.verifying : t.verify}
            </button>
          </div>
        </section>

        <div className="input-grid">
          <section className="panel requirements">
            <div className="panel-header">
              <h2><label htmlFor="requirement">{t.requirement}</label></h2>
              <button type="button" className="button text-button" onClick={() => resetView(v.reset)}>{t.reset}</button>
            </div>
            <textarea id="requirement" value={v.requirement} maxLength={MAX_REQUIREMENT_LENGTH} readOnly={v.sample}
              onChange={(event) => resetView(() => v.edit(event.target.value))} />
            <div className="panel-footer">
              <Progress working={v.workingAI} ready={Boolean(v.interpret)} error={aiError} source={v.sample ? t.sampleMode : v.interpret?.source ?? "OpenAI Decisions API"} label={t.aiProgress} t={t} />
              {v.needsReview && <span className="needs-review">{t.needsReview}</span>}
              {aiError && !v.sample && <button className="button text-button" type="button" disabled={v.busy} onClick={v.retryAI}>{t.retryAI}</button>}
            </div>
            {v.interpret?.error && <p className="operational-error" role="status">{localizeError(v.interpret.error, v.locale)}</p>}
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2>{t.leanCode}</h2>
              <span className={`version ${v.variant}`}>{t[v.variant]}</span>
            </div>
            <div className="code-editor" aria-label={t.selectedFunction}>
              <div className="code-header"><span>canDeploy.lean</span><span>LEAN 4</span></div>
              <pre aria-label={t.leanFunction}>{currentCode.map((line, index) => (
                <span className={`code-line ${index > 0 ? "expression" : ""}`} key={index}><span aria-hidden="true">{index + 1}</span><code>{line}</code></span>
              ))}</pre>
            </div>
            <details className="diff" open={v.variant === "after"}>
              <summary>{t.diff}</summary>
              <pre><code className="removed">− {CODE.before.trimEnd().split("\n").at(-1)?.trim()}</code><code className="added">+ {CODE.after.trimEnd().split("\n").at(-1)?.trim()}</code></pre>
            </details>
            <div className="panel-footer">
              <Progress working={v.workingLean} ready={Boolean(v.verify)} error={leanError} source={v.sample ? t.sampleMode : v.verify?.source ?? "Lean 4 CLI"} label={t.leanProgress} t={t} />
              {leanError && !v.sample && <button className="button text-button" type="button" disabled={v.busy} onClick={v.retryLean}>{t.retryLean}</button>}
              <button type="button" className="button outline push-right" disabled={v.busy} onClick={() => {
                setFilter("all");
                v.switchVariant(v.variant === "before" ? "after" : "before");
              }}>
                {v.variant === "before" ? t.apply : t.revert} <span aria-hidden="true">→</span>
              </button>
            </div>
            {v.verify?.error && <p className="operational-error" role="status">{localizeError(v.verify.error, v.locale)}</p>}
          </section>
        </div>

        <section className="results" aria-labelledby="results-heading">
          <h2 id="results-heading">{t.results}</h2>
          <div className="result-grid">
            <div className="panel metrics" aria-label={t.summary}>
              <div><span>{t.agreement}</span><strong className="rate">{comparisonReady ? total.rate : "—"}</strong></div>
              <div><span>{t.comparable}</span><strong>{total.comparable}<small> / {SCENARIOS.length}{t.unit}</small></strong></div>
              <div><span>{t.unspecified}</span><strong>{total.unspecified}<small> {t.unit}</small></strong></div>
              <div><span>{t.failed}</span><strong>{total.failed}<small> {t.unit}</small></strong></div>
              <p>{comparisonReady && total.comparable < 8 && <span className="needs-review">{t.partial}</span>}
                {comparisonReady && total.unspecified === 8 ? t.clarify : t.rateHelp}
              </p>
            </div>
            <details className="panel proof">
              <summary>
                <span><span className="eyebrow">{t.fixedCondition}</span><strong>{t.proofTitle}</strong></span>
                <span className={`proof-status ${theorem?.status ?? "pending"}`}>{theorem ? t.proofStatus[theorem.status] : v.workingLean ? t.verifying : t.notRun}</span>
              </summary>
              <section className="proof-detail" aria-label={t.proofDetail}>
                <p>{t.proofHelp}</p>
                <pre><code>{PROOF_STATEMENT}</code></pre>
                {theorem?.error && <p role="status">{localizeError(theorem.error, v.locale)}</p>}
                {Boolean(theorem?.counterexampleIds.length) && <div className="counterexamples">
                  <strong>{t.counterexamples}</strong>
                  {theorem?.counterexampleIds.map((id) => <button type="button" className="button outline" key={id} onClick={() => revealCounterexample(id)}>{id}</button>)}
                </div>}
              </section>
            </details>
          </div>
        </section>

        <section className="panel comparison" aria-labelledby="comparison-heading">
          <div className="table-header">
            <div>
              <h2 id="comparison-heading">{t.scenarioComparison}</h2>
              {comparisonReady && <p>{t.overallow} {total.overallow}{t.unit} <span aria-hidden="true">·</span> {t.overdeny} {total.overdeny}{t.unit}</p>}
            </div>
            <div className="filters" role="group" aria-label={t.filter}>
              <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>{t.all} <span>{rows.length}{t.unit}</span></button>
              <button type="button" aria-pressed={filter === "mismatch"} onClick={() => setFilter("mismatch")}>{t.mismatches} <span>{total.mismatched}{t.unit}</span></button>
              <button type="button" aria-pressed={filter === "review"} onClick={() => setFilter("review")}>{t.review} <span>{total.failed + total.unspecified}{t.unit}</span></button>
            </div>
          </div>
          <div className="table-scroll" role="region" aria-label={t.scenarioTable} tabIndex={0}>
            <table aria-label={t.comparisonTable}>
              <thead><tr><th>ID</th><th>CI</th><th>{t.adminApproval}</th><th>{t.releaseType}</th><th>{t.expected}</th><th>{t.leanOutput}</th><th>{t.comparison}</th></tr></thead>
              <tbody>
                {visibleRows.map((row) => <tr key={row.id} className={`${v.changed.has(row.id) ? "changed " : ""}${selected === row.id ? "selected" : ""}`}>
                  <th scope="row"><button type="button" className="row-button" aria-pressed={selected === row.id} onClick={() => setSelected(selected === row.id ? undefined : row.id)}>{row.id}</button></th>
                  <td>{row.ci ? t.passed : t.failedCI}</td>
                  <td>{row.approved ? t.yes : t.no}</td>
                  <td>{row.hotfix ? t.hotfix : t.regular}</td>
                  <td><Value decision={row.decision} /></td>
                  <td><Value decision={row.allowed === undefined ? undefined : row.allowed ? "ALLOW" : "DENY"} />
                    {v.changed.has(row.id) && <span className="changed-label">{t.changed}</span>}</td>
                  <td><span className={`status ${row.status}`}>{t.rowStatus[row.status]}</span>
                    {row.direction && <span className="direction">{t[row.direction]}</span>}</td>
                </tr>)}
              </tbody>
            </table>
            {!visibleRows.length && <p className="empty-table">{t.noScenarios}</p>}
          </div>
          {selectedRow && <Detail row={selectedRow} variant={v.variant} locale={v.locale} />}
        </section>
      </main>
    </>
  );
}
