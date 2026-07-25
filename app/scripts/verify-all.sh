#!/usr/bin/env bash
# 统一工程门禁：cargo test --lib · npm build · pure check-*.mjs
# 用法：从 app/ 目录 `npm run verify` 或 `bash scripts/verify-all.sh`
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "=== [1/3] cargo test --lib ==="
(
  cd src-tauri
  cargo test --lib
)

echo "=== [2/3] npm run build (tsc + vite) ==="
npm run build

echo "=== [3/3] pure check-*.mjs ==="
shopt -s nullglob
for s in scripts/check-*.mjs; do
  echo "--- $s ---"
  node "$s"
done

echo "=== verify-all OK ==="
