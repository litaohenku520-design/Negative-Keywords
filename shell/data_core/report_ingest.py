"""Detect report headers and import source rows into a store isolated SQLite cache.

This is an additive analytical cache. Existing ERP calculations and source files are untouched.
"""

from __future__ import annotations

import argparse
import codecs
import csv
import hashlib
import itertools
import json
import re
import sqlite3
import sys
import unicodedata
import uuid
from datetime import date, datetime
from pathlib import Path
from typing import Any, Iterable

from core.schema import ensure_additive_schema

try:
    import openpyxl
except ImportError:  # Permit CSV imports without the Excel dependency.
    openpyxl = None


ALIASES = {
    "msku": ("MSKU",), "sku": ("SKU", "广告SKU", "Advertised SKU"),
    "asin": ("ASIN", "广告ASIN", "Advertised ASIN"),
    "parent_asin": ("父ASIN", "Parent ASIN"),
    "product_name": ("品名", "product-name", "product name"),
    "marketplace": ("站点", "国家/地区", "Country", "Marketplace"),
    "shop": ("店铺", "Store"),
    "fba_available": ("FBA可售", "afn-fulfillable-quantity"),
    "fba_total": ("FBA总库存", "afn-total-quantity"),
    "fba_in_transit": ("FBA在途", "afn-inbound-shipped-quantity"),
    "avg_daily_sales": ("均值", "日均销量", "日均销量(动态)", "动态日均销量"),
    "procurement_in_transit": ("采购在途",),
    "portfolio": ("广告组合名称", "Portfolio name"),
    "campaign": ("广告活动名称", "Campaign name"),
    "ad_group": ("广告组名称", "Ad group name"),
    "campaign_id": ("Campaign ID", "广告活动ID"),
    "campaign_export_id": ("广告活动编号",),
    "ad_group_id": ("Ad Group ID", "广告组ID"),
    "placement": ("放置", "广告位", "广告位名称", "Placement", "Placement name"),
    "campaign_state": ("状态", "广告活动状态", "Campaign state"),
    "campaign_budget": ("广告活动预算金额", "Daily budget", "Campaign budget"),
    "bidding_strategy": ("广告活动竞价方案", "竞价策略", "Bidding strategy"),
    "orders_7d": ("7天总订单数(#)", "7 day total orders"),
    "start_date": ("开始日期", "Start date"),
    "end_date": ("结束日期", "End date"),
    "impressions": ("展示量", "Impressions"),
    "clicks": ("点击量", "Clicks"),
    "spend": ("花费", "Spend", "总成本", "总成本 (USD)"),
    "ad_sales": ("7天总销售额", "7 day total sales"),
    "search_term": ("客户搜索词", "搜索词", "Customer Search Term"),
    "match_type": ("匹配类型", "Match Type"),
    "shipment_id": ("货件编号", "Shipment ID"),
    "shipment_status": ("货件状态", "Shipment status"),
    "shipment_eta": ("预计送达时段", "预计到货日期", "Estimated arrival date"),
    "shipment_units": ("发货量", "发货量(货件)", "Quantity shipped"),
}


def norm(value: Any) -> str:
    return re.sub(r"[\s\-_()（）:#/]+", "", unicodedata.normalize("NFKC", str(value or "")).casefold())


LOOKUP = {norm(alias): key for key, aliases in ALIASES.items() for alias in aliases}


