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

type ActiveRequest = { id: number; controller: AbortController };

async function localToken(signal: AbortSignal): Promise<string> {
  const response = await fetch("/api/check", { signal });
  if (!response.ok) throw new Error("Local token request failed");
  const { token } = await response.json();
  return token;
}

async function request<T>(route: string, body: object, signal: AbortSignal, token: Promise<string>): Promise<T> {
  const response = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ProofLens-Token": await token },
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
  const sequence = useRef(0);
  const active = useRef<ActiveRequest | undefined>(undefined);

  useEffect(() => () => active.current?.controller.abort(), []);

  function cancel() {
    sequence.current += 1;
    active.current?.controller.abort();
    active.current = undefined;
    setWorkingAI(false);
    setWorkingLean(false);
  }

  async function run(runAI: boolean, runLean: boolean, target: Variant, keepAnswers = false) {
    if (active.current || (runAI && requirement.trim() === "")) return;
    const id = ++sequence.current;
    const controller = new AbortController();
    active.current = { id, controller };
    const jobs: Promise<void>[] = [];
    const token = localToken(controller.signal);

    if (runAI) {
      if (!keepAnswers) setInterpret(undefined);
      setNeedsReview(false);
      setWorkingAI(true);
      jobs.push(request<InterpretResult>("/api/interpret", { requirement }, controller.signal, token)
        .catch(failedInterpretation)
        .then((result) => {
          if (sequence.current !== id) return;
          setInterpret((previous) => keepAnswers ? mergeInterpretation(previous, result) : result);
          setWorkingAI(false);
        }));
    }
    if (runLean) {
      setWorkingLean(true);
      setVerify(undefined);
      jobs.push(request<VerifyResult>("/api/verify", { variant: target }, controller.signal, token)
        .then((result) => result.variant === target ? result : failedVerification(target))
        .catch(() => failedVerification(target))
        .then((result) => {
          if (sequence.current !== id) return;
          setVerify(result);
          setWorkingLean(false);
        }));
    }
    await Promise.all(jobs);
    if (active.current?.id === id) active.current = undefined;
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
      if (workingAI) cancel();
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
    if (active.current || variant === target) return;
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
