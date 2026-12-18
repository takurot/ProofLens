#!/usr/bin/env bash
# Run from the trusted checkout after staging the rule blobs and installing Lean.
set -euo pipefail

toolchain=leanprover--lean4---v4.37.0
lean_path="$1/toolchains/$toolchain"
node_image=docker.io/library/node:24.15.0-bookworm-slim@sha256:152aceace5c03e2597988763165ee33e3fd3633636db0fc983cd2e126b02cfde
tool_dir="$RUNNER_TEMP/prooflens-tool"
mkdir -p "$tool_dir/lib" "$tool_dir/examples"
cp -R bin package.json "$tool_dir"
cp -R lib/core "$tool_dir/lib"
cp examples/feature.json "$tool_dir/examples"
cp .github/scripts/test_trusted_sandbox.cjs "$tool_dir"
docker pull --platform linux/amd64 "$node_image"

sandbox() {
  local directory=$1
  shift
  docker run --rm --pull never --platform linux/amd64 --network none --read-only \
    --user node --cap-drop ALL --security-opt no-new-privileges \
    --pids-limit 128 --memory 2g --cpus 2 \
    --tmpfs /tmp:rw,nosuid,nodev,noexec,size=64m,mode=1777 \
    --mount "type=bind,src=$tool_dir,dst=/tool,readonly" \
    --mount "type=bind,src=$RUNNER_TEMP/pr-rules,dst=/rules,readonly" \
    --mount "type=bind,src=$lean_path,dst=/home/node/.elan/toolchains/$toolchain,readonly" \
    --workdir "$directory" --entrypoint /usr/bin/env "$node_image" \
    -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/home/node TMPDIR=/tmp UV_USE_IO_URING=0 "$@"
}

PROOFLENS_CI_CANARY=host-only sandbox /tmp node /tool/test_trusted_sandbox.cjs
sandbox /tmp /tool/bin/prooflens check /tool/examples/feature.json --json > "$RUNNER_TEMP/prooflens-first.json"
sandbox /home/node /tool/bin/prooflens check /tool/examples/feature.json --json > "$RUNNER_TEMP/prooflens-second.json"
cmp "$RUNNER_TEMP/prooflens-first.json" "$RUNNER_TEMP/prooflens-second.json"

status=0
for rule in /rules/examples/deploy.json /rules/examples/feature.json; do
  code=0
  sandbox /tmp /tool/bin/prooflens check "$rule" --json >/dev/null || code=$?
  if (( code > 2 )); then code=2; fi
  printf '%s exited %d\n' "$rule" "$code"
  if (( code > status )); then status=$code; fi
done
exit "$status"
