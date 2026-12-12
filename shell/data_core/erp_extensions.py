# -*- coding: utf-8 -*-
"""
Extended ERP engines for Discover amzn (inspired by wimoor-erp & Amazon_MCP_ERP):
1. FBA Discrepancy & Claim Audit Engine (missing/reserved gap + overdue inbound shipments)
2. Supply Chain & Replenishment Pipeline Engine (available -> FBA in-transit -> procurement)
"""
from __future__ import annotations

import re
import sqlite3
from datetime import datetime
from typing import Any


_ETA_DATE_RE = re.compile(r"(\d{4}-\d{2}-\d{2})")


def _parse_eta_end(eta_raw: str | None) -> datetime | None:
    if not eta_raw:
        return None
    dates = _ETA_DATE_RE.findall(str(eta_raw))
    if not dates:
        return None
    try:
        return datetime.strptime(dates[-1], "%Y-%m-%d")
    except ValueError:
        return None


def _num(val: Any) -> float:
    try:
        if val is None or val == "":
            return 0.0
        return float(val)
    except (TypeError, ValueError):
        return 0.0


def _table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=? LIMIT 1",
        (table_name,),
    ).fetchone()
    return row is not None


def _latest_source_id(conn: sqlite3.Connection, table_name: str, where_sql: str = "") -> int | None:
    if not _table_exists(conn, table_name):
        return None
    sql = f"SELECT MAX(source_id) FROM [{table_name}]"
    if where_sql:
        sql += f" WHERE {where_sql}"
    row = conn.execute(sql).fetchone()
    return int(row[0]) if row and row[0] is not None else None


def get_fba_discrepancy_audit(
    conn: sqlite3.Connection,
    store_id: str = "UPBestKS",
    min_gap: int = 1,
    est_unit_value: float = 14.99,
    limit: int = 150,
) -> dict[str, Any]:
    """Scan latest FBA inventory & inbound shipments for claim-eligible discrepancies."""
    has_inv = _table_exists(conn, "fact_inventory")
    has_ship = _table_exists(conn, "fact_shipment")
    if not has_inv and not has_ship:
        return {"available": False, "store_id": store_id, "message": "暂无库存或货件数据"}

    inventory_gaps: list[dict[str, Any]] = []
    total_gap_units = 0.0
    total_skus_checked = 0

    if has_inv:
        sid = _latest_source_id(conn, "fact_inventory", "record_type='fba_inventory'")
        if sid is None:
            sid = _latest_source_id(conn, "fact_inventory")
        if sid is not None:
            rows = conn.execute(
                """
                SELECT asin, msku, sku, product_name,
                       COALESCE(fba_available, 0),
                       COALESCE(fba_total, 0),
                       COALESCE(fba_in_transit, 0)
                FROM fact_inventory
                WHERE source_id = ?
                """,
                (sid,),
            ).fetchall()
            total_skus_checked = len(rows)
            for asin, msku, sku, pname, avail, total, transit in rows:
                avail_f = _num(avail)
                total_f = _num(total)
                transit_f = _num(transit)
                gap = total_f - (avail_f + transit_f)
                if gap >= min_gap:
                    est_val = round(gap * est_unit_value, 2)
                    total_gap_units += gap
                    inventory_gaps.append(
                        {
                            "asin": asin or "",
                            "msku": msku or "",
                            "sku": sku or msku or asin or "",
                            "productName": (pname or "")[:80],
                            "fbaAvailable": int(round(avail_f)),
                            "fbaInTransit": int(round(transit_f)),
                            "fbaTotal": int(round(total_f)),
                            "gapUnits": int(round(gap)),
                            "estClaimUsd": est_val,
                            "type": "预留/丢失差异",
                            "suggestion": "核对 Amazon 后台「预留/不可售/库存调整」报表，异常持续 >14 天发起开 Case 索赔",
                        }
                    )
            inventory_gaps.sort(key=lambda r: r["gapUnits"], reverse=True)

    overdue_shipments: list[dict[str, Any]] = []
    total_overdue_units = 0.0
    now = datetime.now()

    if has_ship:
        sid_ship = _latest_source_id(conn, "fact_shipment")
        if sid_ship is not None:
            s_rows = conn.execute(
                """
                SELECT shipment_id, shipment_status, shipment_eta, asin, msku, sku, COALESCE(shipment_units, 0)
                FROM fact_shipment
                WHERE source_id = ?
                """,
                (sid_ship,),
            ).fetchall()
            active_statuses = {"IN_TRANSIT", "SHIPPED", "RECEIVING", "WORKING", "CHECKED_IN", "DELIVERED"}
            for sh_id, st, eta, asin, msku, sku, units in s_rows:
                st_up = str(st or "").strip().upper()
                if st_up not in active_statuses:
                    continue
                eta_dt = _parse_eta_end(eta)
                if eta_dt is None:
                    continue
                overdue_days = (now - eta_dt).days
                units_f = _num(units)
                if overdue_days >= 1 and units_f > 0:
                    est_val = round(units_f * est_unit_value, 2)
                    total_overdue_units += units_f
                    overdue_shipments.append(
                        {
                            "shipmentId": sh_id or "",
                            "status": st_up,
                            "eta": str(eta or ""),
                            "overdueDays": int(overdue_days),
                            "asin": asin or "",
                            "msku": msku or "",
                            "sku": sku or msku or asin or "",
                            "units": int(round(units_f)),
                            "estClaimUsd": est_val,
                            "suggestion": "超过预计到达日仍未关闭，建议联系货代核实签收并在后台提交货件差异调查",
                        }
                    )
            overdue_shipments.sort(key=lambda r: (r["overdueDays"], r["units"]), reverse=True)

    total_gap_claim = round(total_gap_units * est_unit_value, 2)
    total_overdue_claim = round(total_overdue_units * est_unit_value, 2)
    return {
        "available": True,
        "store_id": store_id,
        "estUnitValue": est_unit_value,
        "totalSkusChecked": total_skus_checked,
        "gapSkuCount": len(inventory_gaps),
        "totalGapUnits": int(round(total_gap_units)),
        "totalGapClaimUsd": total_gap_claim,
        "overdueCount": len(overdue_shipments),
        "totalOverdueUnits": int(round(total_overdue_units)),
        "totalOverdueClaimUsd": total_overdue_claim,
        "totalEstClaimUsd": round(total_gap_claim + total_overdue_claim, 2),
        "inventoryGaps": inventory_gaps[:limit],
        "overdueShipments": overdue_shipments[:limit],
    }


