# 实现状态（相对 IMPLEMENTATION_PLAN / PRODUCT_UX）

更新：2026-07-24（本轮：飞书企业自建应用只读入库）

## 本轮补齐

- **飞书 IM**：企业自建应用 App ID/Secret → 钥匙串；显式授权；解析 `im.message.receive_v1` 事件 JSON → Case material；`tenant_access_token` 连通探测；设置页配置说明（长连接/权限/进群）；**明确自定义机器人 webhook 不能读群**
- 关联历史 prompt · 分享卡 PNG · Telegram · 图片 OCR 路径（此前）

## 已打通

- 路径 D 闭环；人物/项目/事情；Skill tools；⌘K / 捕获；你心目中的马哥；DMG arm64

## 仍后置 / 依赖用户侧

- 飞书：**企业管理员审批**权限、开放平台「长连接」需官方 SDK 常驻进程（本机 Rust 以 token 探测 + 事件 fixture 入库为主，非 Go/Python SDK 全量 WS 守护）
- Slack / 钉钉 / 企微生产接入
- 视觉模型全量 OCR；H5 短链 CDN；SQLite / 多设备
