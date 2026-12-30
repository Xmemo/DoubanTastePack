# Chrome 网上应用店提审清单 / Chrome Web Store Submission Checklist

参考 Google 官方 `CHROMEWEBSTORE.md` 提审规范整理，供「豆瓣 AI 档案」v0.1.0 提交 Chrome Web Store 时逐项填写与核对。所有文案均以 `manifest.json` 与 `src/` 的实际行为为准。

## 1. 商店列表信息（Store Listing）

### 中文名称（Item name）

`豆瓣 AI 档案`

### 一句话简介（Short description，≤ 75 字符）

`在浏览器本地把豆瓣电影与读书标记打包为 AI 档案，含 Markdown、JSON、CSV 与推荐 Prompt；只读豆瓣、不上传数据。`

### 详细描述（Detailed description）

```
「豆瓣 AI 档案」是一款开源、零依赖的 Chrome 扩展，帮助你在浏览器本地把豆瓣「看过 / 想看 / 读过 / 想读」的电影与读书标记，整理成省 token 的 AI 品味档案。

主要功能：
- 独立标签页运行，不受 Service Worker 休眠或弹窗关闭影响；单并发顺序分页抓取四类清单，页间随机间隔默认 2–4 秒（硬下限 1 秒），遇登录墙、安全验证或限流即停止且不重试。
- 如实统计 expected_count / parsed_count / missing_count 与 complete，差额与告警一并写入导出文件；取消时保留局部数据并标注不完整。
- 本地生成 4 项交付物：一键复制的「推荐 Prompt + 品味摘要」、douban-taste-summary.md、douban-records.json、douban-records.csv，并支持手动排除未标记但已看 / 已读的作品。
- 纯原生 ES Modules，零第三方依赖、零框架、零 CDN。

隐私与安全：
- 全程在浏览器本地处理，零服务器、零遥测、零广告追踪、零第三方上传；不收集或传输任何用户数据给开发者。
- 仅向 https://*.douban.com/* 发起用户主动触发的只读 GET 请求，校验 HTTPS 与豆瓣域名并拦截跳转；不调用写接口、不读写 Cookie、不修改账号或标记。
- 仅在用户主动点击复制或下载时才导出结果；权限仅声明 storage、downloads 与 https://*.douban.com/*。
- 完整隐私政策：https://github.com/Xmemo/DoubanTastePack/blob/main/PRIVACY.md
- 开源仓库与源码审计：https://github.com/Xmemo/DoubanTastePack

使用提示：在 Chrome 中登录豆瓣网页后，点击工具栏图标打开独立标签页，输入豆瓣用户主页 / 用户 ID，勾选清单并开始抓取。
```

### 分类与语言

- 类别（Category）：`效率 / Productivity`
- 商店语言：`zh-CN`（可附英文摘要与描述；隐私政策提供中英双语）
- 隐私政策 URL（Privacy policy URL）：`https://github.com/Xmemo/DoubanTastePack/blob/main/PRIVACY.md`
- 最低 Chrome 版本：Manifest V3 兼容版本（无需额外声明）

## 2. 单一用途声明（Single Purpose Statement）

> 「豆瓣 AI 档案」的唯一用途是：在用户浏览器本地，将用户本人可见的豆瓣电影与读书标记清单（看过 / 想看 / 读过 / 想读）打包为可直接用于 AI 工具的本地品味档案（Markdown 摘要、完整 JSON / CSV 与推荐 Prompt）。不包含广告、推广、跨站数据采集、账号管理或其他无关功能；不对豆瓣账号或任何标记记录做写操作。

## 3. 权限申请理由（Justifications for Permissions）

在 Web Store 开发者后台的「Permissions Justification」中逐项填写：

| 清单声明 | 用途与必要性 |
| --- | --- |
| `storage` | 仅用于浏览器本地偏好 / 本地状态；不保存凭据、不保存抓取记录、不与外部同步、不上传，是本地界面状态所需的最小存储声明。 |
| `downloads` | 仅用于让用户主动把生成的 `douban-taste-summary.md`、`douban-records.json`、`douban-records.csv` 保存到本地文件；不读取或管理用户已有下载记录。当前版本通过扩展页内下载链接触发浏览器保存。 |
| `host_permissions: https://*.douban.com/*` | 核心功能必需：仅当用户点击开始抓取后，向豆瓣发起只读 `GET` 请求，分页读取用户本人可见的电影 / 读书标记清单页。请求前由 `assertDoubanRequestUrl()` 校验 HTTPS 与豆瓣域名，`redirect: "manual"` 阻止跟随跳转；不含任何其他域名，不含写接口或 POST/PUT/DELETE。 |

补充说明：

- 不申请 `<all_urls>`、`cookies`、`tabs`、`history`、`webRequest` 等权限；不注入内容脚本（`content_scripts`），不暴露 `web_accessible_resources`，不声明 `externally_connectable`。
- `credentials: "include"` 仅让浏览器对上述已授权的豆瓣同源只读 GET 自动附带既有会话 Cookie；扩展不读取、不访问 `chrome.cookies` / `document.cookie`，也不导出 Cookie 或凭据。

