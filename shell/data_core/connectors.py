"""Source-neutral canonical batch contract for future ERP and Amazon adapters.

Adapters fetch records and return batches; this module validates and writes them.
No credentials or remote calls belong in this file.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Mapping, Protocol

from core.schema import ensure_additive_schema
from .report_ingest import DDL, iso_date, number, text_id


SUPPORTED = {"sales_daily", "fba_inventory", "restock", "ad_products", "search_terms", "shipment",
             "placement", "campaign_metadata"}


@dataclass(frozen=True)
class CanonicalBatch:
    source_name: str
    batch_key: str
    report_type: str
    rows: tuple[Mapping[str, object], ...]


class BaseConnector(Protocol):
    """Pull one or more canonical batches for exactly one store."""

    def pull(self, store_id: str, cursor: str | None = None) -> Iterable[CanonicalBatch]: ...


def write_batch(store_id: str, batch: CanonicalBatch, db_root: Path) -> dict:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", store_id):
        raise ValueError("Invalid store ID")
    if batch.report_type not in SUPPORTED:
        raise ValueError(f"Unsupported canonical report type: {batch.report_type}")
    if not batch.source_name or not batch.batch_key:
        raise ValueError("source_name and batch_key are required")
    if not batch.source_name.startswith("api://"):
        raise ValueError("API batch source_name must start with api://")
    rows = [dict(row) for row in batch.rows]
    if not rows:
        return {"storeId": store_id, "source": batch.source_name, "reportType": batch.report_type,
                "rows": 0, "status": "empty"}
    payload = json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)
    digest = hashlib.sha256((batch.source_name + "\n" + payload).encode("utf-8")).hexdigest()
    database = db_root / store_id / "analytics.db"
    database.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(database, timeout=30)
    job_id = uuid.uuid4().hex
    job_started = False
    try:
        db.executescript(DDL)
        ensure_additive_schema(db)
        db.execute("INSERT INTO sync_jobs(job_id,connector,store_id,status,cursor_date) VALUES(?,?,?,?,?)",
                   (job_id, batch.source_name, store_id, "running", batch.batch_key))
        db.commit()
        job_started = True
        with db:
            cur = db.execute("INSERT OR IGNORE INTO source_files(sha256,sheet,report_type,filename,header_row,mapping_json) "
                             "VALUES(?,?,?,?,?,?)", (digest, batch.batch_key, batch.report_type, batch.source_name, 0,
                                                       json.dumps({"connector": batch.source_name}, ensure_ascii=False)))
            if cur.rowcount == 0:
                db.execute("UPDATE sync_jobs SET status='success',finished_at=CURRENT_TIMESTAMP WHERE job_id=?", (job_id,))
                return {"storeId": store_id, "source": batch.source_name, "reportType": batch.report_type,
                        "rows": 0, "status": "already_imported"}
            source_id = cur.lastrowid
            for row_no, row in enumerate(rows, 1):
                get = row.get
                kind = batch.report_type
                if kind == "sales_daily":
                    day = iso_date(get("sale_date"))
                    if not day or not (get("sku") or get("msku") or get("asin")):
                        raise ValueError(f"sales_daily row {row_no} needs sale_date and product key")
                    db.execute("INSERT INTO fact_sales_daily "
                               "(source_id,source_row,sale_date,marketplace,shop,asin,parent_asin,msku,sku,units,sales_amount,orders) "
                               "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                               (source_id,row_no,day,text_id(get("marketplace")),text_id(get("shop")),
                                text_id(get("asin")),text_id(get("parent_asin")),text_id(get("msku")),
                                text_id(get("sku")),number(get("units")),number(get("sales_amount")),number(get("orders"))))
                elif kind in ("fba_inventory", "restock"):
                    if not (get("sku") or get("asin") or get("msku")):
                        raise ValueError(f"{kind} row {row_no} needs a product key")
                    db.execute("INSERT INTO fact_inventory VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                               (source_id,row_no,iso_date(get("snapshot_date")),text_id(get("marketplace")),
                                text_id(get("shop")),text_id(get("asin")),text_id(get("msku")),text_id(get("sku")),
                                text_id(get("product_name")),number(get("fba_available")),number(get("fba_total")),
                                number(get("fba_in_transit")),number(get("avg_daily_sales")),
                                number(get("procurement_in_transit")),kind))
                elif kind == "ad_products":
                    if not get("campaign") or not get("ad_group"):
                        raise ValueError(f"ad_products row {row_no} needs campaign and ad_group")
                    portfolio, campaign, group = (text_id(get(key)) for key in ("portfolio", "campaign", "ad_group"))
                    db.execute("INSERT INTO dim_campaign VALUES(?,?,?,?,?,?,?,?)",
                               (source_id,row_no,portfolio,campaign,group,text_id(get("campaign_id")),
                                text_id(get("ad_group_id")),text_id(get("marketplace"))))
                    db.execute("INSERT INTO fact_ad_products VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                               (source_id,row_no,iso_date(get("start_date")),iso_date(get("end_date")),
                                text_id(get("asin")),text_id(get("sku")),portfolio,campaign,group,
                                number(get("impressions")),number(get("clicks")),number(get("spend")),number(get("ad_sales"))))
                elif kind == "search_terms":
                    if not get("search_term") or not get("campaign"):
                        raise ValueError(f"search_terms row {row_no} needs search_term and campaign")
                    db.execute("INSERT INTO fact_search_terms VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                               (source_id,row_no,iso_date(get("start_date")),iso_date(get("end_date")),
                                text_id(get("search_term")),text_id(get("match_type")),text_id(get("campaign")),
                                text_id(get("ad_group")),text_id(get("campaign_id")),text_id(get("ad_group_id")),
                                number(get("impressions")),number(get("clicks")),number(get("spend")),number(get("ad_sales"))))
                elif kind == "shipment":
                    if not get("shipment_id"):
                        raise ValueError(f"shipment row {row_no} needs shipment_id")
                    db.execute("INSERT INTO fact_shipment VALUES(?,?,?,?,?,?,?,?,?)",
                               (source_id,row_no,text_id(get("shipment_id")),text_id(get("shipment_status")),
                                str(get("shipment_eta") or ""),text_id(get("asin")),text_id(get("msku")),
                                text_id(get("sku")),number(get("shipment_units"))))
                elif kind == "placement":
                    if not get("campaign") or not get("placement"):
                        raise ValueError(f"placement row {row_no} needs campaign and placement")
                    db.execute("INSERT INTO fact_placement VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                               (source_id,row_no,iso_date(get("start_date")),iso_date(get("end_date")),
                                text_id(get("marketplace")),text_id(get("portfolio")),text_id(get("campaign")),
                                text_id(get("campaign_id")),text_id(get("placement")),number(get("impressions")),
                                number(get("clicks")),number(get("spend")),number(get("ad_sales")),
                                number(get("orders_7d"))))
                elif kind == "campaign_metadata":
                    if not get("campaign") or not get("campaign_id"):
                        raise ValueError(f"campaign_metadata row {row_no} needs campaign and campaign_id")
                    db.execute("INSERT INTO fact_campaign_metadata VALUES(?,?,?,?,?,?,?,?,?)",
                               (source_id,row_no,text_id(get("campaign_id")),text_id(get("campaign")),
                                text_id(get("marketplace")),text_id(get("portfolio")),text_id(get("state")),
                                number(get("daily_budget")),text_id(get("bidding_strategy"))))
            db.execute("UPDATE source_files SET row_count=? WHERE id=?", (len(rows), source_id))
            db.execute("UPDATE sync_jobs SET status='success',rows_affected=?,finished_at=CURRENT_TIMESTAMP WHERE job_id=?",
                       (len(rows), job_id))
    except Exception as exc:
        if job_started:
            db.execute("UPDATE sync_jobs SET status='failed',error_message=?,finished_at=CURRENT_TIMESTAMP WHERE job_id=?",
                       (str(exc)[:2000], job_id))
            db.commit()
        raise
    finally:
        db.close()
    return {"storeId": store_id, "source": batch.source_name, "reportType": batch.report_type,
            "rows": len(rows), "status": "imported"}
