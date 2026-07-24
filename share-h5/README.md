# 分享卡 H5 落地页

静态页，无需构建。

## 本地预览

```bash
npx --yes serve share-h5 -p 4177
# 打开 http://localhost:4177
```

## URL 参数

- `?s=` 或 `?payload=`：分享卡 JSON，或 base64url 编码的 JSON  
  字段：`{ "sit", "think", "sol" }`

示例：

```
index.html?s={"sit":"情景","think":"思路","sol":"方案"}
```

## CTA

- 「打开桌面 · 救个急」→ `mage-helper://rescue` 深链（未安装则无效，文案引导安装）
- 「设置引导」可跳，说明桌面三步试水与 BYOK
