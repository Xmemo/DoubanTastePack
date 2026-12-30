# DoubanTastePack

Chrome Manifest V3 扩展：将浏览器中本地可见的豆瓣「电影 + 读书」标记记录（看过 / 想看 / 读过 / 想读）打包为省 token 的 AI 品味档案包（Markdown 摘要 + 完整 JSON + 兼容 CSV + 开箱即用推荐 Prompt）。

## 隐私与安全边界
- 全本地浏览器内运行，零服务器、零遥测、零第三方上传。
- 严格只读，不包含任何豆瓣账号写操作。
- 仅申请 `https://*.douban.com/*` 与最小必要权限，不申请 `<all_urls>` 或 `cookies` 权限。
- 仓库与测试中严禁包含任何真实豆瓣账号 ID、真实导出记录或 Cookie；`tests/fixtures/` 仅包含合成脱敏样本。

## 本地开发与测试
- 环境要求：Node.js >= 20（纯原生 ES Modules，无重型构建依赖）
- 运行单测：`npm test`
