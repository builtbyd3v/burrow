#!/usr/bin/env bash
# Takes the one-time JIT runner config from the environment and runs exactly one job. The runner deregisters itself
# after the job (ephemeral JIT config).
# The job can read this config. The unset only keeps BURROW_JIT out of the env the job steps inherit: PID 1 still holds it.
# Hiding it is not possible here: the runner takes it only as --jitconfig or ACTIONS_RUNNER_INPUT_JITCONFIG (both show
# in /proc to the job's user) and writes the credentials inside it to files that same user owns.
set -euo pipefail
jit="${BURROW_JIT:-}"
unset BURROW_JIT
[ -n "$jit" ] || { echo "burrow-runner: no JIT config" >&2; exit 2; }
cd /home/runner/actions-runner
exec ./run.sh --jitconfig "$jit"