def get_supply_chain_pipeline(
    conn: sqlite3.Connection,
    store_id: str = "UPBestKS",
    target_cover_days: int = 60,
    limit: int = 150,
) -> dict[str, Any]:
    """Build wimoor-style end-to-end inventory & replenishment pipeline from analytics.db."""
    if not _table_exists(conn, "fact_inventory"):
        return {"available": False, "store_id": store_id, "message": "暂无库存数据"}

    sid = _latest_source_id(conn, "fact_inventory", "record_type='erp_inventory'")
    if sid is None:
        sid = _latest_source_id(conn, "fact_inventory")
    if sid is None:
        return {"available": False, "store_id": store_id, "message": "未找到库存快照"}

    rows = conn.execute(
        """
        SELECT asin, msku, sku, product_name,
               COALESCE(fba_available, 0),
               COALESCE(fba_in_transit, 0),
               COALESCE(procurement_in_transit, 0),
               COALESCE(avg_daily_sales, 0)
        FROM fact_inventory
        WHERE source_id = ?
        """,
        (sid,),
    ).fetchall()

    # Fallback: estimate avg_daily_sales from last 30 days of fact_sales_daily if ERP snapshot lacks it
    sales_map: dict[str, float] = {}
    if _table_exists(conn, "fact_sales_daily"):
        for asin, units in conn.execute(
            """
            SELECT asin, SUM(COALESCE(units, 0))
            FROM fact_sales_daily
            WHERE sale_date >= (SELECT date(MAX(sale_date), '-29 day') FROM fact_sales_daily)
            GROUP BY asin
            """
        ).fetchall():
            if asin:
                sales_map[str(asin)] = _num(units) / 30.0

    # Aggregate shipment statuses
    status_counts: dict[str, int] = {}
    status_units: dict[str, int] = {}
    if _table_exists(conn, "fact_shipment"):
        sid_ship = _latest_source_id(conn, "fact_shipment")
        if sid_ship is not None:
            for st, cnt, u in conn.execute(
                """
                SELECT UPPER(COALESCE(shipment_status, 'UNKNOWN')), COUNT(*), SUM(COALESCE(shipment_units, 0))
                FROM fact_shipment
                WHERE source_id = ?
                GROUP BY UPPER(COALESCE(shipment_status, 'UNKNOWN'))
                """,
                (sid_ship,),
            ).fetchall():
                status_counts[st] = int(cnt or 0)
                status_units[st] = int(round(_num(u)))

    total_avail = 0.0
    total_fba_transit = 0.0
    total_proc_transit = 0.0
    bucket_counts = {"urgent": 0, "watch": 0, "healthy": 0, "overstock": 0, "nosales": 0}
    replenish_rows: list[dict[str, Any]] = []

    for asin, msku, sku, pname, avail, transit, proc, avg_d in rows:
        avail_f = max(0.0, _num(avail))
        transit_f = max(0.0, _num(transit))
        proc_f = max(0.0, _num(proc))
        daily_f = max(0.0, _num(avg_d))
        if daily_f <= 0 and asin:
            daily_f = sales_map.get(str(asin), 0.0)

        total_avail += avail_f
        total_fba_transit += transit_f
        total_proc_transit += proc_f
        pipeline_units = avail_f + transit_f + proc_f

        if daily_f <= 0:
            bucket = "nosales"
            cover_avail = None
            cover_total = None
            suggest_qty = 0
        else:
            cover_avail = round(avail_f / daily_f, 1)
            cover_total = round(pipeline_units / daily_f, 1)
            if cover_avail <= 15:
                bucket = "urgent"
            elif cover_avail <= 45:
                bucket = "watch"
            elif cover_avail <= 90:
                bucket = "healthy"
            else:
                bucket = "overstock"
            suggest_qty = max(0, int(round(daily_f * target_cover_days - pipeline_units)))

        bucket_counts[bucket] += 1
        if daily_f > 0 and (suggest_qty > 0 or bucket == "urgent"):
            replenish_rows.append(
                {
                    "asin": asin or "",
                    "msku": msku or "",
                    "sku": sku or msku or asin or "",
                    "productName": (pname or "")[:72],
                    "fbaAvailable": int(round(avail_f)),
                    "fbaInTransit": int(round(transit_f)),
                    "procurementInTransit": int(round(proc_f)),
                    "pipelineTotal": int(round(pipeline_units)),
                    "avgDailySales": round(daily_f, 2),
                    "coverDaysAvail": cover_avail,
                    "coverDaysTotal": cover_total,
                    "suggestOrderQty": suggest_qty,
                    "stage": "紧急补货" if bucket == "urgent" else "常规补货" if bucket == "watch" else "关注",
                }
            )

    replenish_rows.sort(
        key=lambda r: (
            0 if r["stage"] == "紧急补货" else 1,
            r["coverDaysAvail"] if r["coverDaysAvail"] is not None else 9999,
            -r["suggestOrderQty"],
        )
    )

    return {
        "available": True,
        "store_id": store_id,
        "targetCoverDays": target_cover_days,
        "totalSkus": len(rows),
        "totalAvailableUnits": int(round(total_avail)),
        "totalFbaTransitUnits": int(round(total_fba_transit)),
        "totalProcurementUnits": int(round(total_proc_transit)),
        "totalPipelineUnits": int(round(total_avail + total_fba_transit + total_proc_transit)),
        "bucketCounts": bucket_counts,
        "shipmentStatus": [
            {"status": st, "count": status_counts[st], "units": status_units[st]}
            for st in sorted(status_counts.keys())
        ],
        "replenishCount": len(replenish_rows),
        "totalSuggestedQty": int(sum(r["suggestOrderQty"] for r in replenish_rows)),
        "replenishRows": replenish_rows[:limit],
    }


