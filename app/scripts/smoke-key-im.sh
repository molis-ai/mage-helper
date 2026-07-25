#!/usr/bin/env bash
# 本机真 Key + 真 IM 烟测（调 shipped smoke_key_im / 钥匙串 + 最小 LLM / IM tick）
# 无凭证时诚实 SKIP；有凭证时真实出站。
# 用法：./scripts/smoke-key-im.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/src-tauri"
echo "=== smoke_key_im $(date -u +%Y-%m-%dT%H:%M:%SZ) ==="
# 不设置 FORCE_OFFLINE，以便真 Key 可测；单测用 FORCE_OFFLINE=1
cargo run --quiet --bin smoke_key_im 2>&1
echo "=== smoke_key_im done exit=$? ==="
