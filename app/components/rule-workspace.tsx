"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { prepareRuleExpressions, scenarios } from "../../lib/core/expression";
import { parseRule, type Rule } from "../../lib/core/input";
import type { LeanSource, VerificationReport } from "../../lib/core/report";
import type { Locale } from "./demo-copy";
import { createExample, encodeRule, readRuleFile, updateInputNames, type Example } from "./rule-editor";
import RuleResults from "./rule-results";
import { localizeRuleError, ruleWorkspaceCopy } from "./rule-workspace-copy";
import styles from "./rule-workspace.module.css";

type Verification = { report: VerificationReport; sources: readonly LeanSource[] };
type Failure = { kind: "request" | "file" } | { kind: "input"; message: string };
type RuleDocument = { rule: Rule; name: string; bytes?: Uint8Array<ArrayBuffer> };

export default function RuleWorkspace() {
  const [locale, setLocale] = useState<Locale>("en");
  const [current, setCurrent] = useState<RuleDocument>(() => ({ rule: createExample("feature", "en"), name: "feature.json" }));
  const [dirty, setDirty] = useState(false);
  const [draftInputs, setDraftInputs] = useState<string>();
  const [review, setReview] = useState(false);
  const [error, setError] = useState<Failure>();
  const [result, setResult] = useState<Verification>();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const revision = useRef(0);
  const uploadSequence = useRef(0);

  const t = ruleWorkspaceCopy[locale];
  const { rule } = current;
  const appliedInputs = rule.inputs.join(", ");
  const pendingInputs = draftInputs !== undefined && draftInputs !== appliedInputs;
  const failure = error?.kind === "input" ? localizeRuleError(error.message, locale)
    : error?.kind === "file" ? t.fileError : error?.kind === "request" ? t.requestError : undefined;

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = `ProofLens | ${t.title}`;
  }, [locale, t.title]);

  useEffect(() => () => {
    revision.current += 1;
    request.current?.abort();
    document.documentElement.lang = "en";
  }, []);

  function invalidate() {
    revision.current += 1;
    request.current?.abort();
    request.current = undefined;
    setBusy(false);
    setResult(undefined);
    setError(undefined);
    return revision.current;
  }

  function edit(next: Rule) {
    invalidate();
    setCurrent({ rule: next, name: current.name });
    setDirty(true);
  }

  function replace(next: RuleDocument) {
    if ((dirty || pendingInputs) && !window.confirm(t.replaceRule)) return;
    invalidate();
    setDirty(false);
    setCurrent(next);
    setDraftInputs(undefined);
    setReview(false);
  }

  function loadExample(name: Example) {
    replace({ rule: createExample(name, locale), name: name + ".json" });
  }

  function applyInputs() {
    if (!pendingInputs) return;
    try {
      const updated = updateInputNames(rule, draftInputs);
      if (updated !== rule && window.confirm(t.confirm)) {
        edit(updated);
      }
      setDraftInputs(undefined);
      setError(undefined);
    } catch (cause) {
      setError({ kind: "input", message: (cause as Error).message });
    }
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const id = revision.current;
    const sequence = ++uploadSequence.current;
    const isCurrent = () => revision.current === id && uploadSequence.current === sequence;
    try {
      const loaded = await readRuleFile(file);
      if (isCurrent()) replace({ ...loaded, name: file.name });
    } catch (cause) {
      if (!isCurrent()) return;
      const message = cause instanceof Error && !(cause instanceof DOMException) ? cause.message : undefined;
      setError(message ? { kind: "input", message } : { kind: "file" });
    }
  }

  function ruleBytes() {
    const bytes = current.bytes ?? encodeRule(rule);
    try {
      prepareRuleExpressions(parseRule(bytes));
      return bytes;
    } catch (cause) {
      setError({ kind: "input", message: (cause as Error).message });
    }
  }

  function download() {
    const bytes = ruleBytes();
    if (!bytes) return;
    setError(undefined);
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/json" }));
    const link = document.createElement("a");
    link.download = current.name;
    link.href = url;
    link.click();
    setDirty(false);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function verify() {
    if (request.current || pendingInputs) return;
    const id = invalidate();
    const bytes = ruleBytes();
    if (!bytes) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const { signal } = controller;
      const challenge = await fetch("/api/check", { signal, cache: "no-store" });
      if (!challenge.ok) throw new Error();
      const { token } = await challenge.json();
      if (revision.current !== id) return;
      if (typeof token !== "string" || !token) throw new Error();
      const response = await fetch("/api/check", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ProofLens-Token": token },
        body: bytes,
        signal,
      });
      if (!response.ok) throw new Error();
      const verified: Verification = await response.json();
      if (revision.current === id) setResult(verified);
    } catch {
      if (revision.current === id) setError({ kind: "request" });
    } finally {
      if (revision.current === id) {
        request.current = undefined;
        setBusy(false);
      }
    }
  }

  function editInvariant(index: number, field: "id" | "assert", value: string) {
    edit({
      ...rule,
      invariants: rule.invariants.map((item, i) => i === index ? { ...item, [field]: value } : item),
    });
  }

  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <a href="/" className="brand"><span className="brand-icon" aria-hidden="true">⌗</span>Proof<span>Lens</span></a>
          <div className="header-controls">
            <a href="/" className="button text-button">{t.demo}</a>
            <button type="button" className="button text-button" lang={locale === "en" ? "ja" : "en"}
              onClick={() => setLocale(locale === "en" ? "ja" : "en")}>
              {locale === "en" ? "日本語" : "English"}
            </button>
          </div>
        </div>
      </header>
      <main className="workspace">
        <section className="intro">
          <div><h1>{t.title}</h1><p>{t.intro}</p></div>
          <button type="button" className="button primary" disabled={busy || pendingInputs} onClick={verify}>
            <span aria-hidden="true">▶</span> {busy ? t.verifying : t.verify}
          </button>
        </section>

        <section className={`panel ${styles.toolbar}`} aria-label={t.file}>
          <div className={styles.controls} role="group" aria-label={t.examples}>
            <button type="button" className="button outline" onClick={() => loadExample("feature")}>{t.feature}</button>
            <button type="button" className="button outline" onClick={() => loadExample("deploy")}>{t.deploy}</button>
          </div>
          <div className={styles.controls}>
            <label className={`button outline ${styles.upload}`}>
              {t.upload}
              <input type="file" accept=".json,application/json" onChange={upload} />
            </label>
            <button type="button" className="button outline" disabled={pendingInputs} onClick={download}>{t.download}</button>
            <span className={styles.filename}>{current.name}</span>
          </div>
        </section>

        {failure && <p className={`operational-error ${styles.error}`} role="alert">{failure}</p>}

        <div className={styles.editor}>
          <section className={`panel ${styles.definition}`} aria-labelledby="rule-definition">
            <h2 id="rule-definition">{t.definition}</h2>
            <label htmlFor="rule-requirement">{t.requirement}</label>
            <textarea id="rule-requirement" maxLength={8000} value={rule.requirement}
              onChange={(event) => {
                setReview(true);
                edit({ ...rule, requirement: event.target.value });
              }} />
            {review && <p role="status" className={styles.review}>{t.review}</p>}

            <label htmlFor="rule-inputs">{t.inputs}</label>
            <div className={styles.controls}>
              <input id="rule-inputs" className={styles.expression} aria-describedby="rule-input-help"
                value={draftInputs ?? appliedInputs} onChange={(event) => {
                  invalidate();
                  setDraftInputs(event.target.value);
                }} />
              <button type="button" className="button outline" disabled={!pendingInputs} onClick={applyInputs}>{t.apply}</button>
            </div>
            <p id="rule-input-help" className={styles.help}>{t.inputHelp}</p>

            <label htmlFor="rule-baseline">{t.baseline}</label>
            <textarea id="rule-baseline" rows={2} className={styles.expression} aria-describedby="rule-expression-help"
              value={rule.baseline ?? ""} onChange={(event) => edit({ ...rule, baseline: event.target.value || undefined })} />
            <label htmlFor="rule-candidate">{t.candidate}</label>
            <textarea id="rule-candidate" rows={2} className={styles.expression} aria-describedby="rule-expression-help"
              value={rule.candidate} onChange={(event) => edit({ ...rule, candidate: event.target.value })} />
            <p id="rule-expression-help" className={styles.help}>{t.expressions}</p>

            <fieldset className={styles.invariants} aria-describedby="rule-invariant-help">
              <legend>{t.invariants}</legend>
              <p id="rule-invariant-help" className={styles.help}>{t.invariantHelp}</p>
              {rule.invariants.map((item, index) => (
                <div className={styles.invariant} key={index}>
                  <label>{t.invariantId} {index + 1}
                    <input className={styles.expression} value={item.id}
                      onChange={(event) => editInvariant(index, "id", event.target.value)} />
                  </label>
                  <label>{t.assertion} {index + 1}
                    <textarea className={styles.expression} rows={2} value={item.assert}
                      onChange={(event) => editInvariant(index, "assert", event.target.value)} />
                  </label>
                  <button type="button" className="button outline" disabled={rule.invariants.length < 2}
                    aria-label={`${t.removeInvariant} ${index + 1}`}
                    onClick={() => edit({ ...rule, invariants: rule.invariants.filter((_, i) => index !== i) })}>×</button>
                </div>
              ))}
              <button type="button" className="button outline" disabled={rule.invariants.length >= 8}
                onClick={() => edit({ ...rule, invariants: [...rule.invariants, { id: "", assert: "" }] })}>
                {t.addInvariant}
              </button>
            </fieldset>
          </section>

          <section className={`panel ${styles.expectations}`} aria-labelledby="rule-expectations">
            <h2 id="rule-expectations">{t.expectations}</h2>
            <div className={`table-scroll ${styles.cases}`} role="region" tabIndex={0} aria-label={t.expectations}>
              <table>
                <thead><tr>
                  <th scope="col">{t.case}</th>
                  {rule.inputs.map((name) => <th key={name} scope="col">{name}</th>)}
                  <th scope="col">{t.expected}</th>
                </tr></thead>
                <tbody>
                  {scenarios(rule.inputs.length).map(({ id, values }) => (
                    <tr key={id}>
                      <th scope="row"><code>{id}</code></th>
                      {values.map((value, i) => (
                        <td key={rule.inputs[i]}><span aria-hidden="true">{Number(value)}</span><span className="sr-only">{value ? t.true : t.false}</span></td>
                      ))}
                      <td><select aria-label={`${t.expected} ${id}`} value={String(rule.expected[id] ?? null)}
                        onChange={(event) => {
                          const value = event.target.value;
                          edit({ ...rule, expected: { ...rule.expected, [id]: value === "null" ? null : value === "true" } });
                        }}>
                        <option value="null">{t.unknown}</option>
                        <option value="true">{t.true}</option>
                        <option value="false">{t.false}</option>
                      </select></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <p role="status" className={styles.runStatus}>{busy ? t.verifying : result ? t.outcome[result.report.exitCode] : t.waiting}</p>
        {result && <RuleResults report={result.report} sources={result.sources} locale={locale} />}
      </main>
    </>
  );
}
