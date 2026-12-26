#!/bin/sh
# 在独立目录内打包，不能复用上次构建的依赖。
set -eu
out="${1:?指定新目录}"
mkdir "$out"
cp cloudbaserc.json "$out/"
for fn in mageCases mageChatOcr mageSpeech; do
  dest="$out/cloudfunctions/$fn"
  mkdir -p "$dest"
  rsync -a --exclude '.bin/' --exclude '.package-lock.json' --exclude '*.map' --exclude '.DS_Store' \
    --exclude '.env*' --exclude '*.log' --exclude '*.pem' \
    --include 'ort.node.min.js' --include 'ort-wasm-simd-threaded.wasm' --include 'ort-wasm-simd-threaded.mjs' \
    --exclude 'onnxruntime-web/dist/*' --exclude 'onnxruntime-web/lib/' \
    --exclude '*_det_infer.onnx' --exclude '*_cls_infer.onnx' \
    "cloudfunctions/$fn/" "$dest/"
  (cd "$dest" && node -e 'require("./index.js")')
  du -sh "$dest"
done
test ! -e "$out/cloudfunctions/mageCases/node_modules/onnxruntime-web"
test ! -e "$out/cloudfunctions/mageCases/node_modules/@gutenye"
test -f "$out/cloudfunctions/mageChatOcr/node_modules/@gutenye/ocr-models/assets/ch_PP-OCRv4_rec_infer.onnx"
test -f "$out/cloudfunctions/mageChatOcr/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"
for file in node_modules/jpeg-js node_modules/pngjs chat-ocr.js chat-noise.js bubbles.js ocr.js; do
  test ! -e "$out/cloudfunctions/mageCases/$file"
done
node - "$out" <<'JS'
const { resolve } = require('node:path')
const assert = require('node:assert/strict')
const engine = require(resolve(process.argv[2], 'cloudfunctions/mageChatOcr/chat-ocr.js'))
const sample = require('node:fs').readFileSync('tests/fixtures/unread.png', 'base64')
process.exitCode = 1
engine.recognizeChat(sample).then(({ rows }) => {
  assert.deepEqual(rows.map(row => row.text), ['21', '99', '1234'])
  console.log('PASS: inference from packaged mageChatOcr')
  process.exitCode = 0
}).catch(error => console.error(error))
JS
