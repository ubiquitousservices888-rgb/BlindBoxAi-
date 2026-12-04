#!/usr/bin/env bash
set -euo pipefail

fixture="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)/tests/fixtures/buffer-native-draft-ledger.sql"
test -s "$fixture"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/home"
cd "$work"

# Same pinned CLI used by the existing Edge Function deployment workflow.
# Empty environment and private HOME: no production token, linked project or credentials.
cli() {
  env -i PATH="$PATH" HOME="$work/home" CI=true npm_config_cache="$work/cache" \
    npx --yes supabase@2.117.0 "$@"
}
cli --version
cli migration new --help
cli migration new buffer_native_draft_claims
shopt -s nullglob
files=(supabase/migrations/*_buffer_native_draft_claims.sql)
[[ ${#files[@]} -eq 1 ]]
file="${files[0]}"
name="${file##*/}"
[[ "$name" =~ ^[0-9]{14}_buffer_native_draft_claims\.sql$ ]]
[[ -f "$file" && ! -L "$file" && ! -s "$file" ]]
cp -- "$fixture" "$file"
cmp -- "$fixture" "$file"
printf 'NATIVE_LEDGER_MIGRATION_FILE=%s\n' "$name"
printf 'NATIVE_LEDGER_MIGRATION_SHA256=%s\n' "$(sha256sum "$file" | cut -d ' ' -f 1)"
