#!/usr/bin/env sh
set -eu
repo=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
core=${CONCLAVE_CORE_DIR:-${CONCLAVE_CORE:-"$repo/../Conclave"}}
exec node "$core/server/scripts/build-folder-modules.mjs" "$repo" "$@"
