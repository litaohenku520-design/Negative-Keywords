"""Unified Product Master Data (MDM) service backed by store analytics.db."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from core.schema import ensure_additive_schema


def _table_exists(db: sqlite3.Connection, table: str) -> bool:
    row = db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
    ).fetchone()
    return row is not None


def _make_sku_key(sku: str, msku: str, asin: str, marketplace: str = "") -> str:
    primary = (sku or "").strip() or (msku or "").strip() or (asin or "").strip()
    mp = (marketplace or "").strip().upper()
    return f"{mp}:{primary}".lower() if mp else primary.lower()


def sync_product_master(
    db: sqlite3.Connection,
    store_id: str | None = None,
    plugin_root: Path | None = None,
) -> dict[str, Any]:
    """Populate dim_product from ingested tables and saved erp-workbench snapshot without overwriting cost fields."""
    ensure_additive_schema(db)
    candidates: dict[str, dict[str, str]] = {}

    def merge_row(sku: str, msku: str, asin: str, parent_asin: str = "", name: str = "", mp: str = "") -> None:
        primary = (sku or "").strip() or (msku or "").strip() or (asin or "").strip()
        if not primary:
            return
        key = _make_sku_key(sku, msku, asin, mp)
        if not mp:
            existing_key = next(
                (k for k, v in candidates.items() if (sku and v["sku"].lower() == sku.strip().lower()) or (asin and v["asin"].lower() == asin.strip().lower())),
                None,
            )
            if existing_key:
                key = existing_key
        if not key or key == ":":
            return
        cur = candidates.setdefault(
            key,
            {"sku_key": key, "sku": "", "msku": "", "asin": "", "parent_asin": "", "product_name": "", "marketplace": ""},
        )
        if sku and not cur["sku"]:
            cur["sku"] = sku.strip()
        if msku and not cur["msku"]:
            cur["msku"] = msku.strip()
        if asin and not cur["asin"]:
            cur["asin"] = asin.strip()
        if parent_asin and not cur["parent_asin"]:
            cur["parent_asin"] = parent_asin.strip()
        if name and not cur["product_name"]:
            cur["product_name"] = name.strip()
        if mp and not cur["marketplace"]:
            cur["marketplace"] = mp.strip()

    if _table_exists(db, "fact_inventory"):
        for r in db.execute(
            "SELECT DISTINCT sku, msku, asin, product_name, marketplace FROM fact_inventory"
        ):
            merge_row(r[0] or "", r[1] or "", r[2] or "", "", r[3] or "", r[4] or "")

    if _table_exists(db, "fact_sales_daily"):
        for r in db.execute("SELECT DISTINCT sku, msku, asin, parent_asin, marketplace FROM fact_sales_daily"):
            merge_row(r[0] or "", r[1] or "", r[2] or "", r[3] or "", "", r[4] or "")

    if _table_exists(db, "fact_ad_products"):
        for r in db.execute("SELECT DISTINCT sku, asin FROM fact_ad_products"):
            merge_row(r[0] or "", "", r[1] or "", "", "", "")

    if store_id and plugin_root:
        snap_path = plugin_root / "tools" / "erp-workbench" / "server" / "data" / "inventory-sales" / store_id / "inventory-sales-result.json"
        if snap_path.is_file():
            try:
                snap = json.loads(snap_path.read_text(encoding="utf-8"))
                for r in snap.get("rows") or []:
                    merge_row(
                        str(r.get("sku") or ""),
                        str(r.get("msku") or ""),
                        str(r.get("asin") or ""),
                        str(r.get("parentAsin") or ""),
                        str(r.get("productName") or ""),
                        str(r.get("site") or ""),
                    )
            except (OSError, json.JSONDecodeError):
                pass

    inserted = 0
    updated = 0
    for item in candidates.values():
        existing = db.execute("SELECT sku_key FROM dim_product WHERE sku_key=?", (item["sku_key"],)).fetchone()
        if existing is None:
            db.execute(
                """INSERT INTO dim_product (sku_key, sku, msku, asin, parent_asin, product_name, marketplace)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    item["sku_key"],
                    item["sku"],
                    item["msku"],
                    item["asin"],
                    item["parent_asin"],
                    item["product_name"],
                    item["marketplace"],
                ),
            )
            inserted += 1
        else:
            db.execute(
                """UPDATE dim_product
                   SET sku = COALESCE(NULLIF(sku, ''), ?),
                       msku = COALESCE(NULLIF(msku, ''), ?),
                       asin = COALESCE(NULLIF(asin, ''), ?),
                       parent_asin = COALESCE(NULLIF(parent_asin, ''), ?),
                       product_name = COALESCE(NULLIF(product_name, ''), ?),
                       marketplace = COALESCE(NULLIF(marketplace, ''), ?),
                       updated_at = CURRENT_TIMESTAMP
                   WHERE sku_key = ?""",
                (
                    item["sku"],
                    item["msku"],
                    item["asin"],
                    item["parent_asin"],
                    item["product_name"],
                    item["marketplace"],
                    item["sku_key"],
                ),
            )
            updated += 1
    db.commit()
    total = db.execute("SELECT COUNT(*) FROM dim_product").fetchone()[0]
    missing_cost = db.execute("SELECT COUNT(*) FROM dim_product WHERE unit_cost IS NULL").fetchone()[0]
    return {"total": total, "inserted": inserted, "updated": updated, "missingCostCount": missing_cost}


