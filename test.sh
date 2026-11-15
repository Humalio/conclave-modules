#!/usr/bin/env sh
set -eu
if [ "${1:-}" = full ]; then shift; fi
repo=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
core=${CONCLAVE_CORE_DIR:-${CONCLAVE_CORE:-"$repo/../Conclave"}}
exec node "$core/server/scripts/test-folder-modules.mjs" "$repo" "$@"
