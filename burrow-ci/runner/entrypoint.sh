#!/usr/bin/env bash
# Takes the one-time JIT runner config from the environment and drops it from the env the job steps inherit,
# then runs exactly one job. The runner deregisters itself after the job (ephemeral JIT config).
set -euo pipefail
jit="${BURROW_JIT:-}"
unset BURROW_JIT
[ -n "$jit" ] || { echo "burrow-runner: no JIT config" >&2; exit 2; }
cd /home/runner/actions-runner
exec ./run.sh --jitconfig "$jit"
