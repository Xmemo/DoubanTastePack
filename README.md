# 豆瓣 AI 档案

Chrome Manifest V3 扩展：将浏览器中本地可见的豆瓣「电影 + 读书」标记记录（看过 / 想看 / 读过 / 想读）打包为省 token 的 AI 品味档案包（Markdown 摘要 + 完整 JSON + 兼容 CSV + 开箱即用推荐 Prompt）。

开源仓库：<https://github.com/Xmemo/DoubanTastePack> · 问题反馈：<https://github.com/Xmemo/DoubanTastePack/issues>

## 文档索引

- [PRIVACY.md](PRIVACY.md)：中英双语隐私政策（零服务器、零遥测、权限用途与联系方式）
- [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md)：Chrome 网上应用店提审清单（商店文案、单一用途声明、权限理由、隐私问卷、审核说明与视觉素材表）

## 功能概览

- 独立标签页运行（`app.html`），不受 MV3 Service Worker 休眠或弹窗关闭影响。
- 单并发顺序分页抓取四类清单，页间随机间隔默认 2–4 秒（硬下限 1 秒），遇到登录墙、安全验证或 302 / 401 / 403 / 429 立即停止当前清单且不重试。
- 如实统计 `expected_count` / `parsed_count` / `missing_count` 与 `complete`，差额与告警写入导出文件；取消时保留局部数据并标注不完整。
- 本地生成 4 项交付物：一键复制的「推荐 Prompt + 品味摘要」、`douban-taste-summary.md`、`douban-records.json`、`douban-records.csv`；支持手动排除「已看过 / 已读过但未在豆瓣标记」的作品。
- 纯原生 ES Modules，零第三方依赖、零框架、零 CDN。

## 目录结构

- `manifest.json`：MV3 最小权限清单（含 `icons` 与 `action.default_icon`）
- `icons/`：扩展图标（16 / 48 / 128 PNG）
- `app.html` + `src/ui/`：独立标签页 UI 与豆瓣域白名单守卫
- `src/core/`：解析器、顺序分页抓取调度器、摘要/JSON/CSV/Prompt 生成器
- `src/background/service-worker.mjs`：点击工具栏图标打开 `app.html`
- `scripts/build.mjs`：零依赖构建与 ZIP 打包
- `scripts/audit-manifest.mjs`：静态权限 / 隐私安全审计
- `tests/`、`tests/fixtures/`：单元测试与合成脱敏 HTML 样本

## 本地加载安装

环境要求：Node.js >= 20，无需安装任何依赖包。

1. 构建干净的扩展目录与商店包：

   ```bash
   npm run build
   ```

   - `dist/`：仅包含 `manifest.json`、`app.html`、`src/`、`icons/`，可直接用于 Chrome「加载已解压的扩展程序」。
   - `release/douban-taste-pack.zip`：Chrome 网上应用店上传包，`manifest.json` 位于 ZIP 根目录，不含测试与开发脚本。

2. 在 Chrome 中打开 `chrome://extensions/`，开启右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本仓库的 `dist/` 目录。
4. 在浏览器右上角固定该扩展；点击工具栏图标会打开独立的「豆瓣 AI 档案」标签页。
5. 修改 `src/` 或 `manifest.json` 后，重新运行 `npm run build`，回到 `chrome://extensions/` 点击「重新加载」即可。

## 使用步骤

1. 在同一个 Chrome 配置文件中登录豆瓣网页（只读抓取需要浏览器自身的登录态，扩展不读取或导出 Cookie）。
2. 点击扩展工具栏图标，打开「豆瓣 AI 档案」独立标签页。
3. 填写「豆瓣用户主页 / 用户 ID」：支持纯用户 ID、用户主页链接或 `mode=list` 清单页链接；仅接受 `https://` 且主机为 `douban.com` 及其子域。
4. 勾选要抓取的清单：电影·看过、电影·想看、读书·读过、读书·想读（可全选 / 全不选）。
5. 设置页间随机请求间隔（秒），默认 2–4 秒，硬下限 1 秒；若遇到限流或安全验证，可调大到 4–8 秒。
6. 可选：填写「手动排除已看 / 已读清单」，每行一项或用逗号、顿号、分号分隔，这些标题会写入排除清单、摘要与推荐 Prompt。
7. 点击「开始抓取并生成品味包」，观察各清单进度与告警；可随时「取消抓取」（保留局部数据并标注不完整）。
8. 完成后查看统计与完整性，点击「复制『推荐 Prompt + 品味摘要』」或下载 `douban-taste-summary.md`、`douban-records.json`、`douban-records.csv`。若显示 `complete=false`，请先按告警排查登录状态、风控与差额，不要把不完整档案当作完整数据使用。

## 隐私与安全边界

