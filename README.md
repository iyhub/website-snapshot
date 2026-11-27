# Website Screenshot

基于 SvelteKit 2、Svelte 5 和 Cloudflare Browser Run 的网页截图工具。支持全页截图、实时进度、图片下载和 favicon 提取。

## Cloudflare 部署

本分支部署到 Workers，使用 `BROWSER` 绑定运行 Playwright。图片直接返回客户端，不写入本地文件，也不需要 R2。截图及 favicon 回退使用的浏览器均在请求结束时关闭。

```sh
pnpm install
pnpm cf:types
pnpm check
pnpm exec wrangler login
pnpm exec wrangler secret put API_KEY
pnpm deploy
```

`pnpm deploy` 会先构建再发布。也可在 Cloudflare Workers Git 构建中配置构建命令 `pnpm build`、部署命令 `pnpm exec wrangler deploy`。使用已开通 Workers Paid 的账户，浏览器用量按该账户套餐计费。

配置位于 `wrangler.jsonc`，默认 Worker 名称为 `website-snapshot`。修改绑定后重新执行 `pnpm cf:types` 并提交生成的类型文件。

## 本地开发

```sh
pnpm install
pnpm cf:types
pnpm dev
```

Cloudflare adapter 的平台代理提供本地绑定。浏览器绑定未设置 `remote: true`，避免开发默认消耗远程浏览器额度；本地浏览器需要 Wrangler 支持及可用的 Chrome。若本机模拟不支持，可使用远程浏览器绑定验证，但会产生账户用量。不要将 `.dev.vars` 或账户凭据提交到仓库。

此分支不再支持原 Node/Docker 启动方式或本地代理环境变量。首页通过 API 返回图片；旧的写盘表单 action 已移除。

## API

- `GET /api/screenshot?url=https://example.com`：返回 PNG。
- `POST /api/screenshot`：JSON 参数，返回 PNG。
- `POST /api/screenshot/stream`：JSON 参数，返回 SSE，完成事件的 `imageData` 为 PNG data URL。
- `GET /api/favicon?url=https://example.com`：返回图标信息；添加 `raw=true` 返回图片。

截图参数：`url`、`fullpage`、`width`、`height`、`scale`、`wait`（毫秒）。视窗宽高限制为 320–2560，缩放为 1–2，额外等待最多 10 秒。

## 发布验证

运行 `pnpm check`、`pnpm build` 后，验证普通截图、全页截图、流式完成事件和 favicon 提取。使用无法访问的网址验证错误处理，并在 Browser Run 面板确认请求结束后会话已关闭。

公开截图接口会消耗浏览器额度；上线后根据访问量在 Cloudflare 配置限流，账户内其他项目共享套餐额度。字体和网络出口由托管浏览器决定，截图可能与本地 Chromium 有差异。

## API Key 鉴权

所有 `/api/*` 接口要求 `Authorization: Bearer <API_KEY>`，包括截图、流式截图与 favicon。缺少或错误的密钥返回 401，服务端未配置密钥返回 503，不会启动浏览器。API 响应禁止缓存。

线上通过 `pnpm exec wrangler secret put API_KEY` 设置一个随机密钥（建议 32 字节随机数的十六进制字符串）。不要使用 `PUBLIC_` 前缀，不要写入 `wrangler.jsonc`、源码或 URL。可使用密码管理器生成并保管密钥。轮换时再次执行同一命令。

本地在被 Git 忽略的 `.env` 中添加 `API_KEY`，重启开发服务器生效。网页手动输入密钥，仅保存在页面内存中，刷新后需要重新输入。已移除页面会话录制脚本。

```sh
curl -H "Authorization: Bearer $API_KEY" \
  'https://your-worker.workers.dev/api/screenshot?url=https://example.com' \
  --output screenshot.png
```

验证时分别检查：未配置密钥返回 503；未带密钥、错误密钥、仅在查询参数带密钥均返回 401；正确 Bearer 密钥可以使用三个 API。鉴权失败不应在 Browser Run 面板产生新会话。

密钥鉴权限制调用者，不限制持有密钥者的用量，也不能代替任务总超时或额度控制。
