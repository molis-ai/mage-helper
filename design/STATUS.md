# 实现状态（相对 IMPLEMENTATION_PLAN / PRODUCT_UX）

更新：2026-07-25（本机日历可写 · delete JXA IIFE · OAuth 连接引导 · 统一 verify）

## 本轮补齐

- **本机日历可写**：`local` 源 create/update/delete 走 JXA→Calendar.app；TCC/沙箱拒绝时诚实错误（`classify_write_failure` / `MAGE_CALENDAR_FORCE_NO_LOCAL_WRITE`）；能力位 `can_create/update/delete=true`
- **delete JXA 合法 return**：`build_delete_event_script` 整段包在 IIFE 内（避免 osascript 顶层 `return` SyntaxError）；单测断言函数包裹 + Node 合成命中路径 ok 载荷
- **云日历 OAuth 导向连接**：设置 → 打开授权页（Google Playground / Graph Explorer / 飞书开放平台）+ 分步说明 + 粘贴 token（飞书必填真实 calendar_id）；状态无凭证不装已连接
- **工程门禁**：`app/scripts/verify-all.sh` · `npm run verify` · `.github/workflows/ci.yml`
- 此前：多源日历 UI、fixture CRUD、路径 D、LLM 上下文、手输模型、关系图、IM、OCR、分享

## 仍后置

钉钉/企微日历 · 浏览器 loopback 完整 OAuth 客户端（当前为官方授权页 + 粘贴 token）· CalDAV · 多源冲突合并 · 分享 CDN 短链
