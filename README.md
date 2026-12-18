# ProofLens

> **Does the proof actually guarantee what the user asked for?**

🥈 **2nd place at the OpenAI Hackathon (December 16, 2026).**

ProofLens puts three views of a requirement side by side on one screen:

- how the **OpenAI Decisions API** interprets a natural-language requirement,
- what a **Lean 4** function actually returns, and
- what has been **proven in Lean 4** (the fixed theorem `ci_required`).

It enumerates all 8 combinations of three boolean inputs (CI passed, admin approved, hotfix), compares the AI's interpretation with the Lean output row by row, and highlights mismatches. Reviewers can pick a mismatching input, apply a fix, and see exactly which rows changed.

## Run locally

Requirements: Node.js 24+ and [Elan](https://github.com/leanprover/elan) (Lean 4 toolchain manager). The Lean version is pinned in [lean-toolchain](lean-toolchain).

```sh
lean --version
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Live decisions require the `OPENAI_API_KEY` environment variable on the server. Set it in your shell or in `.env.local` (see [.env.example](.env.example)).

## Verify your own rule

The [rule workspace](http://127.0.0.1:3000/rules) runs Lean locally. Open the deployment or feature flag example, edit the rule, and compare the cases and proofs. Upload and download use the [rule file schema](schema/rule.schema.json).

Use the CLI with Node.js 24+ and the pinned Lean toolchain in the default Elan home, `~/.elan`. Verification runs offline after setup.

```sh
elan toolchain install leanprover/lean4:v4.37.0
./bin/prooflens init feature.json
./bin/prooflens check feature.json
./bin/prooflens check feature.json --json
```

The exit code is `0` when the candidate passes, `1` when there are unresolved cases or properties, and `2` when input or execution fails.

See the [trusted pull request workflow](docs/trusted-pr-ci.md) to verify rule files in CI.

## Demo

1. Select **Verify** with the default requirement.
2. Open **Mismatches 2** to inspect `s_001` and `s_011`. Both are emergency hotfixes with failed CI.
3. Select **Apply fix**. ProofLens reuses the policy decisions and reruns Lean.
4. Open **CI must pass** to inspect the theorem and its proof status.

The agreement rate uses whichever decisions the live API returns. Select **Show sample** for an offline walkthrough. Use the **日本語** toggle in the top-right corner to switch the UI to Japanese.

| Expected for the default requirement | Before fix | After fix |
|---|---:|---:|
| Rows matching the requirement | 6 / 8 (75%) | 8 / 8 (100%) |
| Requirement denies, implementation allows | 2 | 0 |
| Requirement allows, implementation denies | 0 | 0 |
| Theorem `ci_required` | Counterexample | Proven |

## Tech stack

- Next.js 16, React 19, Tailwind CSS 4
- OpenAI Decisions API
- Lean 4
- Vitest (unit) and Playwright (E2E)

## Testing

```sh
npm run typecheck
npm run test:coverage
npx playwright install --only-shell chromium
npm run test:e2e
npm run build
```

The browser acceptance tests stub Decisions API responses and check the Lean execution and proof.

## Docs

- [Open-source tool specification proposal (Japanese)](docs/SPEC.md)
- [Hackathon functional specification (Japanese)](docs/ProofLens-Functional-Spec-v1.0.md)
- [Pitch deck](docs/ProofLens-Pitch-EN.html)
