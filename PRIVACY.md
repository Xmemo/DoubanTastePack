# 隐私政策 / Privacy Policy

## 中文

「豆瓣 AI 档案」（DoubanTastePack）是开源、零依赖的 Chrome Manifest V3 扩展。

- **零服务器、零遥测**：没有后端服务器，不收集、不记录、不上传任何用户数据；无遥测、无广告追踪、无第三方上传、无外部 CDN 或第三方代码。
- **纯本地处理**：解析、统计、摘要、推荐 Prompt 与 Markdown / JSON / CSV 文件全部在浏览器本地的扩展标签页中生成；仅当用户主动点击「复制」或下载时，才把结果复制到剪贴板或保存到本地文件。
- **只读豆瓣请求**：仅在用户点击「开始抓取并生成品味包」后，向 `https://*.douban.com/*` 发起只读 `GET` 请求，用于读取豆瓣电影与读书的「看过 / 想看 / 读过 / 想读」清单页。每次请求前由 `assertDoubanRequestUrl()` 校验 HTTPS 与豆瓣域名，并使用 `redirect: "manual"` 阻止跟随跳转；不发送 POST/PUT/DELETE，不调用豆瓣写接口或 CSRF 写操作，不向任何其他站点发请求。
- **关于登录态**：`credentials: "include"` 仅使浏览器在上述已授权的豆瓣只读 GET 请求中自动附带既有会话 Cookie，以便读取用户本人可见的标记记录；扩展本身不读取、不访问 `chrome.cookies` / `document.cookie`，不导出任何 Cookie 或凭据，也不修改豆瓣账号或任何标记。

### 权限用途

| 权限 | 用途 |
| --- | --- |
| `storage` | 仅用于浏览器本地偏好 / 本地状态；不保存凭据、不保存抓取记录、不与外部同步，也不上传。 |
| `downloads` | 仅用于让用户主动将生成的 Markdown / JSON / CSV 档案保存到本地文件；不读取或管理用户已有的下载记录。当前版本通过扩展页内的下载链接触发浏览器保存。 |
| `host_permissions: https://*.douban.com/*` | 仅用于向豆瓣发起上述只读 GET，分页读取用户本人可见的标记清单；不覆盖其他域名，也不用于任何写操作。 |

### 联系与反馈

开源仓库：<https://github.com/Xmemo/DoubanTastePack>
问题反馈与隐私咨询：<https://github.com/Xmemo/DoubanTastePack/issues>

## English

**Douban AI Archive (豆瓣 AI 档案)** is an open-source, zero-dependency Chrome Manifest V3 extension.

- **No servers, no telemetry**: There is no backend. The extension does not collect, log, or transmit user data to the developer or any third party; no telemetry, ad tracking, third-party uploads, external CDNs, or third-party code.
- **Processed locally**: Parsing, counts, summaries, recommendation prompts, and Markdown / JSON / CSV files are generated entirely inside the local extension tab. Results leave the browser only when you explicitly click Copy or save a downloaded file.
- **Read-only Douban requests**: Only after you start a crawl does the extension send read-only `GET` requests to `https://*.douban.com/*` to read your Douban movie and book lists (watched / want to watch / read / want to read). Every request is checked by `assertDoubanRequestUrl()` for HTTPS and a `douban.com` host, with `redirect: "manual"` to block redirects. There are no POST/PUT/DELETE calls, no Douban write endpoints, no CSRF write tokens, and no requests to any other site.
- **Sign-in state**: `credentials: "include"` only lets the browser attach your existing Douban session cookies to those authorized read-only GET requests so your own marked lists are visible. The extension never reads or accesses `chrome.cookies` / `document.cookie`, never exports cookies or credentials, and never modifies your Douban account or records.

### Permissions explained

| Permission | Purpose |
| --- | --- |
| `storage` | Local browser preferences / state only; no credentials, no scraped records, no external sync, no uploads. |
| `downloads` | Lets you save the generated Markdown / JSON / CSV archive to local files on demand; it does not read or manage existing downloads. The current version triggers browser downloads via links in the extension page. |
| `host_permissions: https://*.douban.com/*` | Read-only GET requests to Douban to paginate through your own marked lists; no other hosts and no write operations. |

### Contact & feedback

Source code: <https://github.com/Xmemo/DoubanTastePack>
Issues & privacy questions: <https://github.com/Xmemo/DoubanTastePack/issues>
