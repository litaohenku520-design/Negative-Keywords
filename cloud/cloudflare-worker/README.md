# Discover amzn 免费云端存储

此部署使用 Cloudflare Workers Free + D1 Free，不购买 VPS、不启用 R2，也不配置自有域名。Worker 提供 HTTPS API，D1 按店铺隔离保存同步文件。

## 免费额度与边界

- Workers Free：最多 100,000 次请求/天；超出后 Worker 请求会被拒绝。
- D1 Free：每个数据库最多 500 MB、每日 500 万行读取和 10 万行写入；免费额度达到上限时查询会失败，数据不会自动切换到付费计划。
- 本项目把单个文件限制在 10 MB、同步文件总量限制在 400 MB。文件以 1 MB 分块保存，支持大于 D1 单行 2 MB 的文件。
- 插件默认每 5 分钟同步一次。部署前应检查 Cloudflare Dashboard 显示的计划仍为 Workers Free；不要升级到 Workers Paid。

Cloudflare 的免费计划额度和限制可能变动。D1 超额时同步会报错并保留本地数据；恢复额度或降低同步量后可以继续。

## 首次部署

需要 Node.js 和一个 Cloudflare 账号。以下命令都在仓库的 `cloud/cloudflare-worker/` 目录执行：

```powershell
npm install
npx wrangler login
npm run db:create
npm run db:migrate
npx wrangler secret put DISCOVER_STORAGE_TOKEN
npm run deploy
```

创建令牌时，先在另一个 PowerShell 窗口运行下面命令生成随机值，再把它输入 `secret put` 的提示。不要把令牌写入 Git、Google Drive 备份或聊天：

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

部署完成后，Wrangler 会输出 Worker HTTPS 地址。回到仓库根目录，将该地址和同一个随机令牌写入本机 `.env`：

```dotenv
DISCOVER_CLOUD_URL=https://discover-amzn-storage.<account>.workers.dev
DISCOVER_CLOUD_TOKEN=<本机生成的随机令牌>
DISCOVER_CLOUD_SYNC_INTERVAL=300
```

`.env` 已加入 Git 忽略。重启 Discover amzn，在侧边栏点击“立即同步与备份”，查看连接状态和冲突计数。

## 存储实现

D1 按 `(store, module, path)` 隔离文件。每个文件存储内容 SHA-256、大小、更新时间和分块；上传通过 D1 事务校验旧版本后替换，避免两个设备并发写入时静默覆盖。插件发现双方修改同一文件时会保留冲突，不传播删除。

Worker 兼容 `shell/cloud_sync.py` 的接口：

- `GET /healthz`
- `GET /api/v1/stores`
- `GET /api/v1/stores/{store}/manifest`
- `GET /api/v1/stores/{store}/modules/{module}/files`
- `GET /api/v1/stores/{store}/modules/{module}/files/{path}`
- `PUT /api/v1/stores/{store}/modules/{module}/files/{path}`

Google Drive 中的 `Discover amzn 数据备份` 文件夹用于保存人工/阶段性完整快照；它不是实时同步端。GitHub 保存代码，不保存 `.env`、令牌或店铺经营数据。
