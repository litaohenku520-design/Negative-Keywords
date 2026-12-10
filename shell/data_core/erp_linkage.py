"""Cross-module ERP linkage: Stock x Ad throttling/boosting, SKU profit, and audit log."""

from __future__ import annotations

import json
import sqlite3
import uuid
from pathlib import Path
from typing import Any

from core.schema import ensure_additive_schema


def _load_inventory_snapshot(store_id: str | None, plugin_root: Path | None) -> dict[str, Any] | None:
    if not store_id or not plugin_root:
        return None
    snap_path = plugin_root / "tools" / "erp-workbench" / "server" / "data" / "inventory-sales" / store_id / "inventory-sales-result.json"
    if not snap_path.is_file():
        return None
    try:
        return json.loads(snap_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def _table_exists(db: sqlite3.Connection, table: str) -> bool:
    return (
        db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()
        is not None
    )


def _latest_source_id(db: sqlite3.Connection, report_type: str) -> int | None:
    if not _table_exists(db, "source_files"):
        return None
    row = db.execute(
        "SELECT id FROM source_files WHERE report_type=? ORDER BY id DESC LIMIT 1", (report_type,)
    ).fetchone()
    return int(row[0]) if row else None


def get_stock_ad_linkage(
    db: sqlite3.Connection,
    danger_days: int = 15,
    overstock_days: int = 90,
    store_id: str | None = None,
    plugin_root: Path | None = None,
) -> dict[str, Any]:
    """Detect stockout-risk SKUs still burning ad spend and overstock SKUs needing ad push.

    Available days strictly uses fba_available / avg_daily_sales (excluding reserved transit).
    Distinct campaigns/ad groups are never collapsed by ASIN/SKU.
    """
    ensure_additive_schema(db)
    inv_source = _latest_source_id(db, "fba_inventory") or _latest_source_id(db, "restock")
    ad_source = _latest_source_id(db, "ad_products")
    if not inv_source or not ad_source:
        snap = _load_inventory_snapshot(store_id, plugin_root)
        if not snap or not snap.get("rows"):
            return {
                "available": False,
                "throttleCount": 0,
                "boostCount": 0,
                "throttleAlerts": [],
                "boostOpportunities": [],
            }
        throttle: list[dict[str, Any]] = []
        boost: list[dict[str, Any]] = []
        for r in snap.get("rows") or []:
            avg = float(r.get("avgDailySales") or 0)
            avail = float(r.get("fbaAvailable") or 0)
            if avg <= 0:
                continue
            fba_days = round(avail / avg)
            spend = float(r.get("adSpend") or 0)
            ad_sales = float(r.get("adRevenue") or 0)
            entry = {
                "portfolio": " | ".join(r.get("portfolioNames") or []),
                "campaign": str(r.get("campaignName") or "-"),
                "adGroup": str(r.get("adGroupName") or ""),
                "sku": str(r.get("sku") or r.get("msku") or ""),
                "asin": str(r.get("asin") or ""),
                "fbaAvailable": avail,
                "avgDailySales": avg,
                "fbaDays": fba_days,
                "adSpend": round(spend, 2),
                "adSales": round(ad_sales, 2),
                "acos": round(spend / ad_sales, 4) if ad_sales > 0 else None,
            }
            if fba_days <= danger_days and spend > 0:
                entry["action"] = "降预算/降竞价控流速（防断货掉权重）"
                throttle.append(entry)
            elif fba_days > overstock_days and spend < 10:
                entry["action"] = "可适度加预算/放量清库"
                boost.append(entry)
        throttle.sort(key=lambda x: (-x["adSpend"], x["fbaDays"]))
        boost.sort(key=lambda x: (-x["fbaDays"], x["adSpend"]))
        return {
            "available": True,
            "source": "inventory-sales-snapshot",
            "throttleCount": len(throttle),
            "boostCount": len(boost),
            "throttleAlerts": throttle[:100],
            "boostOpportunities": boost[:100],
        }

    inv_by_key: dict[str, dict[str, Any]] = {}
    for r in db.execute(
        """SELECT sku, msku, asin, fba_available, avg_daily_sales
           FROM fact_inventory WHERE source_id=?""",
        (inv_source,),
    ):
        avail = float(r[3] or 0)
        avg = float(r[4] or 0)
        fba_days = round(avail / avg) if avg > 0 else None
        payload = {"sku": r[0] or "", "msku": r[1] or "", "asin": r[2] or "", "fbaAvailable": avail, "avgDailySales": avg, "fbaDays": fba_days}
        for k in (r[0], r[1], r[2]):
            if k:
                inv_by_key[str(k).strip().lower()] = payload

    throttle: list[dict[str, Any]] = []
    boost: list[dict[str, Any]] = []
    for r in db.execute(
        """SELECT portfolio, campaign, ad_group, sku, asin, spend, ad_sales
           FROM fact_ad_products WHERE source_id=?""",
        (ad_source,),
    ):
        sku, asin = (r[3] or "").strip(), (r[4] or "").strip()
        inv = inv_by_key.get(sku.lower()) or inv_by_key.get(asin.lower())
        if not inv or inv["fbaDays"] is None:
            continue
        spend = float(r[5] or 0)
        ad_sales = float(r[6] or 0)
        fba_days = inv["fbaDays"]
        entry = {
            "portfolio": r[0] or "",
            "campaign": r[1] or "",
            "adGroup": r[2] or "",
            "sku": sku or inv["sku"],
            "asin": asin or inv["asin"],
            "fbaAvailable": inv["fbaAvailable"],
            "avgDailySales": inv["avgDailySales"],
            "fbaDays": fba_days,
            "adSpend": round(spend, 2),
            "adSales": round(ad_sales, 2),
            "acos": round(spend / ad_sales, 4) if ad_sales > 0 else None,
        }
        if fba_days <= danger_days and spend > 0:
            entry["action"] = "降预算/降竞价控流速（防断货掉权重）"
            throttle.append(entry)
        elif fba_days > overstock_days and spend < 10:
            entry["action"] = "可适度加预算/放量清库"
            boost.append(entry)

    throttle.sort(key=lambda x: (-x["adSpend"], x["fbaDays"]))
    boost.sort(key=lambda x: (-x["fbaDays"], x["adSpend"]))
    return {
        "available": True,
        "throttleCount": len(throttle),
        "boostCount": len(boost),
        "throttleAlerts": throttle[:100],
        "boostOpportunities": boost[:100],
    }


def get_profit_summary(
    db: sqlite3.Connection,
    days: int = 30,
    store_id: str | None = None,
    plugin_root: Path | None = None,
) -> dict[str, Any]:
    """Estimate store and SKU net profit from sales, ad spend, and dim_product costs."""
    ensure_additive_schema(db)
    units_src = _latest_source_id(db, "sales_daily") if _table_exists(db, "fact_sales_daily") else None
    amt_src = _latest_source_id(db, "sales_amount") if _table_exists(db, "fact_sales_daily") else None
    ad_src = _latest_source_id(db, "ad_products") if _table_exists(db, "fact_ad_products") else None

    sku_stats: dict[str, dict[str, Any]] = {}
    last_date: str | None = None
    if units_src:
        last_date_row = db.execute(
            "SELECT MAX(sale_date) FROM fact_sales_daily WHERE source_id=?", (units_src,)
        ).fetchone()
        last_date = last_date_row[0] if last_date_row else None

    if units_src and last_date:
        for r in db.execute(
            """SELECT COALESCE(NULLIF(sku,''), NULLIF(msku,''), asin) AS k,
                      MAX(sku), MAX(asin), SUM(units), SUM(COALESCE(sales_amount, 0))
               FROM fact_sales_daily
               WHERE source_id=? AND sale_date >= date(?, ?)
               GROUP BY k""",
            (units_src, last_date, f"-{max(1, days) - 1} days"),
        ):
            if not r[0]:
                continue
            key = str(r[0]).strip().lower()
            sku_stats[key] = {
                "sku": r[1] or r[0],
                "asin": r[2] or "",
                "units": float(r[3] or 0),
                "revenue": float(r[4] or 0),
                "adSpend": 0.0,
            }

        if amt_src:
            amt_last = db.execute(
                "SELECT MAX(sale_date) FROM fact_sales_daily WHERE source_id=?", (amt_src,)
            ).fetchone()[0]
            if amt_last:
                for r in db.execute(
                    """SELECT COALESCE(NULLIF(sku,''), NULLIF(msku,''), asin) AS k, SUM(sales_amount)
                       FROM fact_sales_daily
                       WHERE source_id=? AND sale_date >= date(?, ?)
                       GROUP BY k""",
                    (amt_src, amt_last, f"-{max(1, days) - 1} days"),
                ):
                    if r[0]:
                        key = str(r[0]).strip().lower()
                        if key in sku_stats:
                            sku_stats[key]["revenue"] = float(r[1] or 0)

        if ad_src:
            for r in db.execute(
                "SELECT sku, asin, SUM(spend) FROM fact_ad_products WHERE source_id=? GROUP BY sku, asin",
                (ad_src,),
            ):
                k_sku = (r[0] or "").strip().lower()
                k_asin = (r[1] or "").strip().lower()
                spend = float(r[2] or 0)
                if k_sku in sku_stats:
                    sku_stats[k_sku]["adSpend"] += spend
                elif k_asin:
                    for item in sku_stats.values():
                        if item["asin"].lower() == k_asin:
                            item["adSpend"] += spend
                            break
    else:
        snap = _load_inventory_snapshot(store_id, plugin_root)
        if not snap or not snap.get("rows"):
            return {"available": False, "rows": []}
        days = int(snap.get("dataDays") or days)
        last_date = str(snap.get("generatedAt") or "")[:10] or "最新快照"
        seen_products: set[str] = set()
        for r in snap.get("rows") or []:
            sku_val = str(r.get("sku") or r.get("msku") or r.get("asin") or "").strip()
            if not sku_val:
                continue
            key = sku_val.lower()
            ident = "|".join([str(r.get("site") or ""), str(r.get("shop") or ""), str(r.get("asin") or ""), str(r.get("msku") or ""), str(r.get("sku") or "")])
            entry = sku_stats.setdefault(key, {"sku": sku_val, "asin": str(r.get("asin") or ""), "units": 0.0, "revenue": 0.0, "adSpend": 0.0})
            if ident not in seen_products:
                seen_products.add(ident)
                entry["units"] += float(r.get("totalSales") or 0)
                entry["revenue"] += float(r.get("totalRevenue") or 0)
            entry["adSpend"] += float(r.get("adSpend") or 0)

    costs: dict[str, dict[str, float]] = {}
    for r in db.execute(
        "SELECT sku, asin, unit_cost, shipping_cost, fba_fee, referral_rate FROM dim_product"
    ):
        c = {
            "unit_cost": float(r[2] or 0),
            "shipping_cost": float(r[3] or 0),
            "fba_fee": float(r[4] or 0),
            "referral_rate": float(r[5] if r[5] is not None else 0.15),
            "has_cost": r[2] is not None,
        }
        if r[0]:
            k0 = str(r[0]).strip().lower()
            if k0 not in costs or c["has_cost"]:
                costs[k0] = c
        if r[1]:
            k1 = str(r[1]).strip().lower()
            if k1 not in costs or c["has_cost"]:
                costs[k1] = c

    rows = []
    totals = {"units": 0.0, "revenue": 0.0, "adSpend": 0.0, "cogs": 0.0, "platformFees": 0.0, "netProfit": 0.0, "withCostCount": 0}
    for key, item in sku_stats.items():
        c = costs.get(key) or costs.get(item["asin"].lower())
        unit_cost = c["unit_cost"] if c else 0.0
        ship_cost = c["shipping_cost"] if c else 0.0
        fba_fee = c["fba_fee"] if c else 0.0
        ref_rate = c["referral_rate"] if c else 0.15
        cogs = item["units"] * (unit_cost + ship_cost)
        platform_fees = item["units"] * fba_fee + item["revenue"] * ref_rate
        net_profit = item["revenue"] - item["adSpend"] - cogs - platform_fees
        if c and c["has_cost"]:
            totals["withCostCount"] += 1
        totals["units"] += item["units"]
        totals["revenue"] += item["revenue"]
        totals["adSpend"] += item["adSpend"]
        totals["cogs"] += cogs
        totals["platformFees"] += platform_fees
        totals["netProfit"] += net_profit
        rows.append({
            "sku": item["sku"],
            "asin": item["asin"],
            "units": round(item["units"], 2),
            "revenue": round(item["revenue"], 2),
            "adSpend": round(item["adSpend"], 2),
            "cogs": round(cogs, 2),
            "platformFees": round(platform_fees, 2),
            "netProfit": round(net_profit, 2),
            "hasCost": bool(c and c["has_cost"]),
        })

    rows.sort(key=lambda x: x["netProfit"])
    return {
        "available": True,
        "days": days,
        "lastDate": last_date,
        "skuCount": len(rows),
        "withCostCount": totals["withCostCount"],
        "totalUnits": round(totals["units"], 2),
        "totalRevenue": round(totals["revenue"], 2),
        "totalAdSpend": round(totals["adSpend"], 2),
        "totalCogs": round(totals["cogs"], 2),
        "totalPlatformFees": round(totals["platformFees"], 2),
        "estimatedNetProfit": round(totals["netProfit"], 2),
        "tacos": round(totals["adSpend"] / totals["revenue"], 4) if totals["revenue"] > 0 else None,
        "rows": rows[:100],
    }


def record_action_audit(
    db: sqlite3.Connection,
    store_id: str,
    module: str,
    action_type: str,
    target_key: str,
    summary: str,
    payload: dict[str, Any],
    status: str = "pending",
) -> str:
    ensure_additive_schema(db)
    action_id = uuid.uuid4().hex[:12]
    db.execute(
        """INSERT INTO action_audit_log (action_id, store_id, module, action_type, target_key, summary, payload_json, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (action_id, store_id, module, action_type, target_key, summary, json.dumps(payload, ensure_ascii=False), status),
    )
    db.commit()
    return action_id


def list_action_audits(db: sqlite3.Connection, store_id: str, limit: int = 100) -> list[dict[str, Any]]:
    ensure_additive_schema(db)
    rows = db.execute(
        """SELECT action_id, store_id, module, action_type, target_key, summary, payload_json, status, created_at, executed_at
           FROM action_audit_log WHERE store_id=? ORDER BY created_at DESC LIMIT ?""",
        (store_id, limit),
    ).fetchall()
    result = []
    for r in rows:
        try:
            payload = json.loads(r[6] or "{}")
        except json.JSONDecodeError:
            payload = {}
        result.append({
            "actionId": r[0],
            "storeId": r[1],
            "module": r[2],
            "actionType": r[3],
            "targetKey": r[4],
            "summary": r[5],
            "payload": payload,
            "status": r[7],
            "createdAt": r[8],
            "executedAt": r[9],
        })
    return result


def update_action_audit_status(db: sqlite3.Connection, action_id: str, status: str) -> bool:
    ensure_additive_schema(db)
    if status == "executed":
        cur = db.execute(
            "UPDATE action_audit_log SET status=?, executed_at=CURRENT_TIMESTAMP WHERE action_id=?",
            (status, action_id),
        )
    else:
        cur = db.execute(
            "UPDATE action_audit_log SET status=? WHERE action_id=?",
            (status, action_id),
        )
    db.commit()
    return cur.rowcount > 0


def _read_json_safe(path: Path) -> Any:
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def get_workspace_summary(store_id: str, plugin_root: Path) -> dict[str, Any]:
    """Aggregate real saved state across all Discover amzn pages for one store."""
    modules: list[dict[str, Any]] = []

    # 1. 库存销售分析 (erp-workbench)
    inv_snap = _load_inventory_snapshot(store_id, plugin_root)
    if inv_snap:
        s = inv_snap.get("summary") or {}
        modules.append({
            "key": "erp-workbench",
            "title": "库存销售分析",
            "status": "ready",
            "metric": f"{inv_snap.get('totalSkus', 0)} 个商品 · 缺货 {s.get('dangerCount', 0)} / 预警 {s.get('warningCount', 0)}",
            "detail": f"周期 {inv_snap.get('dataDays', 30)} 天 · 总销量 {round(float(s.get('totalSales') or 0))} · 广告花费 ${float(s.get('totalAdSpend') or 0):.2f}",
            "updatedAt": str(inv_snap.get("generatedAt") or "")[:19].replace("T", " "),
        })
    else:
        modules.append({"key": "erp-workbench", "title": "库存销售分析", "status": "empty", "metric": "未上传报表", "detail": "请上传赛狐销售/库存报表", "updatedAt": "-"})

    # 2. 否词助手 (neg-keyword)
    neg_cfg = _read_json_safe(plugin_root / "tools" / "neg-keyword" / "stores" / store_id / "rules_config.json") or _read_json_safe(plugin_root / "tools" / "neg-keyword" / "rules_config.json")
    if isinstance(neg_cfg, dict):
        mg = len(neg_cfg.get("model_groups") or [])
        db_brands = len(neg_cfg.get("deny_brands") or [])
        dm = len(neg_cfg.get("deny_models") or [])
        modules.append({
            "key": "neg",
            "title": "否词助手",
            "status": "ready",
            "metric": f"机型组 {mg} · 拦截品牌 {db_brands} · 否词机型 {dm}",
            "detail": "规则库已就绪，可直接批量分类搜索词",
            "updatedAt": "已同步",
        })
    else:
        modules.append({"key": "neg", "title": "否词助手", "status": "empty", "metric": "暂无规则", "detail": "未检测到规则配置", "updatedAt": "-"})

    # 3. 运营计划 (ops-planner)
    planner = _read_json_safe(plugin_root / "tools" / "ops-planner" / "server" / "data" / "planner_data.json")
    if isinstance(planner, dict):
        tasks = planner.get("tasks") or planner.get("items") or []
        done = sum(1 for t in tasks if isinstance(t, dict) and (t.get("done") or t.get("status") == "done"))
        modules.append({
            "key": "planner",
            "title": "运营计划",
            "status": "ready",
            "metric": f"共 {len(tasks)} 项任务 · 已完成 {done}",
            "detail": f"待处理 {max(0, len(tasks) - done)} 项",
            "updatedAt": str(planner.get("updatedAt") or "已加载"),
        })
    else:
        modules.append({"key": "planner", "title": "运营计划", "status": "empty", "metric": "暂无任务", "detail": "未检测到运营计划数据", "updatedAt": "-"})

    # 4. 广告数据汇总 / 周广告复盘 / 销售采购 / 产品库 / 月报
    other_checks = [
        ("ad-scout", "广告数据汇总", plugin_root / "tools" / "ad-scout" / "server" / "data" / "ad_analytics.json"),
        ("weekly-planner", "周广告复盘优化", plugin_root / "tools" / "weekly-planner" / "server" / "data" / "optimization_log.json"),
        ("sales-hub", "销售采购与补货", plugin_root / "tools" / "sales-hub" / "server" / "data"),
        ("product-hub", "产品库", plugin_root / "tools" / "product-hub" / "server" / "data"),
        ("monthly-report", "月报汇总", plugin_root / "tools" / "monthly-report" / "server" / "data" / "params.json"),
    ]
    for key, title, target in other_checks:
        exists = target.is_file() or (target.is_dir() and any(target.iterdir()))
        modules.append({
            "key": key,
            "title": title,
            "status": "ready" if exists else "empty",
            "metric": "已有本地数据" if exists else "待导入数据",
            "detail": f"数据源: {target.name}" if exists else "请进入对应页面导入报表",
            "updatedAt": "可用" if exists else "-",
        })

    return {"storeId": store_id, "modules": modules}