## 4. Privacy Practices 数据收集问卷勾选建议

在开发者后台「Privacy practices」中：

- **Does your extension collect or transmit user data?** → 勾选 **No / 不收集或传输用户数据**（This item does not collect or transmit user data）。
- **Data categories / Purposes / Third-party transfer / Sale of data** → 均不勾选（无个人通信、用户活动、标识符、位置或财务数据；无分析、个性化、广告用途；不向第三方传输或出售数据）。
- **隐私政策链接** → 仍建议填写 `https://github.com/Xmemo/DoubanTastePack/blob/main/PRIVACY.md`，以透明说明只读豆瓣 GET、登录态与权限边界。
- **说明口径**：扩展只在用户点击后向 `https://*.douban.com/*` 发起只读 GET 以读取用户自己的豆瓣页面，不将页面内容或导出结果回传给开发者或任何第三方服务器；因此不属于向扩展方收集或传输用户数据。

## 5. 审校人员测试说明（Reviewer Notes）

> 无需提供测试账号密码，也请勿在审核 Packet 中提交真实账号或真实导出数据。
>
> 1. 通过 Chrome「加载已解压的扩展程序」加载构建产物 `dist/`，或安装审核包 `release/douban-taste-pack.zip`；点击工具栏「豆瓣 AI 档案」图标打开独立标签页。
> 2. **免登实测公开主页**：可直接输入公开的豆瓣用户主页 / 用户 ID（或合成示例 ID，如 `sample-user`）尝试读取公开清单；部分清单或字段仅在登录后可见。
> 3. **登录豆瓣后实测个人标记**：在同一 Chrome 配置文件中登录豆瓣网页，再输入自己的用户主页 / 用户 ID，勾选「电影·看过、电影·想看、读书·读过、读书·想读」，使用默认 2–4 秒间隔点击「开始抓取并生成品味包」。
> 4. 完成后核对 `expected_count` / `parsed_count` / `missing_count` / `complete`，点击「复制『推荐 Prompt + 品味摘要』」或下载 `douban-taste-summary.md`、`douban-records.json`、`douban-records.csv`；随时可「取消抓取」（保留局部数据并标注不完整）。
> 5. 若出现登录墙、安全验证、302 / 401 / 403 / 429 或 `complete=false`，属豆瓣侧风控或登录态问题，扩展会立即停止当前清单且不重试；可调大页间间隔（如 4–8 秒）并稍后重试，这不是扩展功能故障。
> 6. 只读审计：`npm run build && node scripts/audit-manifest.mjs && npm test` 可在源码仓库运行，静态校验无任何非豆瓣外链、非 GET 请求、Cookie 读取或动态代码执行。

## 6. 视觉素材路径表（Visual Assets）

| 用途 | 规格 | 仓库路径 |
| --- | --- | --- |
| 扩展图标 16 / 48 / 128 | PNG，分别 16×16 / 48×48 / 128×128 | `icons/icon-16.png`、`icons/icon-48.png`、`icons/icon-128.png` |
| 商店图标 / 主视觉截图 1 | 1280×800 截图，展示主界面与两步导出 | `store-assets/01-hero-main.png` |
| 截图 2 | 1280×800 截图，展示两步导出流程 | `store-assets/02-two-step-export.png` |
| 截图 3 | 1280×800 截图，展示深度场景与推荐 Prompt | `store-assets/03-deep-scenarios.png` |
| 截图 4 | 1280×800 截图，展示纯本地隐私边界 | `store-assets/04-privacy-local.png` |
| 宣传图（Promo tile） | 440×280 PNG | `store-assets/promo-440x280.png` |

`manifest.json` 已声明 `icons` 与 `action.default_icon`（16 / 48 / 128 均指向 `icons/icon-*.png`），`scripts/build.mjs` 会将 `icons/` 复制到 `dist/icons/` 并一并打入 `release/douban-taste-pack.zip`。商店截图与宣传图仅用于开发者后台上传，不进入扩展包。

## 7. 提交前自检（Preflight）

- [ ] `npm run build && node scripts/audit-manifest.mjs && npm test` 全部退出码为 0。
- [ ] `release/douban-taste-pack.zip` 根目录包含 `manifest.json`、`app.html`、`src/`、`icons/`，不含 `tests/`、`scripts/`、`store-assets/`、`package.json`、`README.md` 或真实用户数据。
- [ ] `manifest.json` 的 `permissions` 仅为 `storage`、`downloads`，`host_permissions` 仅为 `https://*.douban.com/*`，与审核表单逐项对应。
- [ ] 已填写中文名称、一句话简介、详细描述、开源地址、隐私政策 URL、Single Purpose Statement、权限理由、Privacy Practices 问卷与 Reviewer Notes。
- [ ] 已上传 `icons/icon-128.png`、`store-assets/01-hero-main.png` ~ `04-privacy-local.png` 与 `store-assets/promo-440x280.png`。
