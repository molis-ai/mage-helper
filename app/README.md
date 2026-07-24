# 马哥的馊主意

桌面端职场破事参谋（Tauri 2 + React）。路径 D：救个急 → 拆局 → 话术 → 跟进 → 沉淀 → 分享卡。

## 开发

```bash
cd app
npm install
npm run tauri dev
```

纯前端：

```bash
npm run dev
```

后端测试：

```bash
cd src-tauri && cargo test
```

数据目录：默认 `~/Library/Application Support/mage-helper/mage_data.json`（可用环境变量 `MAGE_HELPER_DATA_DIR` 覆盖）。

## 配置 MiniMax API Key

```bash
cd app
# 交互输入（不回显）
./scripts/set-minimax-key.sh

# 或一行传入（注意 shell 历史会记命令，更推荐交互）
./scripts/set-minimax-key.sh '你的Key'

# 国内端点
REGION=cn ./scripts/set-minimax-key.sh

# 指定模型
MODEL=MiniMax-M2 ./scripts/set-minimax-key.sh
```

脚本会写入 macOS 钥匙串（与 App 设置同一路径），并 curl 测连。然后在 App「设置」里选 **MiniMax** / **MiniMax 国内**。

## 导航

今天 · 救个急 · 事情 · 人物 · 项目 · 主意库 · 设置

首次启动会走生存环境三问（可跳过）。设置中配置 BYOK API Key；无 Key 时走本地离线拆局，不白屏。

## 分享 H5

见仓库根目录 `share-h5/` 静态落地页。
