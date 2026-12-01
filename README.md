# Discover amzn — 全能亚马逊运营工作台

基于 Antigravity Plugin + MCP App 架构打造的亚马逊运营集成平台。应用代码由 GitHub 管理；店铺规则、运营数据、报表与配置由远程存储按店铺隔离同步；Google Drive 用于可恢复的异步备份。

## v3.0 标准化数据底座（建设中）

- 库存销售分析上传报告后，会在后台单队列写入当前店铺的 `stores/<store_id>/analytics.db`；页面可查看入库状态和最新报表概览。已有报告可在页面点“导入当前报告”补录。入库不阻塞现有库存计算和 Excel 导出。
- `shell/data_core/` 提供 Excel/CSV 表头识别、来源追踪、幂等导入、店铺隔离 SQLite，以及可选的店铺收件箱监听。具体命令和当前支持的报表类型见 [数据底座说明](shell/data_core/README.md)。
- 分析库是可重建缓存，不写入 GitHub；当前不会自动同步到 Drive 或主云服务器。原始上传报告仍按现有云同步规则处理。概览按**最新已导入文件的报表日期**计算，不等同实时 API 数据。
- 统一跨模块数据总线、赛狐 ERP API、Amazon Ads/SP-API 和写回功能尚未接入，不能据此认为 v3.0 已完成。
- 已定义来源无关的 `BaseConnector` 批次契约，API 适配器今后可把标准记录写入同一分析表；当前尚无赛狐或 Amazon 的在线拉取器。

## 仓库目录结构
- `shell/`：Discover amzn 总控容器（`mcp_server.py`、`sub_mcp_bridge.py`、`git_sync.py` 与统一侧边栏前端 `shell/ui/`）
- `tools/`：每个工具独立目录与各自数据目录：
  - `tools/ops-planner/`：运营计划（默认主页面，数据位于 `server/data/planner_data.json`）
  - `tools/neg-keyword/`：否词助手（引擎 + 独立规则库 `rules_config.json` 与分店铺 `stores/`）
  - `tools/ad-scout/`：广告数据汇总
  - `tools/weekly-planner/`：周广告复盘优化（数据位于 `server/data/`）
  - `tools/sales-hub/`：销售采购与补货（数据位于 `server/data/`）
  - `tools/erp-workbench/`：库存销售分析（数据位于 `server/data/`）
  - `tools/product-hub/`：产品库
  - `tools/xydc-asin-analyzer/`：西柚竞品分析（数据位于 `server/data/`）
- `skills/` & `rules/`：Agent 技能规范与安全红线

## ROAS 配置持久化与同步
- Discover amzn 的 ROAS 预设、内置模板覆盖、最近配置和判定模板按店铺保存在 `tools/erp-workbench/server/data/roas/stores/`。
- 自动保存会写入当前店铺目录并由云同步服务传输；手动“备份”还会保留可恢复的 JSON 快照。
- ROAS 上传目录和 Excel 导出目录不纳入 Git，避免把原始广告数据推送到仓库。

## 云端数据同步
- 否词助手报告采用三副本流程：导入结果先写入浏览器 IndexedDB；压缩后的报告随后异步写入插件本地 `tools/neg-keyword/stores/{店铺}/reports/{站点}/latest.json.gz`，再由主云同步服务推送到服务器；Google Drive 单独在后台队列中保存同一份压缩报告快照。用户操作不等待服务器或 Drive 返回。
- Google Drive 免费备份方案位于 [cloud/google-apps-script/](cloud/google-apps-script/README.md)：Apps Script 把否词报告保存到 Google Drive 的“Discover amzn 实时同步”目录。它与主 HTTP 云服务器并行配置，不替换服务器。报告连续更新时会合并排队，默认静默 8 秒后上传；并发写入会检查版本后重试。
- 配置 Drive 报告备份时，部署 Apps Script Web App 并运行 `cloud/google-apps-script/configure-google-drive.ps1`，按提示在 Apps Script 中设置私有令牌、授权 Drive 并粘贴部署 URL。设置会写入被 Git 忽略的 `.env` 中 `DISCOVER_DRIVE_BACKUP_URL` 和 `DISCOVER_DRIVE_BACKUP_TOKEN`，保留现有 `DISCOVER_CLOUD_URL` / `DISCOVER_CLOUD_TOKEN` 不变。单个压缩报告仍受 Apps Script 10 MiB 文件限制；即使 Drive 未配置或暂时离线，本地和主服务器副本也保留。
- Cloudflare 免费方案位于 [cloud/cloudflare-worker/](cloud/cloudflare-worker/README.md)：Workers Free + D1 Free 承载主同步 API 和数据，不使用 R2 或付费 VPS。单文件上限 10 MB、同步数据上限 400 MB；免费日额度达到上限时请求会停止，不会自动转入付费计划。
- 如需自有 Linux 服务器，可用 [`cloud/storage-server/`](cloud/storage-server/README.md) 中的 Docker Compose 服务、TLS 反向代理和持久数据卷。
- Discover amzn 使用 `shell/cloud_sync.py` 按店铺、模块同步本地 JSON、Excel、CSV 与配置，后台默认每 5 分钟同步一次，也可在侧边栏立即同步。每个文件使用 SHA-256 版本和并发检查；遇到两端同时修改时保留原文件并报告冲突，不自动覆盖；删除不会传播。
- 广告侦察 Excel 生成脚本位于 `tools/ad-scout/server/generate_ad_report.py`，依赖安装清单为 `requirements-report.txt`；脚本从当前店铺数据目录读取广告与销售源文件，并将 JSON/Excel 结果写回该店铺目录。
- 首次部署云端服务前，应先备份现有本地数据。同步状态显示在侧边栏底部。服务 URL 与令牌写入根目录 `.env`（从 `.env.example` 复制），不要放进 GitHub。Cloudflare 方案的 Worker 令牌通过 `wrangler secret put DISCOVER_STORAGE_TOKEN` 单独保存。
- GitHub 公开仓库只保留应用代码和静态工具定义。运行时不会从 GitHub 自动拉取或向 GitHub 自动提交店铺业务数据。
- “立即同步与备份”会先同步到已配置的主云端服务，再生成排除凭证文件的压缩备份并尝试通过本机 gdrive CLI 上传 Google Drive。否词报告的自动 Drive 镜像使用 Apps Script API 独立运行，不依赖 gdrive CLI；全项目 ZIP 仍是额外手动快照。
- 西柚凭证通过根目录 `.env` 的 `XYDC_TOKEN` 提供。旧凭证曾存在于公开仓库历史，移除源文件不能撤销它；应先在西柚后台轮换，再把新凭证写入本机 `.env`。

