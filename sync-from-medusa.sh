#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source_dir="$repo_dir/../medusajs-andyswatches/apps/backend"
target_dir="$repo_dir/code"
mode="${1:-sync}"

if [[ "$mode" != sync && "$mode" != check ]]; then
  echo "Usage: $0 [sync|check]" >&2
  exit 2
fi
if [[ ! -d "$source_dir/src" || ! -d "$target_dir" ]]; then
  echo "Backend source or overlay directory is missing" >&2
  exit 1
fi

changed=0
while IFS= read -r -d '' target; do
  relative="${target#"$target_dir"/}"
  case "$relative" in
    medusa-config.ts|instrumentation.ts) source="$source_dir/$relative" ;;
    *) source="$source_dir/src/$relative" ;;
  esac
  if [[ ! -f "$source" ]]; then
    echo "Missing source for $relative" >&2
    changed=1
    continue
  fi
  if ! cmp -s "$source" "$target"; then
    echo "Different: $relative"
    changed=1
    if [[ "$mode" = sync ]]; then
      cp "$source" "$target"
    fi
  fi
done < <(find "$target_dir" -type f ! -name '.DS_Store' -print0)

if [[ "$mode" = check && "$changed" -ne 0 ]]; then
  exit 1
fi
if [[ "$mode" = sync ]]; then
  echo "Overlay files synced from Medusa backend."
fi
