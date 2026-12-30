# Chrome 网上应用店提审清单 / Chrome Web Store Submission Checklist

参考 Google 官方 `CHROMEWEBSTORE.md` 提审规范整理，供「豆瓣 AI 档案」v0.1.0 提交 Chrome Web Store 时逐项填写与核对。所有文案均以 `manifest.json` 与 `src/` 的实际行为为准。

## 1. 商店列表信息（Store Listing）

### 中文名称（Item name）

`豆瓣 AI 档案`

### 一句话简介（Short description，≤ 75 字符）

`把你的豆瓣电影和读书记录整理成一份文件，直接发给 GPT、Gemini、豆包、DeepSeek 等 AI，让它一秒懂你的品味。全程本地处理，不上传数据。`

### 详细描述（Detailed description）

```
每次问 AI「今晚看什么电影」，它只会推荐《肖申克的救赎》？手动把看过的片子、打过的分挨个打字告诉它又太累？

「豆瓣 AI 档案」帮你省掉这一步：把你在豆瓣记下的「看过 / 想看 / 读过 / 想读」，一键整理成一份完整又好读的档案文件。把它直接拖进 GPT、Gemini、豆包、DeepSeek 等 AI 对话框，AI 立刻就能像懂你的老朋友一样聊天。

用起来只要两步：
1. 填入你的豆瓣 ID 或主页链接，勾选想整理的内容，点击「开始生成」，下载一份完整档案文件（不丢记录、不截断）。
2. 把文件拖进你常用的 AI 对话框，再从内置的 5 个场景里选一句开场白复制发送，直接开聊：
   - 今晚看什么：结合你的喜好和避雷点，先从想看里挑，再推荐新片
   - 捞想看 / 想读：不往外找新作品，只帮你清理囤着的清单
   - 毒舌锐评：犀利又幽默地吐槽你的评分反差、偏食和囤片习惯
   - 年度总结版：随时生成一份属于你的书影音变化轨迹与关键词复盘
   - 深度自我探索：从反复喜欢的主题里，挖出值得诚实面对的 3 个问题

你可以放心使用：
- 不上传任何数据：所有整理和导出都在你自己的电脑里完成，没有后台服务器，不追踪、不打广告。
- 不碰账号安全：不需要填密码，不需要申请任何 AI 密钥，也绝不会帮你修改豆瓣上的任何标记或评论。
- 贴心防打扰：翻页会自动放慢节奏；遇到需要登录或验证时立刻停下并提醒你。
- 顺便支持备份：如果需要表格或原始数据备份，也可以在底部折叠区顺手下载。

使用小提示：
- 公开主页可以直接尝试读取；如果含有「仅自己可见」的记录，或中途弹出需要登录/验证的提示，先在当前 Chrome 登录豆瓣账号后重试即可。

隐私说明：https://github.com/Xmemo/DoubanTastePack/blob/main/PRIVACY.md
开源代码：https://github.com/Xmemo/DoubanTastePack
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
