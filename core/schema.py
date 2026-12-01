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
"""


def ensure_additive_schema(db: sqlite3.Connection) -> None:
    """Migrate an existing store database without rewriting historical records."""
    db.executescript(ADDITIVE_DDL)
    columns = {row[1] for row in db.execute("PRAGMA table_info(fact_sales_daily)")}
    if "sales_amount" not in columns:
        db.execute("ALTER TABLE fact_sales_daily ADD COLUMN sales_amount REAL")
    if "orders" not in columns:
        db.execute("ALTER TABLE fact_sales_daily ADD COLUMN orders REAL")
