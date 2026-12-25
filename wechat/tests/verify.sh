#!/bin/sh
# 所有网络接口都用测试替身，识图回归使用虚构样图和本地模型。
set -eu
cd "$(dirname "$0")/.."
node setup.cjs
for suite in ai-default demo performance chat-ocr ocr-transport cloud-chat flash-vision; do
  echo "== $suite =="
  node "tests/$suite.cjs"
done
