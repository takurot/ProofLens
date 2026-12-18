# Verify pull request rules in GitHub Actions

The [Trusted ProofLens rules workflow](../.github/workflows/trusted-rules.yml) checks
`examples/deploy.json` and `examples/feature.json` from each pull request to `main`
using the CLI from the pull request's exact base commit. The workflow takes
effect once it and the CLI are on `main`. GitHub skips the job until it reports
branch protection or rulesets for `main`. Review changes to the workflow,
extractor, CLI, and tool installation as changes to the verifier.

## Repository settings

ProofLens protects `main` and requires **Typecheck, coverage, build and E2E**
before merging. That job includes the offline verifier. The separate **Trusted
ProofLens rules** workflow runs against the protected base. Check its result
alongside the required check before merging rules changes.

The repository Actions policy permits `pull_request_target` for
`.github/workflows/trusted-rules.yml`. If you adapt the workflow, scope the
event policy to that file. Confirm both a passing rule and a mismatched rule
from pull request events after changing the settings. The job log records the
verifier and rule commit IDs along with each rule's exit code.
[GitHub Actions event policy documentation](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)

## Verification process

For this public repository, the workflow fetches the PR's Git objects
anonymously into a separate bare repository and verifies the commit against the
event's head SHA. The extractor resolves each allowlisted path one Git tree
entry at a time. Parent entries must be trees, and the final entry must be a
non-executable regular blob. The extractor rejects missing files, symlinks,
Git links, directories at a file path, and blobs over 64 KiB with exit 2. It
checks the blob size before reading its contents.

The verifier runs as the image's unprivileged user in a network-isolated
container. Its mounts contain only the staged JSON files, the trusted CLI
and its sources, and the pinned Lean 4.37.0 toolchain. The container runs with
read-only mounts and root filesystem, a writable temporary filesystem,
and a minimal environment. The workflow installs tools before starting
the container. The sandbox tests check its environment, network interface,
and mounts, then compare JSON results from two working directories.

Exit 0 means both rules passed. Exit 1 means at least one rule has a
mismatch, unresolved case, or failed proof. Exit 2 means input rejection
or a verifier error and takes precedence over exit 1. The job reports
the statuses and keeps PR rule reports out of the workflow log.

To adapt this example, update `RULE_PATHS` in
[trusted_rules.py](../.github/scripts/trusted_rules.py) and the corresponding paths
in [check_trusted_rules.sh](../.github/scripts/check_trusted_rules.sh) and
[test_trusted_sandbox.cjs](../.github/scripts/test_trusted_sandbox.cjs) on the
protected branch. The paths are repository-relative and fixed by the
maintainer. In a private repository, the fetch step would need read-only
authentication scoped to fetching the Git objects.

Run the Git extractor tests with `python3 -B .github/scripts/test_trusted_rules.py`.