def text_id(value: Any) -> str:
    """Return IDs as text; reject Excel numeric IDs whose digits may be lost."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, int):
        if len(str(abs(value))) > 15:
            raise ValueError("Excel numeric ID exceeds 15 digits; re-export the ID column as text")
        return str(value)
    if isinstance(value, float):
        if not value.is_integer() or len(str(abs(int(value)))) > 15:
            raise ValueError("Excel numeric ID may be rounded; re-export the ID column as text")
        return str(int(value))
    value = str(value).strip()
    if re.fullmatch(r"[+-]?\d+(?:\.\d+)?[eE][+-]?\d+", value):
        raise ValueError("Scientific notation ID is unsafe; re-export the ID column as text")
    return value


def number(value: Any) -> float | None:
    if value is None or str(value).strip() in ("", "-", "--"):
        return None
    raw = str(value).strip().replace(",", "").replace("$", "").replace("€", "").replace("£", "")
    raw = re.sub(r"^(?:US|USD|EUR|GBP)\s*", "", raw, flags=re.IGNORECASE)
    try:
        return float(raw)
    except ValueError:
        return None


def iso_date(value: Any) -> str | None:
    if isinstance(value, (date, datetime)):
        return value.date().isoformat() if isinstance(value, datetime) else value.isoformat()
    raw = str(value or "").strip()
    if re.fullmatch(r"20\d{2}[-/]\d{1,2}[-/]\d{1,2}", raw):
        return date(*map(int, re.split(r"[-/]", raw))).isoformat()
    return None


def read_sheets(file: Path) -> Iterable[tuple[str, Iterable[list[Any]]]]:
    suffix = file.suffix.casefold()
    if suffix in (".xlsx", ".xlsm"):
        if openpyxl is None:
            raise RuntimeError("Excel support requires openpyxl")
        wb = openpyxl.load_workbook(file, read_only=True, data_only=True)
        try:
            for ws in wb.worksheets:
                # Several ERP exports advertise a stale one-column worksheet dimension.
                # Without resetting it, read-only openpyxl exposes only MSKU/ASIN.
                ws.reset_dimensions()
                yield ws.title, (list(row) for row in ws.iter_rows(values_only=True))
        finally:
            wb.close()
    elif suffix in (".csv", ".txt"):
        with file.open("rb") as probe:
            prefix = probe.read(65536)
        encodings = ("utf-16",) if prefix.startswith((b"\xff\xfe", b"\xfe\xff")) else ("utf-8-sig", "gb18030", "cp1252")
        for encoding in encodings:
            try:
                decoder = codecs.getincrementaldecoder(encoding)()
                with file.open("rb") as probe:
                    for block in iter(lambda: probe.read(1024 * 1024), b""):
                        decoder.decode(block, final=False)
                decoder.decode(b"", final=True)
                decoded = prefix.decode(encoding, errors="ignore")
                break
            except UnicodeError:
                continue
        else:
            raise ValueError("CSV encoding is not UTF-8, UTF-16 or GB18030")
        try:
            delimiter = "\t" if suffix == ".txt" else csv.Sniffer().sniff(decoded[:8192], delimiters=",\t;").delimiter
        except csv.Error:
            delimiter = ","
        with file.open("r", encoding=encoding, newline="") as stream:
            yield file.stem, csv.reader(stream, delimiter=delimiter)
    else:
        raise ValueError("Supported formats: XLSX, XLSM, CSV and TXT")


def detect(rows: list[list[Any]], sheet: str) -> dict[str, Any]:
    best: dict[str, Any] = {"score": -1}
    for row_number, row in enumerate(rows[:30], 1):
        columns: dict[str, int] = {}
        for index, header in enumerate(row):
            field = LOOKUP.get(norm(header))
            if field and field not in columns:
                columns[field] = index
        dated = {iso_date(cell): index for index, cell in enumerate(row) if iso_date(cell)}
        fields = set(columns)
        kind = None
        if {"campaign", "ad_group", "spend"} <= fields and ("asin" in fields or "sku" in fields):
            kind = "ad_products"
        elif "search_term" in fields and "campaign" in fields:
            kind = "search_terms"
        elif {"campaign", "placement", "spend"} <= fields:
            kind = "placement"
        elif "campaign" in fields and ("campaign_id" in fields or "campaign_export_id" in fields) and not ({"placement", "ad_group", "search_term"} & fields):
            kind = "campaign_metadata"
        elif "shipment_id" in fields and ("sku" in fields or "asin" in fields):
            kind = "shipment"
        elif "msku" in fields and "asin" in fields and dated and norm(sheet) in (norm("销量"), norm("Sales")):
            kind = "sales_daily"
        elif "msku" in fields and "asin" in fields and dated and norm(sheet) in (norm("销售额"), norm("Sales Amount")):
            kind = "sales_amount"
        elif "msku" in fields and "asin" in fields and dated and norm(sheet) in (norm("订单量"), norm("Orders")):
            kind = "sales_orders"
        elif "msku" in fields and "asin" in fields and dated:
            # Unknown dated measures must never be guessed as inventory or sales.
            kind = None
        elif "fba_available" in fields and ("sku" in fields or "asin" in fields):
            kind = "fba_inventory"
        elif "sku" in fields and "avg_daily_sales" in fields:
            kind = "restock"
        score = (100 if kind else 0) + len(columns) + min(10, len(dated))
        if score > best["score"]:
            best = {"kind": kind, "header_row": row_number, "columns": columns, "date_columns": dated, "score": score}
    if not best.get("kind"):
        best["error"] = "No supported report signature found; no data imported"
    return best


DDL = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS source_files (
 id INTEGER PRIMARY KEY, sha256 TEXT NOT NULL, sheet TEXT NOT NULL, report_type TEXT NOT NULL,
 filename TEXT NOT NULL, imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 header_row INTEGER NOT NULL, mapping_json TEXT NOT NULL, row_count INTEGER NOT NULL DEFAULT 0,
 UNIQUE(sha256, sheet, report_type));
CREATE TABLE IF NOT EXISTS fact_sales_daily (
 source_id INTEGER NOT NULL, source_row INTEGER NOT NULL, sale_date TEXT NOT NULL,
 marketplace TEXT, shop TEXT, asin TEXT, parent_asin TEXT, msku TEXT, sku TEXT,
 units REAL, PRIMARY KEY(source_id, source_row, sale_date));
CREATE INDEX IF NOT EXISTS ix_sales_date_sku ON fact_sales_daily(sale_date, sku);
CREATE TABLE IF NOT EXISTS fact_inventory (
 source_id INTEGER NOT NULL, source_row INTEGER NOT NULL, snapshot_date TEXT,
 marketplace TEXT, shop TEXT, asin TEXT, msku TEXT, sku TEXT, product_name TEXT,
 fba_available REAL, fba_total REAL, fba_in_transit REAL, avg_daily_sales REAL,
 procurement_in_transit REAL, record_type TEXT NOT NULL,
 PRIMARY KEY(source_id, source_row));
CREATE INDEX IF NOT EXISTS ix_inventory_sku ON fact_inventory(sku);
CREATE TABLE IF NOT EXISTS dim_campaign (
 source_id INTEGER NOT NULL, source_row INTEGER NOT NULL, portfolio TEXT, campaign TEXT NOT NULL,
 ad_group TEXT NOT NULL, campaign_id TEXT, ad_group_id TEXT, marketplace TEXT,
 PRIMARY KEY(source_id, source_row));
CREATE TABLE IF NOT EXISTS fact_ad_products (
 source_id INTEGER NOT NULL, source_row INTEGER NOT NULL, start_date TEXT, end_date TEXT,
 asin TEXT, sku TEXT, portfolio TEXT, campaign TEXT, ad_group TEXT,
 impressions REAL, clicks REAL, spend REAL, ad_sales REAL,
 PRIMARY KEY(source_id, source_row));
CREATE INDEX IF NOT EXISTS ix_ad_campaign ON fact_ad_products(campaign, ad_group);
CREATE TABLE IF NOT EXISTS fact_search_terms (
 source_id INTEGER NOT NULL, source_row INTEGER NOT NULL, start_date TEXT, end_date TEXT,
 search_term TEXT, match_type TEXT, campaign TEXT, ad_group TEXT,
 campaign_id TEXT, ad_group_id TEXT, impressions REAL, clicks REAL, spend REAL, ad_sales REAL,
 PRIMARY KEY(source_id, source_row));
CREATE TABLE IF NOT EXISTS fact_shipment (
 source_id INTEGER NOT NULL, source_row INTEGER NOT NULL, shipment_id TEXT,
 shipment_status TEXT, shipment_eta TEXT, asin TEXT, msku TEXT, sku TEXT,
 shipment_units REAL, PRIMARY KEY(source_id, source_row));
CREATE INDEX IF NOT EXISTS ix_shipment_sku ON fact_shipment(sku);
"""


