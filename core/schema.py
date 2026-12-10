"""Additive schema for report families introduced after the first analytical cache.

Existing source-row tables are deliberately left intact.  Each placement and
campaign metadata row retains its source file and row number so that distinct
campaigns, portfolios and reporting periods are never collapsed by ASIN/MSKU.
"""

import sqlite3


ADDITIVE_DDL = """
CREATE TABLE IF NOT EXISTS fact_placement (
 source_id INTEGER NOT NULL, source_row INTEGER NOT NULL,
 start_date TEXT, end_date TEXT, marketplace TEXT, portfolio TEXT,
 campaign TEXT NOT NULL, campaign_id TEXT, placement TEXT NOT NULL,
 impressions REAL, clicks REAL, spend REAL, ad_sales REAL, orders_7d REAL,
 PRIMARY KEY(source_id, source_row));
CREATE INDEX IF NOT EXISTS ix_placement_campaign ON fact_placement(campaign, placement);
CREATE TABLE IF NOT EXISTS fact_campaign_metadata (
 source_id INTEGER NOT NULL, source_row INTEGER NOT NULL,
 campaign_id TEXT NOT NULL, campaign TEXT NOT NULL, marketplace TEXT,
 portfolio TEXT, state TEXT, daily_budget REAL, bidding_strategy TEXT,
 PRIMARY KEY(source_id, source_row));
CREATE INDEX IF NOT EXISTS ix_campaign_metadata_id ON fact_campaign_metadata(campaign_id, marketplace);
CREATE TABLE IF NOT EXISTS sync_jobs (
 job_id TEXT PRIMARY KEY, connector TEXT NOT NULL, store_id TEXT NOT NULL,
 status TEXT NOT NULL, cursor_date TEXT, rows_affected INTEGER NOT NULL DEFAULT 0,
 error_message TEXT, started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 finished_at TEXT);
CREATE TABLE IF NOT EXISTS dim_product (
 sku_key TEXT PRIMARY KEY,
 sku TEXT NOT NULL DEFAULT '',
 msku TEXT NOT NULL DEFAULT '',
 asin TEXT NOT NULL DEFAULT '',
 parent_asin TEXT NOT NULL DEFAULT '',
 product_name TEXT NOT NULL DEFAULT '',
 marketplace TEXT NOT NULL DEFAULT '',
 model_name TEXT NOT NULL DEFAULT '',
 color_name TEXT NOT NULL DEFAULT '',
 unit_cost REAL,
 shipping_cost REAL,
 fba_fee REAL,
 referral_rate REAL DEFAULT 0.15,
 safety_days INTEGER DEFAULT 15,
 lead_time_days INTEGER DEFAULT 35,
 moq INTEGER DEFAULT 50,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_dim_product_asin ON dim_product(asin);
CREATE INDEX IF NOT EXISTS ix_dim_product_sku ON dim_product(sku);
CREATE TABLE IF NOT EXISTS action_audit_log (
 action_id TEXT PRIMARY KEY,
 store_id TEXT NOT NULL,
 module TEXT NOT NULL,
 action_type TEXT NOT NULL,
 target_key TEXT NOT NULL,
 summary TEXT NOT NULL,
 payload_json TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 executed_at TEXT);
CREATE INDEX IF NOT EXISTS ix_action_audit_store ON action_audit_log(store_id, status);
"""


def ensure_additive_schema(db: sqlite3.Connection) -> None:
    """Migrate an existing store database without rewriting historical records."""
    db.executescript(ADDITIVE_DDL)
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='fact_sales_daily'").fetchone():
        columns = {row[1] for row in db.execute("PRAGMA table_info(fact_sales_daily)")}
        if "sales_amount" not in columns:
            db.execute("ALTER TABLE fact_sales_daily ADD COLUMN sales_amount REAL")
        if "orders" not in columns:
            db.execute("ALTER TABLE fact_sales_daily ADD COLUMN orders REAL")
