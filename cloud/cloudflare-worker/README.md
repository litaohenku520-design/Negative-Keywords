# Discover amzn 免费云端存储

此部署使用 Cloudflare Workers Free + D1 Free，不购买 VPS、不启用 R2，也不配置自有域名。Worker 提供 HTTPS API，D1 按店铺隔离保存同步文件。

## 免费额度与边界

- Workers Free：最多 100,000 次请求/天；超出后 Worker 请求会被拒绝。
- D1 Free：每个数据库最多 500 MB、每日 500 万行读取和 10 万行写入；免费额度达到上限时查询会失败，数据不会自动切换到付费计划。
- 本项目把单个文件限制在 10 MB、同步文件总量限制在 400 MB。文件以 1 MB 分块保存，支持大于 D1 单行 2 MB 的文件。
- 插件默认每 5 分钟同步一次。部署前应检查 Cloudflare Dashboard 显示的计划仍为 Workers Free；不要升级到 Workers Paid。

Cloudflare 的免费计划额度和限制可能变动。D1 超额时同步会报错并保留本地数据；恢复额度或降低同步量后可以继续。

## 首次部署

需要 Node.js 和一个 Cloudflare 账号。为了避免 Wrangler 默认 OAuth 申请的宽权限，本部署使用短期、限定账户的 API Token：在 [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) 创建一个有效期较短的自定义令牌，只授予目标账户的 `Workers Scripts Edit` 和 `D1 Write`，不要勾选账单权限。随后在仓库的 `cloud/cloudflare-worker/` 目录运行：

```powershell
.\deploy-free.ps1
```

脚本会在本机安全提示输入账户 ID 和 API Token（Token 使用隐藏输入，不写入磁盘），自动创建 D1、执行迁移、部署 Worker、生成 256 位同步密钥，并把 Worker 地址与同步密钥写入仓库根目录 `.env`。脚本不会显示密钥；`.env`、Cloudflare Worker Token 和账号专属 D1 ID 都不会提交到 GitHub，D1 部署配置保存在被 Git 忽略的 `wrangler.deploy.jsonc`。

部署完成后重启 Discover amzn，在侧边栏点击“立即同步与备份”，查看连接状态和冲突计数。部署后可以在 Cloudflare 控制台撤销临时 API Token；Worker 的存储密钥保留在 Cloudflare Secret 中。

## 存储实现

D1 按 `(store, module, path)` 隔离文件。每个文件存储内容 SHA-256、大小、更新时间和分块；上传通过 D1 事务校验旧版本后替换，避免两个设备并发写入时静默覆盖。插件发现双方修改同一文件时会保留冲突，不传播删除。

Worker 兼容 `shell/cloud_sync.py` 的接口：

- `GET /healthz`
- `GET /api/v1/stores`
- `GET /api/v1/stores/{store}/manifest`
- `GET /api/v1/stores/{store}/modules/{module}/files`
- `GET /api/v1/stores/{store}/modules/{module}/files/{path}`
- `PUT /api/v1/stores/{store}/modules/{module}/files/{path}`

如果要把实时同步数据直接存进 Google Drive，可改用 [../google-apps-script/](../google-apps-script/README.md) 中的 Apps Script 后端。Google Drive 的 Discover amzn 数据备份文件夹继续保存人工/阶段性 ZIP 快照。GitHub 保存代码，不保存 .env、令牌或店铺经营数据。


