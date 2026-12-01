# Canonical report ingest (Phase 1 slice)

This module reads Excel and CSV reports into a **separate analytical cache** at `stores/<store_id>/analytics.db`. The directory is ignored by Git. It does not replace the existing inventory/advertising engines, run automatically, or sync the database to Drive or the VM.

Supported signatures: Saihu `销量` / `销售额` / `订单量` date columns, Amazon advertised products, Amazon FBA inventory, Saihu restock advice, FBA shipments, search term reports containing campaign plus search term columns, Amazon placement reports containing campaign plus placement columns, and Campaign ID exports. Each Saihu measure has a separate source identity and is displayed with its own report date. Unsupported sheets are reported and skipped. Placement reports without a campaign column are skipped to avoid assigning the wrong campaign.

Preview header recognition without writing data:

```powershell
& 'C:\Users\admin\AppData\Local\Programs\Python\Python312\python.exe' -m shell.data_core.report_ingest --store UPBestKS --preview 'C:\path\to\report.xlsx'
```

Import once per file hash and sheet; a repeated import is skipped:

```powershell
& 'C:\Users\admin\AppData\Local\Programs\Python\Python312\python.exe' -m shell.data_core.report_ingest --store UPBestKS 'C:\path\to\report.xlsx'
```

Run from the plugin root. Requires Python 3.12 and `openpyxl` for Excel files. Campaign/portfolio/ad group rows retain their original source row identity, even if SKU and ASIN are the same. Numeric Excel IDs above 15 digits are rejected because Excel may have already rounded them; export such IDs as text.

In the inventory sales page, new report uploads now enqueue a background import into this cache. The page shows the last result and only polls while a job is pending. Existing inventory calculations continue to use their current engine.

Optional folder watching (one process per store; files must be stable before import):

```powershell
& 'C:\Users\admin\AppData\Local\Programs\Python\Python312\python.exe' -m shell.data_core.inbox_watch --store UPBestKS --inbox 'D:\AMZ_Inbox\UPBestKS'
```

Add `--once` to import existing files and exit. The cache is additive and stores source file hashes, sheet names, row positions and detected column mappings for audit. It should be rebuilt from preserved source reports if the schema changes.

`core/schema.py` adds sales amount and order columns, placement rows, Campaign ID metadata and `sync_jobs` to existing store databases without rewriting historical data. Each placement and Campaign row keeps its source file and row number; identical ASIN/MSKU values never merge separate campaigns. File and API batch writes record success or failure in `sync_jobs`.

`connectors.py` defines `BaseConnector.pull(store_id, cursor)` and `CanonicalBatch`, plus a transactional `write_batch()` that accepts canonical sales, inventory, advertised-product, search-term, shipment, placement and Campaign metadata records. API batches use the same SQLite fact tables and source audit trail as file imports. It does **not** authenticate to or call Saihu/Amazon yet; no API credentials are required or stored in this module.

Automatic watcher startup, cross-module dashboards, live Saihu/Amazon API fetching and Drive/server replication are later steps.
