"use client";

import { useEffect, useRef, useState } from "react";
import {
  INITIAL_REQUIREMENT,
  INITIAL_REQUIREMENT_EN,
  SCENARIOS,
  sampleInterpretation,
  sampleVerification,
  type InterpretResult,
  type Variant,
  type VerifyResult,
} from "../../lib/prooflens";
import type { Locale } from "./demo-copy";

async function localToken(signal?: AbortSignal): Promise<string> {
  const response = await fetch("/api/check", { signal });
  if (!response.ok) throw new Error("Local token request failed");
  const { token } = await response.json();
  return token;
}

async function request<T>(route: string, body: object, signal: AbortSignal, token: Promise<string>): Promise<T> {
  const local = await token;
  signal.throwIfAborted();
  const response = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ProofLens-Token": local },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error("Request failed");
  return response.json() as Promise<T>;
}

function failedInterpretation(): InterpretResult {
  const error = "要件判定を取得できませんでした。";
  return {
    source: "OpenAI Decisions API",
    error,
    rows: SCENARIOS.map(({ id }) => ({ id, error })),
  };
}

function failedVerification(variant: Variant): VerifyResult {
  const error = "Lean 4 の実行結果を取得できませんでした。";
  return {
    source: "Lean 4 CLI",
    variant,
    rows: SCENARIOS.map(({ id }) => ({ id, error })),
    theorem: { status: "error", counterexampleIds: [], error },
    error,
  };
}

function mergeInterpretation(previous: InterpretResult | undefined, next: InterpretResult) {
  const rows = next.rows.map((row) => {
    const old = previous?.rows.find(({ id }) => id === row.id);
    return old?.decision !== undefined && old.error === undefined ? old : row;
  });
  return {
    ...next,
    rows,
    error: rows.some((row) => row.decision === undefined) ? next.error : undefined,
  };
}

export function useVerification() {
  const [locale, setLocale] = useState<Locale>("en");
  const [editedRequirement, setEditedRequirement] = useState<string>();
  const requirement = editedRequirement ?? (locale === "en" ? INITIAL_REQUIREMENT_EN : INITIAL_REQUIREMENT);
  const [variant, setVariant] = useState<Variant>("before");
  const [interpret, setInterpret] = useState<InterpretResult>();
  const [verify, setVerify] = useState<VerifyResult>();
  const [workingAI, setWorkingAI] = useState(false);
  const [workingLean, setWorkingLean] = useState(false);
  const [needsReview, setNeedsReview] = useState(false);
  const [sample, setSample] = useState(false);
  const [previousOutput, setPreviousOutput] = useState<VerifyResult>();
  const activeAI = useRef<AbortController | undefined>(undefined);
  const activeLean = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => {
    activeAI.current?.abort();
    activeLean.current?.abort();
    activeAI.current = undefined;
    activeLean.current = undefined;
  }, []);

  function cancelAI() {
    activeAI.current?.abort();
    activeAI.current = undefined;
    setWorkingAI(false);
  }

  function cancel() {
    cancelAI();
    activeLean.current?.abort();
    activeLean.current = undefined;
    setWorkingLean(false);
  }

  function run(runAI: boolean, runLean: boolean, target: Variant, keepAnswers = false) {
    if (activeAI.current || activeLean.current || (runAI && requirement.trim() === "")) return;
    const ai = runAI ? new AbortController() : undefined;
    const lean = runLean ? new AbortController() : undefined;
    activeAI.current = ai;
    activeLean.current = lean;
    // Both requests use the same token cookie. Aborting one must leave the other able to start.
    const token = localToken(ai && lean ? undefined : (ai ?? lean)?.signal);

    if (ai) {
      if (!keepAnswers) setInterpret(undefined);
      setNeedsReview(false);
      setWorkingAI(true);
      void request<InterpretResult>("/api/interpret", { requirement }, ai.signal, token)
        .catch(failedInterpretation)
        .then((result) => {
          if (activeAI.current !== ai) return;
          activeAI.current = undefined;
          setInterpret((previous) => keepAnswers ? mergeInterpretation(previous, result) : result);
          setWorkingAI(false);
        });
    }
    if (lean) {
      setWorkingLean(true);
      setVerify(undefined);
      void request<VerifyResult>("/api/verify", { variant: target }, lean.signal, token)
        .then((result) => result.variant === target ? result : failedVerification(target))
        .catch(() => failedVerification(target))
        .then((result) => {
          if (activeLean.current !== lean) return;
          activeLean.current = undefined;
          setVerify(result);
          setWorkingLean(false);
        });
    }
  }

  function edit(value: string) {
    cancel();
    setEditedRequirement(value);
    setNeedsReview(true);
    setInterpret(undefined);
    setPreviousOutput(undefined);
  }

  function reset() {
    cancel();
    setEditedRequirement(undefined);
    setNeedsReview(false);
    setVariant("before");
    setSample(false);
    setInterpret(undefined);
    setVerify(undefined);
    setPreviousOutput(undefined);
  }

  function changeLocale(target: Locale) {
    if (locale === target) return;
    if (editedRequirement === undefined && !sample && (interpret || workingAI)) {
      if (activeAI.current) cancelAI();
      setInterpret(undefined);
      setNeedsReview(true);
    }
    setLocale(target);
  }

  function showSample() {
    reset();
    setSample(true);
    setInterpret(sampleInterpretation);
    setVerify(sampleVerification("before"));
  }

  function switchVariant(target: Variant) {
    if (activeAI.current || activeLean.current || variant === target) return;
    if (verify) setPreviousOutput(verify);
    setVariant(target);
    if (sample) {
      setVerify(sampleVerification(target));
      return;
    }
    // Code changes keep the interpretation of the current requirement.
    void run(false, true, target);
  }

  function validate() {
    if (sample) {
      setSample(false);
      setPreviousOutput(undefined);
      setInterpret(undefined);
    }
    void run(true, true, variant);
  }

  const changed = new Set(previousOutput?.variant !== variant
    ? verify?.rows.filter((row) => {
      const before = previousOutput?.rows.find(({ id }) => id === row.id);
      return before?.allowed !== undefined && row.allowed !== undefined && before.allowed !== row.allowed;
    }).map(({ id }) => id)
    : []);

  return {
    requirement, variant, interpret, verify, workingAI, workingLean, needsReview, sample, changed,
    locale, changeLocale,
    busy: workingAI || workingLean,
    edit, reset, showSample, switchVariant, validate,
    retryAI: () => void run(true, false, variant, true),
    retryLean: () => void run(false, true, variant),
  };
}
