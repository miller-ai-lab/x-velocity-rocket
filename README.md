# 🚀 X Velocity Rocket（新版 X 流速火箭）

适配 **2026 X 新版网页 UI（`x.com`）** 与旧版 / `pro.x.com` 的轻量级免费 Chrome / Edge 扩展：在每条推文右上角实时显示**每小时曝光流速**、**悬停收藏率卡片**与**右侧可折叠流速榜**，兼容 **XHunt**，纯本地运行、零外联追踪。

> **更多 Miller 开源与 AI 影视资源**：官网与免费资料库 [miliagent.com](https://miliagent.com) · 在线导演片场与 Agent 自习室 [studio.miliagent.com](https://studio.miliagent.com) · 关注公众号 **「Mi li的AI实验室」** 回复 `TVC` / `Agent` 免费进实战群领最新完整 Skill 包 · X [@TuyetloanP81840](https://x.com/TuyetloanP81840)

---

## 核心功能

- **实时每小时曝光流速徽章**：每条推文（含引用卡片）右上角按三档显示：
  - 🌱 常规：`< 1k/h`
  - 🚀 飙升：`1k ~ 10k/h`
  - 🔥 爆款：`≥ 10k/h`（阈值可在插件弹窗自定义）
- **适配 2026 X 新版 UI**：采用 `document_start` 双通道抓取（`api.x.com` & `x.com` GraphQL 原始数据 + 多语言 DOM 兜底 + Twitter 64 位 Snowflake ID 毫秒级精确时间戳），即使首页隐藏了浏览数图标或开启浏览器网页翻译仍可正常计算。
- **悬停创作者数据卡**：鼠标悬停在徽章上即可查看精确每小时流速、总曝光、总书签、**收藏率 %（≥ 1.0% 金色标星）**与总互动率。
- **书签数自动补全**：在时间线书签图标旁自动补全精确书签数。
- **右侧可折叠流速榜**：默认收起为极窄悬浮标签（不遮挡 XHunt），展开后按本页流速实时排序，点击条目自动定位跳转。
- **隐私与安全**：100% 纯本地运行，不读取 Cookie、不发外部请求、无试用限制。

---

## 30 秒安装（Chrome / Edge）

1. 前往右侧 **[Releases](https://github.com/miller-ai-lab/x-velocity-rocket/releases/latest)** 下载最新的 `.zip` 压缩包并解压（或直接 `Code -> Download ZIP`）。
2. 在浏览器地址栏打开 `chrome://extensions/`（Edge 打开 `edge://extensions/`），打开右上角 **「开发者模式」**。
3. 点击左上角 **「加载已解压的扩展程序」**，选中解压后的插件文件夹（包含 `manifest.json` 的那一层）。
4. 回到 `x.com` 按 `Cmd + Shift + R`（Windows 按 `Ctrl + Shift + R`）强刷页面即可生效。

---

## 协议

MIT License
