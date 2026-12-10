# -*- coding: utf-8 -*-
"""
UPBestKS 美国站评价与差评统计服务
================================
为 Discover amzn 工作台「评价与差评统计」页面提供结构化数据：
- 自动定位最新一期 `UPBestKS US 评分与差评可视化*.xlsx`
- 解析 `评分与差评明细`、`1-4星评价归类底表` 并实时计算全店汇总指标与痛点排行
"""
from __future__ import annotations

import os
import re
from datetime import datetime
from pathlib import Path
from typing import Any

import openpyxl

REVIEW_DIR = Path(r"C:\Users\admin\Desktop\UPBestKS 评价")

ISSUE_COLUMNS: list[tuple[int, str]] = [
    (10, "不支持MagSafe/无线充电"),
    (11, "卡槽/现金位设计"),
    (12, "支架功能不稳/无效"),
    (13, "磁吸扣遮挡按键/指纹"),
    (14, "磁吸扣吸力/贴合缝隙"),
    (15, "材质手感/边缘磨损"),
    (16, "闭合时内侧按键不便"),
    (17, "机身偏厚重/转轴偏硬"),
    (18, "摄像头保护不足"),
    (19, "外观平淡/缺挂绳孔"),
    (20, "颜色色差/孔位遮挡"),
    (21, "磁铁干扰S-Pen"),
]


def _find_latest_workbook() -> Path | None:
    if not REVIEW_DIR.exists():
        return None
    candidates = sorted(
        REVIEW_DIR.glob("UPBestKS US 评分与差评可视化*.xlsx"),
        key=lambda p: (p.stat().st_mtime, p.name),
        reverse=True,
    )
    # 忽略 Excel 临时锁文件 ~$
    for p in candidates:
        if not p.name.startswith("~$"):
            return p
    return None


def _num(val: Any, default: float = 0.0) -> float:
    if val is None or isinstance(val, str) and val.startswith("="):
        return default
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _int(val: Any, default: int = 0) -> int:
    return int(round(_num(val, float(default))))