def upsert_product_costs(db: sqlite3.Connection, items: list[dict[str, Any]]) -> dict[str, int]:
    """Update unit_cost, shipping_cost, fba_fee, referral_rate, safety_days, lead_time_days, moq."""
    ensure_additive_schema(db)
    updated = 0
    for item in items:
        sku_key = str(item.get("sku_key") or "").strip().lower()
        if not sku_key:
            sku_key = _make_sku_key(
                str(item.get("sku") or ""),
                str(item.get("msku") or ""),
                str(item.get("asin") or ""),
                str(item.get("marketplace") or ""),
            )
        if not sku_key:
            continue
        db.execute(
            """INSERT INTO dim_product (
                 sku_key, sku, msku, asin, product_name, marketplace,
                 unit_cost, shipping_cost, fba_fee, referral_rate, safety_days, lead_time_days, moq
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(sku_key) DO UPDATE SET
                 unit_cost = COALESCE(excluded.unit_cost, dim_product.unit_cost),
                 shipping_cost = COALESCE(excluded.shipping_cost, dim_product.shipping_cost),
                 fba_fee = COALESCE(excluded.fba_fee, dim_product.fba_fee),
                 referral_rate = COALESCE(excluded.referral_rate, dim_product.referral_rate),
                 safety_days = COALESCE(excluded.safety_days, dim_product.safety_days),
                 lead_time_days = COALESCE(excluded.lead_time_days, dim_product.lead_time_days),
                 moq = COALESCE(excluded.moq, dim_product.moq),
                 updated_at = CURRENT_TIMESTAMP""",
            (
                sku_key,
                str(item.get("sku") or "").strip(),
                str(item.get("msku") or "").strip(),
                str(item.get("asin") or "").strip(),
                str(item.get("product_name") or "").strip(),
                str(item.get("marketplace") or "").strip(),
                item.get("unit_cost"),
                item.get("shipping_cost"),
                item.get("fba_fee"),
                item.get("referral_rate"),
                item.get("safety_days"),
                item.get("lead_time_days"),
                item.get("moq"),
            ),
        )
        updated += 1
    db.commit()
    return {"updated": updated}


def list_products(db: sqlite3.Connection, limit: int = 200) -> dict[str, Any]:
    ensure_additive_schema(db)
    rows = [
        dict(r)
        for r in db.execute(
            "SELECT * FROM dim_product ORDER BY updated_at DESC, sku_key ASC LIMIT ?", (limit,)
        ).fetchall()
    ]
    total = db.execute("SELECT COUNT(*) FROM dim_product").fetchone()[0]
    missing_cost = db.execute("SELECT COUNT(*) FROM dim_product WHERE unit_cost IS NULL").fetchone()[0]
    return {"total": total, "missingCostCount": missing_cost, "rows": rows}