def ensure_erp_suite_tables(conn: sqlite3.Connection) -> None:
    """Create tables for multi-platform channels (Lemon-Ecom), WMS (Greater/ModernWMS), and P2P POs (Odoo)."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS erp_channels (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            platform TEXT NOT NULL,
            shop_name TEXT NOT NULL,
            marketplace TEXT NOT NULL DEFAULT 'US',
            status TEXT NOT NULL DEFAULT 'active',
            monthly_target_usd REAL NOT NULL DEFAULT 0,
            notes TEXT DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE IF NOT EXISTS wms_warehouses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            wh_type TEXT NOT NULL DEFAULT 'FBA',
            country TEXT NOT NULL DEFAULT 'US',
            capacity INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'active',
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE IF NOT EXISTS wms_suppliers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            contact TEXT DEFAULT '',
            lead_time_days INTEGER NOT NULL DEFAULT 15,
            moq INTEGER NOT NULL DEFAULT 100,
            currency TEXT NOT NULL DEFAULT 'CNY',
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE IF NOT EXISTS wms_stock_moves (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            move_type TEXT NOT NULL,
            sku TEXT NOT NULL,
            warehouse_code TEXT NOT NULL,
            qty INTEGER NOT NULL,
            ref_no TEXT DEFAULT '',
            operator TEXT DEFAULT 'admin',
            note TEXT DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE IF NOT EXISTS erp_purchase_orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            po_no TEXT NOT NULL UNIQUE,
            supplier_name TEXT NOT NULL,
            sku TEXT NOT NULL,
            qty INTEGER NOT NULL,
            unit_cost REAL NOT NULL DEFAULT 0,
            total_amount REAL NOT NULL DEFAULT 0,
            currency TEXT NOT NULL DEFAULT 'CNY',
            status TEXT NOT NULL DEFAULT 'draft',
            eta_date TEXT DEFAULT '',
            note TEXT DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        """
    )
    conn.commit()