- **全本地处理**：解析、统计、摘要与文件生成全部在浏览器当前标签页完成；零服务器、零遥测、零广告追踪、零第三方上传、零外部 CDN。
- **严格只读**：所有请求仅为 `GET`，仅发往 `https://*.douban.com/*`；请求前由 `assertDoubanRequestUrl()` 校验 HTTPS 与豆瓣域，并采用 `redirect: "manual"` 拦截跳转，不包含任何豆瓣写接口、表单提交、POST/PUT/DELETE 或 CSRF 写操作。
- **最小权限**：`manifest.json` 不申请任何 Chrome API 权限（`permissions: []`），仅声明 `https://*.douban.com/*` 主机权限；不申请 `<all_urls>`、`storage`、`downloads`、`cookies`、`tabs`、`history`、`webRequest` 等权限，不注入内容脚本，不暴露 `web_accessible_resources`。
- **关于登录态的说明**：`credentials: "include"` 仅让浏览器在向已授权的 `douban.com` 发起只读 GET 时自动附带既有会话 Cookie；扩展本身不读取、不访问 `chrome.cookies` / `document.cookie`、不导出任何 Cookie 或凭据。
- **代码安全约束**：无 `eval` / `new Function` 等动态代码执行，无非豆瓣外部请求域名，无非本地模块导入。
- **样本脱敏**：仓库与测试中严禁包含任何真实豆瓣账号 ID、真实导出记录或 Cookie；`tests/fixtures/` 仅包含合成脱敏样本。

### 构建与静态安全审计

```bash
npm test                      # 运行单元与脱敏夹具测试
npm run build                 # 生成 dist/ 与 release/douban-taste-pack.zip
npm run audit:manifest        # 静态审计 dist/manifest.json 与 dist/ 全部源码
```

`scripts/audit-manifest.mjs` 会强校验：无 `<all_urls>`、无 `cookies` 权限或 Cookie 读取、无非 `douban.com` / 非 HTTPS 主机权限或请求域名、无 `eval` / `new Function`、无非 GET 请求与豆瓣写接口调用、无非本地模块导入与缺失文件。任一违规即非零退出，可在提交商店或发布前作为门禁运行（完整校验命令：`npm run build && node scripts/audit-manifest.mjs && npm test`）。

## Chrome 网上应用店提交与审核文案要点

### 提交包检查

- 使用 `npm run build` 生成 `release/douban-taste-pack.zip`，确认 ZIP 根目录直接包含 `manifest.json`、`app.html`、`src/`、`icons/`，不含 `tests/`、`scripts/`、`package.json`、`README.md` 或任何真实用户数据。完整提审文案与视觉素材表见 [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md)，隐私政策见 [PRIVACY.md](PRIVACY.md)。
- 上传前运行 `npm run build && node scripts/audit-manifest.mjs && npm test`，确保全部通过。
- 商店列表建议：类别「效率 / Productivity」，语言 `zh-CN`（可附英文描述），明确说明扩展只在本地运行、需要登录豆瓣才能读取个人标记记录。

### 单一用途与权限说明（可直接填审核表单）

- **单一用途**：将用户本人可见的豆瓣电影 / 书籍标记清单打包为本地 AI 推荐档案，仅此一项用途，不含广告、推广或无关功能。
- **权限说明**：
  - `host_permissions: https://*.douban.com/*` — 仅用于向豆瓣自身发起只读 GET，分页读取用户已标记的公开清单页，不向任何其他站点发请求。
  - `permissions: []` — 不申请任何 Chrome API 权限；档案导出通过扩展页内的下载链接直接触发浏览器保存，无需 `downloads` 或 `storage` 权限。
  - 不申请 `cookies` 权限，不读取 Cookie；登录态仅由浏览器在同源 GET 时自动附带。
- **数据处理与隐私声明**：扩展不收集、不记录、不传输任何用户数据到开发者或第三方服务器；所有解析与生成均在用户设备本地完成；用户主动点击复制或下载后才导出文件；不修改豆瓣账号或任何标记记录；不用于广告、分析或画像追踪。建议在商店隐私说明中逐条写明上述内容，并提供静态审计脚本作为可核查证据。
- **审核演示提示**：审核员需在 Chrome 中登录豆瓣账号，点击工具栏图标打开独立标签页，输入合成示例用户 ID（如 `sample-user`）或审核自有账号，勾选清单并以默认 2–4 秒间隔抓取；若出现登录墙、安全验证或限流告警，属豆瓣侧风控，调大请求间隔并稍后重试即可。请不要向审核 Packet 提供真实账号密码或真实导出数据。

### 商店描述参考（中 / 英）

> 中文：「豆瓣 AI 档案」在浏览器本地把你的豆瓣「看过 / 想看 / 读过 / 想读」标记清单整理成省 token 的 AI 档案：Markdown 摘要、完整 JSON / CSV 与可直接使用的场景开场白和推荐 Prompt。只读访问 `*.douban.com`，不上传、不追踪、不修改账号，不含第三方代码或广告。

> English: Douban AI Archive (豆瓣 AI 档案) turns your Douban movie and book ratings/wishlists into a token-efficient local AI archive (Markdown summary, JSON/CSV exports, and ready-to-use scenario openers and recommendation prompts). Read-only access to `*.douban.com` only — no uploads, no telemetry, no account changes, no third-party code or ads.

## 本地开发与测试

- 运行单测：`npm test`
- 构建扩展与商店包：`npm run build`
- 静态安全审计：`npm run audit:manifest`
- 完整验证：`npm run build && node scripts/audit-manifest.mjs && npm test`
