#!/usr/bin/env bash
# Does this branch need a native rebuild, or is the installed dev client enough?
#   rn-native-changed.sh [base=origin/main]
# Prints JS_ONLY (just start Metro + open the app), or NATIVE: <files> (rebuild).
set -euo pipefail
base="${1:-origin/main}"
files=$(git diff --name-only "$base"...HEAD | grep -E '^(ios|android|plugins|patches)/|^(package\.json|yarn\.lock|bun\.lock|app\.json|app\.config\.ts|eas\.json)$' || true)
if [ -z "$files" ]; then echo JS_ONLY; else echo "NATIVE: $(echo $files)"; fi
