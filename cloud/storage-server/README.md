# Discover amzn 云端数据服务

单机 Docker Compose 文件存储服务，按 `店铺 / 模块 / 相对文件路径` 保存 JSON、报表和上传文件。它提供 SHA-256 版本号、原子写入与 `If-Match` 乐观并发检查；客户端不会自动覆盖冲突文件，也不会传播删除。

## 部署

1. 准备 Ubuntu 22.04/24.04 VPS、域名，并把域名 A 记录指向服务器公网 IPv4。开放 TCP 22、80、443。
2. 在服务器安装 Docker Engine 和 Compose Plugin，将 `cloud/storage-server/` 目录复制到服务器。
3. 在该目录复制 `.env.example` 为 `.env`，设置 `DISCOVER_STORAGE_DOMAIN=storage.example.com`。可在服务器终端运行 `openssl rand -hex 32` 生成 `DISCOVER_STORAGE_TOKEN`，同一个值只放在服务器 `.env` 与使用端本地 `.env`，不要提交 GitHub，也不要发到聊天里。
4. 在该目录执行 `docker compose up -d --build`。验证 `https://域名/healthz` 返回 `{"status":"ok"}`。
5. 在 Discover amzn 根目录 `.env` 设置 `DISCOVER_CLOUD_URL=https://域名`、`DISCOVER_CLOUD_TOKEN=同一随机令牌`。重启插件后，从侧栏云朵状态查看同步情况。

`compose.yaml` 不把未加密的存储端口暴露到公网；Caddy 为 HTTPS 自动申请与续期证书。数据保存在 Docker 持久卷 `discover_storage`。请另行定期备份该卷；Google Drive 备份仍要求客户端登录 gdrive CLI。

## API

- `GET /healthz`：健康检查。
- `GET /api/v1/stores/{store}/manifest`：一次列出该店铺各模块的文件及版本，供低频同步轮询使用。
- `GET /api/v1/stores/{store}/modules/{module}/files`：列出单个模块的文件及版本，兼容旧客户端。
- `GET /api/v1/stores/{store}/modules/{module}/files/{path}`：读取文件，版本在 ETag。
- `PUT /api/v1/stores/{store}/modules/{module}/files/{path}`：写入文件，必须带 `If-Match: "sha256:..."`；新文件用 `If-Match: "0"`。版本不一致返回 409。

所有 API 请求须带 `Authorization: Bearer <token>`。默认单文件上限 100 MB。

## Amazon / 赛狐接口预留

后端按店铺预留了三个独立连接器：Amazon SP-API（订单、库存、报告）、Amazon Ads API（广告活动与广告报告）和赛狐 Open API（库存销售、补货与货件）。Amazon SP-API 与 Amazon Ads API 使用不同授权流程和权限，不能共用一个连接器。具体数据范围仍以账号授权和平台权限为准。

- `GET /api/v1/stores/{store}/integrations`：返回当前店铺各连接器状态和接入前置条件；不会返回或读取任何密钥。
- `POST /api/v1/stores/{store}/integrations/{provider}/sync`：预留同步入口。当前返回 `501 CONNECTOR_NOT_IMPLEMENTED`，并明确 `externalRequestMade: false`。
- `provider` 为 `amazon-sp-api`、`amazon-ads-api` 或 `saihu-open-api`。这两个接口都使用现有 Bearer Token。

目前仅完成路由与连接器注册骨架，没有发出 Amazon 或赛狐请求，也没有配置或保存 API 凭证。后续凭证应使用服务器端、按店铺隔离的密钥存储；不要放进插件前端、GitHub 或公开的同步文件。赛狐侧还需要开通 API 账号、确认官方接口地址和字段文档，并将 VPS 公网 IP 加入白名单。Amazon 侧要分别完成 SP-API / Ads API 授权和所需权限审核。

官方接入参考：[Amazon SP-API onboarding](https://developer-docs.amazon.com/sp-api/docs/onboarding-overview)、[Amazon Ads API OAuth 授权](https://advertising.amazon.com/API/docs/en-us/guides/account-management/authorization/authorization-grants)、[赛狐 ERP Open API 账号说明](https://www.sellfox.cn/help/features/connect-feishu)。