def get_review_audit_state(store_id: str | None = None, file_path: str | None = None) -> dict[str, Any]:
    sid = (store_id or "").strip() or "UPBestKS"
    if sid != "UPBestKS" and not file_path:
        return {
            "supported": False,
            "storeId": sid,
            "message": f"当前店铺 ({sid}) 暂未接入评价与差评统计表，请切换至「UPBestKS (美国站)」查看。",
            "summary": {},
            "models": [],
            "categories": [],
            "reviews": [],
        }

    wb_path = Path(file_path) if file_path else _find_latest_workbook()
    if not wb_path or not wb_path.exists():
        return {
            "supported": True,
            "storeId": sid,
            "exists": False,
            "message": f"未在目录 {REVIEW_DIR} 找到《UPBestKS US 评分与差评可视化*.xlsx》文件。",
            "summary": {},
            "models": [],
            "categories": [],
            "reviews": [],
        }

    wb = openpyxl.load_workbook(wb_path, data_only=False)
    ws_detail = wb["评分与差评明细"]
    ws_base = wb["1-4星评价归类底表"]

    models: list[dict[str, Any]] = []
    cat_totals: dict[str, int] = {name: 0 for _, name in ISSUE_COLUMNS}

    for r in range(3, ws_detail.max_row + 1):
        model_name = ws_detail.cell(r, 1).value
        if not model_name or str(model_name).startswith("TOL"):
            continue

        parent_asin = str(ws_detail.cell(r, 2).value or "").strip()
        rating = round(_num(ws_detail.cell(r, 3).value), 2)
        review_count = _int(ws_detail.cell(r, 4).value)
        sales_30d = _int(ws_detail.cell(r, 5).value)
        collected_count = _int(ws_detail.cell(r, 6).value)
        star13_count = _int(ws_detail.cell(r, 7).value)
        star4_count = _int(ws_detail.cell(r, 8).value)
        issue_skus = str(ws_detail.cell(r, 9).value or "—").strip()

        issues: dict[str, int] = {}
        row_issue_sum = 0
        for col_idx, cat_name in ISSUE_COLUMNS:
            cnt = _int(ws_detail.cell(r, col_idx).value)
            if cnt > 0:
                issues[cat_name] = cnt
                cat_totals[cat_name] += cnt
                row_issue_sum += cnt

        models.append({
            "key": parent_asin or str(model_name),
            "model": str(model_name),
            "parentAsin": parent_asin,
            "rating": rating,
            "reviewCount": review_count,
            "sales30d": sales_30d,
            "collectedCount": collected_count,
            "star13Count": star13_count,
            "star4Count": star4_count,
            "star5Count": max(0, collected_count - star13_count - star4_count),
            "issueSkus": issue_skus,
            "totalIssues": row_issue_sum,
            "issues": issues,
        })

    total_issues = sum(cat_totals.values())
    sorted_cats = sorted(cat_totals.items(), key=lambda kv: (-kv[1], kv[0]))
    categories: list[dict[str, Any]] = []
    cum = 0.0
    for name, cnt in sorted_cats:
        ratio = (cnt / total_issues) if total_issues > 0 else 0.0
        cum += ratio
        categories.append({
            "name": name,
            "count": cnt,
            "ratio": round(ratio, 4),
            "cumRatio": round(cum, 4),
        })

    reviews: list[dict[str, Any]] = []
    for r in range(2, ws_base.max_row + 1):
        seq = ws_base.cell(r, 1).value
        if seq is None:
            continue
        reviews.append({
            "key": f"rev-{seq}",
            "seq": _int(seq),
            "model": str(ws_base.cell(r, 2).value or ""),
            "parentAsin": str(ws_base.cell(r, 3).value or ""),
            "childAsin": str(ws_base.cell(r, 4).value or ""),
            "sku": str(ws_base.cell(r, 5).value or ""),
            "star": _int(ws_base.cell(r, 6).value),
            "reviewType": str(ws_base.cell(r, 7).value or ""),
            "tags": str(ws_base.cell(r, 8).value or ""),
            "summaryCn": str(ws_base.cell(r, 9).value or ""),
            "titleEn": str(ws_base.cell(r, 10).value or ""),
            "bodyEn": str(ws_base.cell(r, 11).value or ""),
        })

    # 最新评价排在前面方便查看
    reviews.sort(key=lambda x: x["seq"], reverse=True)

    rated = [m["rating"] for m in models if m["rating"] > 0]
    total_reviews = sum(m["reviewCount"] for m in models)
    total_sales_30d = sum(m["sales30d"] for m in models)
    total_collected = sum(m["collectedCount"] for m in models)
    total_star13 = sum(m["star13Count"] for m in models)
    total_star4 = sum(m["star4Count"] for m in models)
    total_star5 = max(0, total_collected - total_star13 - total_star4)
    top3_sum = sum(c["count"] for c in categories[:3])
    top3_ratio = round(top3_sum / total_issues, 4) if total_issues > 0 else 0.0

    mtime_str = datetime.fromtimestamp(wb_path.stat().st_mtime).strftime("%Y-%m-%d %H:%M")

    return {
        "supported": True,
        "exists": True,
        "storeId": sid,
        "fileName": wb_path.name,
        "filePath": str(wb_path),
        "updatedAt": mtime_str,
        "summary": {
            "totalModels": len(models),
            "ratedModels": len(rated),
            "avgRating": round(sum(rated) / len(rated), 2) if rated else 0.0,
            "minRating": min(rated) if rated else 0.0,
            "maxRating": max(rated) if rated else 0.0,
            "totalReviews": total_reviews,
            "totalSales30d": total_sales_30d,
            "totalCollected": total_collected,
            "star5Count": total_star5,
            "star4Count": total_star4,
            "star13Count": total_star13,
            "totalIssues": total_issues,
            "top3Ratio": top3_ratio,
            "lowRatingCount": sum(1 for m in models if 0 < m["rating"] <= 4.4),
        },
        "models": models,
        "categories": categories,
        "reviews": reviews,
    }
