#!/usr/bin/env bash
# 把 MiniMax API Key 写入「马哥的馊主意」系统钥匙串，并可选测连。
#
# 用法：
#   ./scripts/set-minimax-key.sh
#   ./scripts/set-minimax-key.sh 'sk-...'
#   MINIMAX_API_KEY='sk-...' ./scripts/set-minimax-key.sh
#   REGION=cn ./scripts/set-minimax-key.sh 'sk-...'     # 国内端点
#   MODEL=MiniMax-M2 ./scripts/set-minimax-key.sh
#   SKIP_TEST=1 ./scripts/set-minimax-key.sh 'sk-...'  # 只存不测
#
# 钥匙串：service=mage-helper，account=minimax | minimax-cn
# 与 Tauri secrets.rs 一致，App 设置页会显示「已保存」。

set -euo pipefail

REGION="${REGION:-cn}"   # cn | global — 默认国内
MODEL="${MODEL:-MiniMax-M3}"
SKIP_TEST="${SKIP_TEST:-0}"

if [[ "$REGION" == "global" || "$REGION" == "intl" ]]; then
  PROVIDER_ID="minimax"
  BASE_URL="https://api.minimax.io/v1"
  LABEL="MiniMax 国际"
else
  PROVIDER_ID="minimax-cn"
  BASE_URL="https://api.minimaxi.com/v1"
  LABEL="MiniMax 国内"
fi

SERVICE="mage-helper"
KEY="${1:-${MINIMAX_API_KEY:-}}"

if [[ -z "$KEY" ]]; then
  echo "把 MiniMax API Key 配进「马哥的馊主意」钥匙串（$LABEL）"
  echo "端点: $BASE_URL"
  echo "模型: $MODEL"
  echo ""
  # 静默输入，不进 shell history
  read -r -s -p "粘贴 API Key（输入不可见）: " KEY
  echo ""
fi

KEY="$(printf '%s' "$KEY" | tr -d '\r\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"

if [[ -z "$KEY" ]]; then
  echo "错误：Key 为空" >&2
  exit 1
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "当前脚本用 macOS Keychain（security）。非 macOS 请在 App「设置」里粘贴 Key。" >&2
  exit 1
fi

# 测连（OpenAI 兼容 /chat/completions）
test_key() {
  local tmp
  tmp="$(mktemp)"
  local code
  # M3 默认 thinking 会吃掉短 max_tokens；测连关 thinking + 给够 token
  code="$(
    curl -sS -o "$tmp" -w '%{http_code}' \
      --connect-timeout 15 --max-time 60 \
      -X POST "${BASE_URL}/chat/completions" \
      -H "Authorization: Bearer ${KEY}" \
      -H "Content-Type: application/json" \
      -d "$(printf '%s' "{\"model\":\"${MODEL}\",\"messages\":[{\"role\":\"user\",\"content\":\"只回复两个字母：OK\"}],\"max_tokens\":64,\"max_completion_tokens\":64,\"temperature\":0,\"thinking\":{\"type\":\"disabled\"}}")"
  )" || true

  echo "HTTP $code"
  if [[ "$code" != "200" ]]; then
    echo "响应："
    head -c 800 "$tmp" || true
    echo ""
    rm -f "$tmp"
    return 1
  fi
  # 简单确认有 content
  if ! grep -q 'content' "$tmp" 2>/dev/null; then
    echo "警告：200 但响应里没看到 content，请人工确认："
    head -c 400 "$tmp"
    echo ""
  else
    echo "测连成功 ✓ 模型=$MODEL"
  fi
  rm -f "$tmp"
  return 0
}

if [[ "$SKIP_TEST" != "1" ]]; then
  echo "→ 测连 $LABEL ($BASE_URL) …"
  if ! test_key; then
    echo ""
    echo "测连失败。常见原因："
    echo "  · Key 无效/过期"
    echo "  · 国际/国内端点选错：试 REGION=cn 或 REGION=global"
    echo "  · 模型名不对：试 MODEL=MiniMax-M2 或控制台里的模型 ID"
    echo ""
    read -r -p "仍要写入钥匙串？[y/N] " ans
    case "${ans:-}" in
      y|Y|yes|YES) ;;
      *) echo "已取消，未写入。"; exit 2 ;;
    esac
  fi
else
  echo "→ SKIP_TEST=1，跳过测连"
fi

# 写入 / 更新 Keychain
# -A：允许任意 App（含 Tauri）读取；勿只用 -T security，否则桌面端读不到 Key
security delete-generic-password -s "$SERVICE" -a "$PROVIDER_ID" >/dev/null 2>&1 || true
security add-generic-password \
  -s "$SERVICE" \
  -a "$PROVIDER_ID" \
  -w "$KEY" \
  -A \
  -U

echo ""
echo "已写入钥匙串："
echo "  service = $SERVICE"
echo "  account = $PROVIDER_ID  ($LABEL)"
echo ""
echo "下一步："
echo "  1. 启动 App：cd app && npm run tauri dev"
echo "  2. 打开「设置 · BYOK」→ 选择「$LABEL」"
echo "  3. 应显示已保存；可点「测试」再确认"
echo ""
echo "前端默认 provider 可在设置里切到 $PROVIDER_ID。"
echo "若列表还没有 MiniMax：请重新编译/启动一次桌面端（已加进 provider 预设）。"
