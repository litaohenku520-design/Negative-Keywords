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