def _rows_as_dicts(cursor: sqlite3.Cursor) -> list[dict[str, Any]]:
    cols = [d[0] for d in cursor.description]
    return [dict(zip(cols, row)) for row in cursor.fetchall()]


def manage_erp_suite(
    conn: sqlite3.Connection,
    section: str = "overview",
    action: str = "list",
    payload: dict[str, Any] | None = None,
    store_id: str = "UPBestKS",
) -> dict[str, Any]:
    """Unified CRUD handler for Lemon-Ecom channels, Greater/ModernWMS, ERP-Go TMS, and Odoo P2P POs."""
    ensure_erp_suite_tables(conn)
    data = payload or {}
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    if section == "overview":
        return {
            "ok": True,
            "store_id": store_id,
            "counts": {
                "channels": conn.execute("SELECT COUNT(*) FROM erp_channels").fetchone()[0],
                "warehouses": conn.execute("SELECT COUNT(*) FROM wms_warehouses").fetchone()[0],
                "suppliers": conn.execute("SELECT COUNT(*) FROM wms_suppliers").fetchone()[0],
                "stock_moves": conn.execute("SELECT COUNT(*) FROM wms_stock_moves").fetchone()[0],
                "purchase_orders": conn.execute("SELECT COUNT(*) FROM erp_purchase_orders").fetchone()[0],
            },
        }

    if section == "channels":
        if action == "create":
            conn.execute(
                """INSERT INTO erp_channels (platform, shop_name, marketplace, status, monthly_target_usd, notes, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    str(data.get("platform") or "Amazon").strip(),
                    str(data.get("shop_name") or "").strip(),
                    str(data.get("marketplace") or "US").strip().upper(),
                    str(data.get("status") or "active").strip(),
                    _num(data.get("monthly_target_usd")),
                    str(data.get("notes") or "").strip(),
                    now,
                ),
            )
            conn.commit()
        elif action == "delete" and data.get("id"):
            conn.execute("DELETE FROM erp_channels WHERE id=?", (int(data["id"]),))
            conn.commit()
        rows = _rows_as_dicts(conn.execute("SELECT * FROM erp_channels ORDER BY id DESC"))
        return {"ok": True, "section": section, "rows": rows}

    if section == "warehouses":
        if action == "create":
            conn.execute(
                """INSERT OR REPLACE INTO wms_warehouses (code, name, wh_type, country, capacity, status, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    str(data.get("code") or "").strip().upper(),
                    str(data.get("name") or "").strip(),
                    str(data.get("wh_type") or "FBA").strip(),
                    str(data.get("country") or "US").strip().upper(),
                    int(_num(data.get("capacity"))),
                    str(data.get("status") or "active").strip(),
                    now,
                ),
            )
            conn.commit()
        elif action == "delete" and data.get("id"):
            conn.execute("DELETE FROM wms_warehouses WHERE id=?", (int(data["id"]),))
            conn.commit()
        rows = _rows_as_dicts(conn.execute("SELECT * FROM wms_warehouses ORDER BY id DESC"))
        return {"ok": True, "section": section, "rows": rows}

    if section == "suppliers":
        if action == "create":
            conn.execute(
                """INSERT OR REPLACE INTO wms_suppliers (code, name, contact, lead_time_days, moq, currency, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    str(data.get("code") or "").strip().upper(),
                    str(data.get("name") or "").strip(),
                    str(data.get("contact") or "").strip(),
                    max(1, int(_num(data.get("lead_time_days") or 15))),
                    max(1, int(_num(data.get("moq") or 100))),
                    str(data.get("currency") or "CNY").strip().upper(),
                    now,
                ),
            )
            conn.commit()
        elif action == "delete" and data.get("id"):
            conn.execute("DELETE FROM wms_suppliers WHERE id=?", (int(data["id"]),))
            conn.commit()
        rows = _rows_as_dicts(conn.execute("SELECT * FROM wms_suppliers ORDER BY id DESC"))
        return {"ok": True, "section": section, "rows": rows}

    if section == "stock_moves":
        if action == "create":
            conn.execute(
                """INSERT INTO wms_stock_moves (move_type, sku, warehouse_code, qty, ref_no, operator, note, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    str(data.get("move_type") or "INBOUND").strip().upper(),
                    str(data.get("sku") or "").strip(),
                    str(data.get("warehouse_code") or "FBA-US").strip().upper(),
                    int(_num(data.get("qty"))),
                    str(data.get("ref_no") or "").strip(),
                    str(data.get("operator") or "admin").strip(),
                    str(data.get("note") or "").strip(),
                    now,
                ),
            )
            conn.commit()
        rows = _rows_as_dicts(conn.execute("SELECT * FROM wms_stock_moves ORDER BY id DESC LIMIT 200"))
        return {"ok": True, "section": section, "rows": rows}

    if section == "purchase_orders":
        if action == "create":
            qty = max(1, int(_num(data.get("qty") or 1)))
            unit_cost = max(0.0, _num(data.get("unit_cost") or 0))
            po_no = str(data.get("po_no") or f"PO-{datetime.now().strftime('%Y%m%d%H%M%S')}").strip()
            conn.execute(
                """INSERT OR REPLACE INTO erp_purchase_orders
                   (po_no, supplier_name, sku, qty, unit_cost, total_amount, currency, status, eta_date, note, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    po_no,
                    str(data.get("supplier_name") or "").strip(),
                    str(data.get("sku") or "").strip(),
                    qty,
                    unit_cost,
                    round(qty * unit_cost, 2),
                    str(data.get("currency") or "CNY").strip().upper(),
                    str(data.get("status") or "draft").strip().lower(),
                    str(data.get("eta_date") or "").strip(),
                    str(data.get("note") or "").strip(),
                    now,
                ),
            )
            conn.commit()
        elif action == "update_status" and data.get("id") and data.get("status"):
            conn.execute(
                "UPDATE erp_purchase_orders SET status=?, updated_at=? WHERE id=?",
                (str(data["status"]).strip().lower(), now, int(data["id"])),
            )
            conn.commit()
        elif action == "delete" and data.get("id"):
            conn.execute("DELETE FROM erp_purchase_orders WHERE id=?", (int(data["id"]),))
            conn.commit()
        rows = _rows_as_dicts(conn.execute("SELECT * FROM erp_purchase_orders ORDER BY id DESC LIMIT 200"))
        return {"ok": True, "section": section, "rows": rows}

    raise ValueError(f"Unknown ERP suite section: {section}")
