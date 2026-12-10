"""Read source-aware store metrics from the canonical analytical cache."""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
from pathlib import Path


def get_overview(store_id: str, db_root: Path) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", store_id):
        raise ValueError("Invalid store ID")
    database = db_root / store_id / "analytics.db"
    overview = {"storeId": store_id, "available": database.is_file(), "sales": None, "ads": None,
                "inventory": None, "restock": None, "shipments": None, "searchTerms": None,
                "placements": None, "campaignMetadata": None,
                "productMaster": None, "linkageAlerts": None, "profitSnapshot": None}
    if not database.is_file():
        return overview
    db = sqlite3.connect(f"file:{database.as_posix()}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    try:
        def latest(kind: str):
            return db.execute("SELECT id,filename,imported_at FROM source_files WHERE report_type=? ORDER BY id DESC LIMIT 1", (kind,)).fetchone()

        source = latest("sales_daily")
        if source:
            row = db.execute("SELECT MIN(sale_date) first_date, MAX(sale_date) last_date, "
                             "SUM(units) total_units, COUNT(DISTINCT COALESCE(NULLIF(sku,''),NULLIF(msku,''),asin)) sku_count "
                             "FROM fact_sales_daily WHERE source_id=?", (source["id"],)).fetchone()
            last_date = row["last_date"]
            recent = db.execute("SELECT SUM(CASE WHEN sale_date >= date(?, '-6 days') THEN units ELSE 0 END) units_7d, "
                                "SUM(CASE WHEN sale_date >= date(?, '-29 days') THEN units ELSE 0 END) units_30d "
                                "FROM fact_sales_daily WHERE source_id=?", (last_date,last_date,source["id"])).fetchone()
            overview["sales"] = {"source": source["filename"], "firstDate": row["first_date"], "lastDate": last_date,
                                 "totalUnits": row["total_units"] or 0, "units7d": recent["units_7d"] or 0,
                                 "units30d": recent["units_30d"] or 0, "skuCount": row["sku_count"] or 0}

        for report_type, measure, field in (("sales_amount", "sales_amount", "amount"),
                                            ("sales_orders", "orders", "orders")):
            source = latest(report_type)
            if not source:
                continue
            last_date = db.execute("SELECT MAX(sale_date) FROM fact_sales_daily WHERE source_id=?",
                                   (source["id"],)).fetchone()[0]
            if not last_date:
                continue
            row = db.execute(f"SELECT SUM(CASE WHEN sale_date >= date(?, '-6 days') THEN {measure} ELSE 0 END) value_7d, "
                             f"SUM(CASE WHEN sale_date >= date(?, '-29 days') THEN {measure} ELSE 0 END) value_30d "
                             "FROM fact_sales_daily WHERE source_id=?", (last_date,last_date,source["id"])).fetchone()
            if overview["sales"] is None:
                overview["sales"] = {}
            overview["sales"].update({f"{field}7d": row["value_7d"] or 0,
                                      f"{field}30d": row["value_30d"] or 0,
                                      f"{field}Source": source["filename"], f"{field}LastDate": last_date})

        source = latest("ad_products")
        if source:
            row = db.execute("SELECT MIN(start_date) first_date, MAX(end_date) last_date, COUNT(*) lines, "
                             "SUM(spend) spend, SUM(ad_sales) ad_sales FROM fact_ad_products WHERE source_id=?",
                             (source["id"],)).fetchone()
            spend, ad_sales = row["spend"] or 0, row["ad_sales"] or 0
            overview["ads"] = {"source": source["filename"], "firstDate": row["first_date"], "lastDate": row["last_date"],
                               "lines": row["lines"], "spend": spend, "adSales": ad_sales,
                               "acos": spend / ad_sales if ad_sales > 0 else None}

        source = latest("fba_inventory")
        if source:
            row = db.execute("SELECT COUNT(*) lines, SUM(CASE WHEN fba_available=0 THEN 1 ELSE 0 END) zero_available "
                             "FROM fact_inventory WHERE source_id=?", (source["id"],)).fetchone()
            overview["inventory"] = {"source": source["filename"], "lines": row["lines"],
                                     "zeroAvailable": row["zero_available"] or 0, "importedAt": source["imported_at"]}

        source = latest("restock")
        if source:
            row = db.execute("SELECT COUNT(*) lines, SUM(COALESCE(procurement_in_transit,0)) in_transit "
                             "FROM fact_inventory WHERE source_id=?", (source["id"],)).fetchone()
            overview["restock"] = {"source": source["filename"], "lines": row["lines"], "procurementInTransit": row["in_transit"] or 0}

        source = latest("shipment")
        if source:
            row = db.execute("SELECT COUNT(*) lines, COUNT(DISTINCT shipment_id) shipments "
                             "FROM fact_shipment WHERE source_id=?", (source["id"],)).fetchone()
            overview["shipments"] = {"source": source["filename"], "lines": row["lines"], "shipments": row["shipments"]}

        source = latest("search_terms")
        if source:
            row = db.execute("SELECT COUNT(*) lines FROM fact_search_terms WHERE source_id=?", (source["id"],)).fetchone()
            overview["searchTerms"] = {"source": source["filename"], "lines": row["lines"]}

        source = latest("placement")
        if source:
            row = db.execute("SELECT COUNT(*) lines, COUNT(DISTINCT campaign) campaigns, SUM(spend) spend, "
                             "MIN(start_date) first_date, MAX(end_date) last_date "
                             "FROM fact_placement WHERE source_id=?", (source["id"],)).fetchone()
            overview["placements"] = {"source": source["filename"], "lines": row["lines"],
                                      "campaigns": row["campaigns"], "spend": row["spend"] or 0,
                                      "firstDate": row["first_date"], "lastDate": row["last_date"]}

        source = latest("campaign_metadata")
        if source:
            row = db.execute("SELECT COUNT(*) lines, COUNT(DISTINCT campaign_id) distinctIds "
                             "FROM fact_campaign_metadata WHERE source_id=?", (source["id"],)).fetchone()
            overview["campaignMetadata"] = {"source": source["filename"], "lines": row["lines"],
                                            "distinctIds": row["distinctIds"], "importedAt": source["imported_at"]}

        try:
            has_dim = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dim_product'").fetchone()
            if has_dim:
                pm = db.execute("SELECT COUNT(*), SUM(CASE WHEN unit_cost IS NULL THEN 1 ELSE 0 END) FROM dim_product").fetchone()
                overview["productMaster"] = {"total": pm[0] or 0, "missingCostCount": pm[1] or 0}
        except sqlite3.Error:
            pass
    finally:
        db.close()
    return overview


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--store", required=True)
    parser.add_argument("--db-root", type=Path, default=Path(__file__).resolve().parents[2] / "stores")
    args = parser.parse_args()
    print(json.dumps(get_overview(args.store, args.db_root), ensure_ascii=False))


if __name__ == "__main__":
    main()
