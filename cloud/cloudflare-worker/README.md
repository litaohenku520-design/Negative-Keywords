# Discover amzn 免费云存储

这个方案使用 Cloudflare Workers Free + R2 Standard 免费额度，不需要购买 VPS、配置 SSH 或自有域名。Worker 会得到免费的 `workers.dev` HTTPS 地址，R2 持久保存店铺数据。

## 当前免费额度和保护

- Workers Free：最多 100,000 次请求/天。插件默认每 5 分钟轮询一次，并按店铺一次获取全部模块清单；用户也可以在侧边栏手动立即同步。
- R2 Standard 免费额度：10 GB-month 存储、每月 100 万次 Class A 和 1,000 万次 Class B 操作，公网流量免费。
- 本 Worker 将单个文件限制为 25 MB、专用桶总量限制为 8 GB。超出限制时停止写入；R2 操作量超过免费额度仍可能收费，请在 Cloudflare 账单页设置通知并只使用专用桶。

## 首次部署

1. 注册或登录 Cloudflare，打开 `cloud/cloudflare-worker/`。
2. 安装 Node.js 后执行 `npm install` 和 `npx wrangler login`。
3. 创建 R2 桶：`npx wrangler r2 bucket create discover-amzn-data`。
4. 在 PowerShell 生成 64 位随机令牌：`node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`。执行 `npx wrangler secret put DISCOVER_STORAGE_TOKEN`，在提示时粘贴令牌。不要把令牌提交到 GitHub 或发到聊天中。
5. 部署：`npx wrangler deploy`。命令会输出类似 `https://discover-amzn-storage.<account>.workers.dev` 的 HTTPS 地址。
6. 在 Discover amzn 仓库根目录 `.env` 设置：

   ```dotenv
   DISCOVER_CLOUD_URL=https://discover-amzn-storage.<account>.workers.dev
   DISCOVER_CLOUD_TOKEN=<与 Worker Secret 相同的令牌>
   DISCOVER_CLOUD_SYNC_INTERVAL=300
   ```

7. 重启 Discover amzn，在侧边栏点击“立即同步与备份”，确认状态显示已连接并且冲突数为 0。

`.env` 文件已被 Git 忽略。可以在 Cloudflare Dashboard 的 R2 桶页面查看存储使用量；Worker 会把单个专用桶限制在 8 GB，但 R2 操作量超过免费额度仍可能产生费用。R2 首次启用需要 Cloudflare 账号完成订阅开通流程；Cloudflare 可能要求账单资料/付款方式，即使你只打算使用免费额度。

## 同步 API

接口兼容 Discover amzn 的 `shell/cloud_sync.py`：

- `GET /healthz`
- `GET /api/v1/stores`
- `GET /api/v1/stores/{store}/manifest`
- `GET /api/v1/stores/{store}/modules/{module}/files`
- `GET /api/v1/stores/{store}/modules/{module}/files/{path}`
- `PUT /api/v1/stores/{store}/modules/{module}/files/{path}`，要求 `If-Match` 和 `X-Discover-Content-SHA256`。

R2 的 ETag 条件写入可避免并发覆盖。插件发现两端同时修改同一文件时会保留冲突，不会自动覆盖或传播删除。
