# Google Drive 实时文件同步后端

此目录提供一个免费的 Google Apps Script Web App。它在 Google 账号下运行同步 API，把 Discover amzn 的店铺数据文件直接保存到私有 Drive 文件夹 Discover amzn 实时同步。这不是 Cloud Run/Firebase，也不是关系型数据库；文件通过带版本校验的 API 同步，后台默认每 5 分钟轮询，侧栏按钮可立即同步。ZIP 快照仍单独保存在 Discover amzn 数据备份。

## 安全与免费额度

- Web App 以你的 Google 账号执行，只访问 Apps Script 创建的文件；OAuth 范围为 drive.file 和 script.external_request，不申请整个 Drive 的访问权。
- 同步口令放在 Apps Script Script Properties 与本机仓库根目录 .env；请求使用 POST JSON，不放入 URL。不要把口令写进代码、GitHub 或聊天。
- 每个同步文件上限 10 MiB，文件清单上限 8,000。Drive 账户存储空间耗尽或 Apps Script 配额达到上限时，同步会报错并保留本地文件，不会自动启用付费服务。
- Apps Script 面向个人账号的单次执行时限为 6 分钟；每日服务配额会因账号类型而异并可能调整。参见 [Apps Script 配额](https://developers.google.com/apps-script/guides/services/quotas)。
- drive.file 仅授权此脚本创建或打开的文件；Advanced Drive service 用单次 Drive API 更新请求写入文件内容和版本元数据。参见 [Apps Script Advanced Drive service](https://developers.google.com/apps-script/advanced/drive)。

## 首次部署

1. 打开 [Google Apps Script](https://script.google.com/home/start)，新建独立项目。把 Code.gs 的内容复制到编辑器的 Code.gs。
2. 在项目设置里启用“在编辑器中显示 appsscript.json”，把本目录中的 manifest 内容复制进去，保存。
3. 在项目设置的 Script Properties 页面新增 DISCOVER_SYNC_TOKEN。先在本机 PowerShell 执行本目录下的 configure-google-drive.ps1；它会生成 256 位令牌并显示一次。把它直接粘贴到 Script Properties；不要发送给任何人。
4. 在 Apps Script 函数列表选择 initializeDriveStorage 并运行一次，使用你的 Google 账号批准 Drive 权限。它会创建私有 Discover amzn 实时同步文件夹。
5. 选择“部署”→“新建部署”→“Web 应用”：执行身份选择“我”，访问权限选择“任何人”。将 /exec 部署 URL 粘贴回仍打开的 PowerShell 窗口；脚本会把 URL 和令牌写入仓库根目录被 Git 忽略的 .env。
6. 重启 Discover amzn，检查侧栏云同步状态，再点击“立即同步与备份”。确认成功后，可关闭 PowerShell 窗口。

如果组织账号不允许“任何人”访问 Web App，可改用个人 Google 账号，或继续使用 Cloudflare Worker 后端。不要为了启用服务添加付款方式或账单权限。

## 实现

API 兼容 shell/cloud_sync.py 使用的 stores、manifest、文件列表、文件读取与带 If-Match 版本条件的写入接口。文件按店铺/模块分层保存在 Drive；写入由 Script Lock 串行化并核验 SHA-256，发生并发冲突时返回 409，客户端保留两端原文件并显示冲突，不传播删除。

Web App 部署后，可在浏览器打开 /exec 验证返回的服务健康信息；业务 API 始终需要同步口令。