def import_report(file: Path, store_id: str, db_root: Path, preview: bool = False) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", store_id):
        raise ValueError("store_id must contain only letters, digits, underscore or hyphen")
    if not file.is_file():
        raise FileNotFoundError(file)
    digest = ""
    if not preview:
        hasher = hashlib.sha256()
        with file.open("rb") as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                hasher.update(block)
        digest = hasher.hexdigest()
    output: dict[str, Any] = {"file": file.name, "store_id": store_id, "sheets": [], "imported_rows": 0}
    db: sqlite3.Connection | None = None
    if not preview:
        db_path = db_root / store_id / "analytics.db"
        db_path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(db_path, timeout=30)
        db.executescript(DDL)
        ensure_additive_schema(db)
        output["database"] = str(db_path)
        job_id = uuid.uuid4().hex
        db.execute("INSERT INTO sync_jobs(job_id,connector,store_id,status) VALUES(?,?,?,?)",
                   (job_id, "excel_import", store_id, "running"))
        db.commit()
        output["job_id"] = job_id
    try:
        for sheet, row_stream in read_sheets(file):
            head = list(itertools.islice(row_stream, 30))
            info = detect(head, sheet)
            result = {"sheet": sheet, "kind": info.get("kind"), "header_row": info.get("header_row"),
                      "mapping": info.get("columns", {}), "date_columns": len(info.get("date_columns", {})), "rows": 0}
            if not info.get("kind"):
                result["status"] = "unsupported"
                output["sheets"].append(result)
                continue
            if preview:
                result["status"] = "recognized"
                output["sheets"].append(result)
                continue
            assert db is not None
            with db:
                old = db.execute("SELECT id FROM source_files WHERE sha256=? AND sheet=? AND report_type=?",
                                 (digest, sheet, info["kind"])).fetchone()
                if old:
                    result["status"] = "already_imported"
                    output["sheets"].append(result)
                    continue
                cur = db.execute("INSERT OR IGNORE INTO source_files(sha256,sheet,report_type,filename,header_row,mapping_json) VALUES(?,?,?,?,?,?)",
                                 (digest, sheet, info["kind"], file.name, info["header_row"],
                                  json.dumps({"columns": info["columns"], "date_columns": info["date_columns"]}, ensure_ascii=False)))
                if cur.rowcount == 0:
                    result["status"] = "already_imported"
                    output["sheets"].append(result)
                    continue
                source_id = cur.lastrowid
                cols = info["columns"]
                def get(row: list[Any], key: str) -> Any:
                    idx = cols.get(key, -1)
                    return row[idx] if 0 <= idx < len(row) else None
                for row_no, row in enumerate(itertools.chain(head[info["header_row"]:], row_stream), info["header_row"] + 1):
                    if not any(v is not None and str(v).strip() for v in row):
                        continue
                    kind = info["kind"]
                    if kind in ("sales_daily", "sales_amount", "sales_orders"):
                        measure = {"sales_daily": "units", "sales_amount": "sales_amount", "sales_orders": "orders"}[kind]
                        for day, idx in info["date_columns"].items():
                            if idx < len(row) and number(row[idx]) is not None:
                                db.execute(f"INSERT INTO fact_sales_daily "
                                           f"(source_id,source_row,sale_date,marketplace,shop,asin,parent_asin,msku,sku,{measure}) "
                                           f"VALUES(?,?,?,?,?,?,?,?,?,?)",
                                           (source_id, row_no, day, text_id(get(row,"marketplace")), text_id(get(row,"shop")),
                                            text_id(get(row,"asin")), text_id(get(row,"parent_asin")), text_id(get(row,"msku")),
                                            text_id(get(row,"sku")), number(row[idx])))
                        result["rows"] += 1
                    elif kind in ("fba_inventory", "restock"):
                        db.execute("INSERT INTO fact_inventory VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                                   (source_id, row_no, None, text_id(get(row,"marketplace")), text_id(get(row,"shop")),
                                    text_id(get(row,"asin")), text_id(get(row,"msku")), text_id(get(row,"sku")),
                                    text_id(get(row,"product_name")), number(get(row,"fba_available")),
                                    number(get(row,"fba_total")), number(get(row,"fba_in_transit")),
                                    number(get(row,"avg_daily_sales")), number(get(row,"procurement_in_transit")), kind))
                        result["rows"] += 1
                    elif kind == "ad_products":
                        campaign, group = text_id(get(row,"campaign")), text_id(get(row,"ad_group"))
                        portfolio = text_id(get(row,"portfolio"))
                        db.execute("INSERT INTO dim_campaign VALUES(?,?,?,?,?,?,?,?)",
                                   (source_id,row_no,portfolio,campaign,group,text_id(get(row,"campaign_id")),
                                    text_id(get(row,"ad_group_id")),text_id(get(row,"marketplace"))))
                        db.execute("INSERT INTO fact_ad_products VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                                   (source_id,row_no,iso_date(get(row,"start_date")),iso_date(get(row,"end_date")),
                                    text_id(get(row,"asin")),text_id(get(row,"sku")),portfolio,campaign,group,
                                    number(get(row,"impressions")),number(get(row,"clicks")),number(get(row,"spend")),number(get(row,"ad_sales"))))
                        result["rows"] += 1
                    elif kind == "search_terms":
                        db.execute("INSERT INTO fact_search_terms VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                                   (source_id,row_no,iso_date(get(row,"start_date")),iso_date(get(row,"end_date")),
                                    text_id(get(row,"search_term")),text_id(get(row,"match_type")),text_id(get(row,"campaign")),
                                    text_id(get(row,"ad_group")),text_id(get(row,"campaign_id")),text_id(get(row,"ad_group_id")),
                                    number(get(row,"impressions")),number(get(row,"clicks")),number(get(row,"spend")),
                                    number(get(row,"ad_sales"))))
                        result["rows"] += 1
                    elif kind == "placement":
                        if not get(row,"campaign") or not get(row,"placement"):
                            continue
                        db.execute("INSERT INTO fact_placement VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                                   (source_id,row_no,iso_date(get(row,"start_date")),iso_date(get(row,"end_date")),
                                    text_id(get(row,"marketplace")),text_id(get(row,"portfolio")),
                                    text_id(get(row,"campaign")),text_id(get(row,"campaign_id")),
                                    text_id(get(row,"placement")),number(get(row,"impressions")),
                                    number(get(row,"clicks")),number(get(row,"spend")),
                                    number(get(row,"ad_sales")),number(get(row,"orders_7d"))))
                        result["rows"] += 1
                    elif kind == "campaign_metadata":
                        if not get(row,"campaign") or not (get(row,"campaign_id") or get(row,"campaign_export_id")):
                            continue
                        db.execute("INSERT INTO fact_campaign_metadata VALUES(?,?,?,?,?,?,?,?,?)",
                                   (source_id,row_no,text_id(get(row,"campaign_id") or get(row,"campaign_export_id")),
                                    text_id(get(row,"campaign")),text_id(get(row,"marketplace")),
                                    text_id(get(row,"portfolio")),text_id(get(row,"campaign_state")),
                                    number(get(row,"campaign_budget")),text_id(get(row,"bidding_strategy"))))
                        result["rows"] += 1
                    elif kind == "shipment":
                        db.execute("INSERT INTO fact_shipment VALUES(?,?,?,?,?,?,?,?,?)",
                                   (source_id,row_no,text_id(get(row,"shipment_id")),text_id(get(row,"shipment_status")),
                                    str(get(row,"shipment_eta") or ""),text_id(get(row,"asin")),text_id(get(row,"msku")),
                                    text_id(get(row,"sku")),number(get(row,"shipment_units"))))
                        result["rows"] += 1
                db.execute("UPDATE source_files SET row_count=? WHERE id=?", (result["rows"],source_id))
            result["status"] = "imported"
            output["imported_rows"] += result["rows"]
            output["sheets"].append(result)
        if db is not None:
            db.execute("UPDATE sync_jobs SET status='success',rows_affected=?,finished_at=CURRENT_TIMESTAMP WHERE job_id=?",
                       (output["imported_rows"], output["job_id"]))
            db.commit()
    except Exception as exc:
        if db is not None:
            db.execute("UPDATE sync_jobs SET status='failed',rows_affected=?,error_message=?,finished_at=CURRENT_TIMESTAMP WHERE job_id=?",
                       (output["imported_rows"], str(exc)[:2000], output["job_id"]))
            db.commit()
        raise
    finally:
        if db is not None:
            db.close()
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description="Preview or import Discover amzn reports into a per-store analytical cache")
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("--store", required=True)
    parser.add_argument("--db-root", type=Path, default=Path(__file__).resolve().parents[2] / "stores")
    parser.add_argument("--preview", action="store_true")
    args = parser.parse_args()
    for file in args.files:
        print(json.dumps(import_report(file, args.store, args.db_root, args.preview), ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, sqlite3.Error) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
