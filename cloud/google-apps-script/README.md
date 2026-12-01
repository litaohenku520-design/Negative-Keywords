# Google Drive 异步报告备份

此目录提供免费的 Google Apps Script Web App。插件把否词报告压缩后，放入后台队列镜像到你的 Google Drive。导入和分类不等待 Drive 响应；主 HTTP 云服务器仍保持独立配置和同步。

## 安全与额度

- Web App 以你的 Google 账号执行，只访问 Apps Script 创建的文件；OAuth 范围为 `drive.file` 和 `script.external_request`。
- 同步令牌只保存在 Apps Script Script Properties 和本机被 Git 忽略的 `.env`，不要发到聊天或提交到 GitHub。
- 每个 Drive 文件最多 10 MiB。报告超过限制时，本地与主服务器副本仍保留，Drive 状态会显示失败原因。
- Apps Script 有每日配额和单次执行时间限制；触达限制时不会自动启用付费服务。

## 首次部署

1. 打开 [Google Apps Script](https://script.google.com/home/start)，新建项目，把本目录的 `Code.gs` 和 `appsscript.json` 内容复制进去并保存。
2. 在本机 PowerShell 运行 `cloud/google-apps-script/configure-google-drive.ps1`，复制脚本显示的一次性令牌；保持 PowerShell 窗口打开等待 Web App URL。
3. 将令牌粘贴到 Apps Script 的 Script Properties，属性名为 `DISCOVER_SYNC_TOKEN`；在函数列表运行 `initializeDriveStorage()`，按提示批准 Drive 权限并创建私有数据目录。
4. 把 Web App 部署为“以我身份执行、任何人可访问”，然后把部署的 `/exec` 地址粘贴回 PowerShell。
5. 脚本只写入 `.env` 的 `DISCOVER_DRIVE_BACKUP_URL` 和 `DISCOVER_DRIVE_BACKUP_TOKEN`，不会替换现有主云服务器地址。重启 Discover amzn 后，侧栏会分别显示服务器和 Drive 状态。

如果账号不允许部署为“任何人可访问”，需要使用允许部署的 Google 账号。不要为了启用服务添加付款方式或账单权限。

## 报告同步方式

否词助手先将报告保存到浏览器 IndexedDB，再异步写入插件本地压缩文件。主云服务器和 Drive 各自后台同步该快照。Drive 会把同一店铺、站点的最新结果保存在 `neg-keyword/reports/{站点}/latest.json.gz`，报告短时间内连续更新时会合并为一次上传。版本冲突会刷新版本后重试。

Web App 使用版本校验、SHA-256 校验及 Apps Script Lock，拒绝损坏或过期写入。它不保存 API 密钥或店铺登录凭据。
