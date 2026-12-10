# -*- coding: utf-8 -*-
"""
UPBestKS 月报汇总 MCP App Server (stdio JSON-RPC 2.0)
"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

import pandas as pd

if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

_MCP_STDOUT = sys.stdout
sys.stdout = sys.stderr

SERVER_DIR = Path(__file__).resolve().parent
DATA_DIR = SERVER_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
STORE_ID = os.environ.get("DISCOVER_STORE_ID", "UPBestKS").strip() or "UPBestKS"
STORE_DATA_DIR = Path(os.environ["DISCOVER_STORE_DATA_DIR"]) if os.environ.get("DISCOVER_STORE_DATA_DIR") else DATA_DIR
STORE_DATA_DIR.mkdir(parents=True, exist_ok=True)
PARAMS_FILE = STORE_DATA_DIR / "params.json"
APP_HTML_PATH = SERVER_DIR / "dist" / "app.html"
REPORT_DIR = Path(r"C:\Users\admin\DeskBox\UPBestKS-Clyfen\UPBestKS\UPBestKS月报")
FALLBACK_REPORT_DIR = Path(r"D:\反重力\UPBestKS\UPBestKS月报")
CLYFEN_REPORT_DIR = Path(r"C:\Users\admin\Desktop\CLY月报周报\日报")

APP_URI = "ui://upbestks-monthly-report/app.html"
SERVER_NAME = "upbestks-monthly-report"
SERVER_VERSION = "1.0.0"

DEFAULT_PARAMS = {
    "fbaFee": 3.74,
    "cogsAndHead": 2.00,
    "commissionRate": 0.15,
    "fxRate": 6.60,
}


def load_params() -> dict:
    if PARAMS_FILE.exists():
        try:
            saved = json.loads(PARAMS_FILE.read_text(encoding="utf-8"))
            return {**DEFAULT_PARAMS, **{k: float(v) for k, v in saved.items() if k in DEFAULT_PARAMS}}
        except Exception:
            pass
    return dict(DEFAULT_PARAMS)


def save_params(p: dict) -> dict:
    merged = {**DEFAULT_PARAMS}
    for k in DEFAULT_PARAMS:
        if k in p and p[k] is not None:
            merged[k] = float(p[k])
    PARAMS_FILE.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
    return merged


def discover_month_files() -> list[dict]:
    candidate_dirs = [STORE_DATA_DIR]
    sid_upper = STORE_ID.upper()
    if sid_upper in ("UPBESTKS", "DEFAULT"):
        candidate_dirs.extend([REPORT_DIR, FALLBACK_REPORT_DIR])
    elif sid_upper == "CLYFEN":
        candidate_dirs.append(CLYFEN_REPORT_DIR)

    seen_names: set[str] = set()
    files: list[Path] = []
    for d in candidate_dirs:
        if not d.exists():
            continue
        for pat in (
            "产品分析-MSKU-列表-汇总-*.xlsx",
            "产品分析-MSKU--列表-按日-*.xlsx",
            "产品分析-MSKU-列表-按日-*.xlsx",
            "产品分析-ASIN-列表-汇总-*.xlsx",
            "产品分析-ASIN-列表-按日-*.xlsx",
        ):
            for f in d.glob(pat):
                if f.name not in seen_names:
                    seen_names.add(f.name)
                    files.append(f)
    files.sort(key=lambda p: p.name, reverse=True)
    result = []
    for f in files:
        m = re.search(r"(\d{8})-(\d{8})", f.name)
        if m:
            s, e = m.group(1), m.group(2)
            label = f"{s[:4]}-{s[4:6]} ({s[:4]}-{s[4:6]}-{s[6:]} ~ {e[:4]}-{e[4:6]}-{e[6:]})"
            month_id = f"{s[:4]}-{s[4:6]}"
        else:
            label = f.stem
            month_id = f.stem
        result.append({"id": month_id, "label": label, "path": str(f), "name": f.name})
    return result


COLOR_ZH_MAP = {
    "black": "黑色", "blue": "蓝色", "wine red": "酒红", "deep purple": "深紫",
    "light brown": "橙色", "blue green": "蓝绿色", "rose gold": "玫瑰金",
    "red": "红色", "pink": "粉色", "sky blue": "天蓝", "golden": "金色", "white": "白色",
}
SERIES_SPLIT_RE = re.compile(r"-(?:R20|R64|R69|PU|BC|TPU)-(?:CX|CK)-|-(?:CX|CK)-(?:R20|R64|R69|PU|BC|TPU)-|-(?:R20|R64|R69|PU|BC|CK|CX)-", re.I)
SERIES_TAG_RE = re.compile(r"(?:^|[-/])(?:R20|R64|R69|CX|CK|PU|BC)(?=$|[-/])", re.I)


def _clean_model(m: str) -> str:
    m = SERIES_TAG_RE.sub("", m).strip("-/ ")
    return m or "未知"


def parse_model_color(row: pd.Series, use_zh_color: bool = True) -> tuple[str, str]:
    pname = row.get("品名")
    if pd.notna(pname) and str(pname).strip():
        s = str(pname).strip()
        if s.startswith("R64/CX-"):
            s = s[len("R64/CX-"):]
        parts = s.rsplit("-", 1)
        if len(parts) == 2:
            return _clean_model(parts[0].strip()), parts[1].strip()
        return _clean_model(s), "未知"
    msku = str(row.get("MSKU") or "").strip()
    parts = SERIES_SPLIT_RE.split(msku, maxsplit=1)
    if len(parts) == 2:
        model, color = _clean_model(parts[0].strip()), parts[1].strip()
    else:
        p2 = msku.rsplit("-", 1)
        model, color = (_clean_model(p2[0].strip()), p2[1].strip()) if len(p2) == 2 else (_clean_model(msku), "未知")
    if use_zh_color:
        color = COLOR_ZH_MAP.get(color.lower(), color)
    return model, color


def compute_monthly_data(month_id: str | None = None, params_override: dict | None = None) -> dict:
    files = discover_month_files()
    if not files:
        return {"error": f"未在 {STORE_ID} 数据目录找到月报原始数据文件 (产品分析-MSKU-列表-汇总/按日-*.xlsx)"}

    selected = files[0]
    if month_id:
        for f in files:
            if f["id"] == month_id:
                selected = f
                break

    params = load_params()
    if params_override:
        params = save_params(params_override)

    df = pd.read_excel(selected["path"]).copy()
    if "日期" in df.columns and df["MSKU"].duplicated().any():
        df = df.sort_values("日期")
        sum_cols = [
            "销量", "VINE销量", "订单量", "自然订单量", "取消订单量", "销售额", "商品折扣", "净销售额",
            "退款", "退款量", "退货量", "Sessions", "PV", "广告曝光量", "广告点击量",
            "广告花费", "SP广告花费", "SB商品集广告花费", "SB视频广告花费", "广告订单量",
            "广告销售额", "本产品广告销售额",
        ]
        last_cols = ["ASIN", "标题", "父ASIN", "品名", "SKU", "FNSKU", "店铺", "价格", "FBA可售", "FBA可用", "FBA在途", "总库存", "FBA可售天数", "上架时间"]
        agg_dict = {}
        for c in sum_cols:
            if c in df.columns:
                df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0.0)
                agg_dict[c] = "sum"
        for c in last_cols:
            if c in df.columns:
                agg_dict[c] = "last"
        df = df.groupby("MSKU", as_index=False, sort=False).agg(agg_dict)
        if "FBA可用" not in df.columns and "FBA可售" in df.columns:
            df["FBA可用"] = pd.to_numeric(df["FBA可售"], errors="coerce").fillna(0.0)
        if "总库存" not in df.columns and "FBA可用" in df.columns:
            inb = pd.to_numeric(df["FBA在途"], errors="coerce").fillna(0.0) if "FBA在途" in df.columns else 0.0
            df["总库存"] = df["FBA可用"] + inb

    use_zh_color = df["品名"].dropna().astype(str).str.contains(r"[\u4e00-\u9fff]").any()
    parsed = [parse_model_color(r, use_zh_color) for _, r in df.iterrows()]
    df["机型"] = [p[0] for p in parsed]
    df["颜色"] = [p[1] for p in parsed]
    df["上架批次"] = (df["上架时间"] if "上架时间" in df.columns else pd.Series("未知", index=df.index)).fillna("未知").astype(str).str[:7]
    df["标价USD"] = (df["价格"] if "价格" in df.columns else pd.Series("", index=df.index)).apply(
        lambda v: float(re.search(r"[\d.]+", str(v or "")).group(0)) if re.search(r"[\d.]+", str(v or "")) else 0.0
    )

    num_cols = [
        "销量", "VINE销量", "订单量", "自然订单量", "取消订单量", "销售额", "商品折扣", "净销售额",
        "退款", "退款量", "退货量", "Sessions", "PV", "广告曝光量", "广告点击量",
        "广告花费", "SP广告花费", "SB商品集广告花费", "SB视频广告花费", "广告订单量",
        "广告销售额", "本产品广告销售额", "FBA可用", "FBA在途", "总库存", "FBA可售天数"
    ]
    for c in num_cols:
        if c in df.columns:
            df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0.0)
        else:
            df[c] = 0.0

    fba_u = params["fbaFee"]
    head_u = params["cogsAndHead"]
    comm_rate = params["commissionRate"]

    df["付费销量"] = (df["销量"] - df["VINE销量"]).clip(lower=0)
    df["实收净销售额"] = df["净销售额"] - df["退款"]
    df["FBA配送费"] = df["销量"] * fba_u
    df["采购头程"] = df["销量"] * head_u
    df["平台佣金"] = (df["净销售额"] - df["退款"] * 0.8) * comm_rate
    df["运营净利润"] = df["实收净销售额"] - df["FBA配送费"] - df["采购头程"] - df["平台佣金"] - df["广告花费"]
    df = df.sort_values(by=["净销售额", "销量"], ascending=[False, False]).reset_index(drop=True)

    def agg_group(col_name: str, sort_col: str = "净销售额", asc: bool = False) -> list[dict]:
        g = df.groupby(col_name).agg(
            skuCount=("MSKU", "count"),
            units=("销量", "sum"),
            vineUnits=("VINE销量", "sum"),
            paidUnits=("付费销量", "sum"),
            orders=("订单量", "sum"),
            grossSales=("销售额", "sum"),
            discount=("商品折扣", "sum"),
            netSales=("净销售额", "sum"),
            refund=("退款", "sum"),
            refundQty=("退款量", "sum"),
            returnQty=("退货量", "sum"),
            netAfterRefund=("实收净销售额", "sum"),
            fbaFee=("FBA配送费", "sum"),
            cogsAndHead=("采购头程", "sum"),
            commission=("平台佣金", "sum"),
            adSpend=("广告花费", "sum"),
            adSales=("广告销售额", "sum"),
            directAdSales=("本产品广告销售额", "sum"),
            adOrders=("广告订单量", "sum"),
            organicOrders=("自然订单量", "sum"),
            profit=("运营净利润", "sum"),
            sessions=("Sessions", "sum"),
            fbaAvail=("FBA可用", "sum"),
            fbaInbound=("FBA在途", "sum"),
        ).reset_index()
        g = g.sort_values(by="netSales" if sort_col == "净销售额" else col_name, ascending=asc)
        rows = []
        for _, r in g.iterrows():
            ns = float(r["netSales"])
            u = float(r["units"])
            sess = float(r["sessions"])
            ad_s = float(r["adSales"])
            rows.append({
                "name": str(r[col_name]),
                "skuCount": int(r["skuCount"]),
                "units": int(u),
                "vineUnits": int(r["vineUnits"]),
                "paidUnits": int(r["paidUnits"]),
                "orders": int(r["orders"]),
                "grossSales": round(float(r["grossSales"]), 2),
                "discount": round(float(r["discount"]), 2),
                "netSales": round(ns, 2),
                "refund": round(float(r["refund"]), 2),
                "refundQty": int(r["refundQty"]),
                "returnQty": int(r["returnQty"]),
                "refundRate": round(float(r["refundQty"]) / u, 4) if u > 0 else 0.0,
                "netAfterRefund": round(float(r["netAfterRefund"]), 2),
                "fbaFee": round(float(r["fbaFee"]), 2),
                "cogsAndHead": round(float(r["cogsAndHead"]), 2),
                "commission": round(float(r["commission"]), 2),
                "adSpend": round(float(r["adSpend"]), 2),
                "adSales": round(ad_s, 2),
                "directAdSales": round(float(r["directAdSales"]), 2),
                "adOrders": int(r["adOrders"]),
                "organicOrders": int(r["organicOrders"]),
                "organicShare": round(float(r["organicOrders"]) / float(r["orders"]), 4) if r["orders"] > 0 else 0.0,
                "adOrderShare": round(float(r["adOrders"]) / float(r["orders"]), 4) if r["orders"] > 0 else 0.0,
                "tacos": round(float(r["adSpend"]) / ns, 4) if ns > 0 else 0.0,
                "acos": round(float(r["adSpend"]) / ad_s, 4) if ad_s > 0 else 0.0,
                "profit": round(float(r["profit"]), 2),
                "margin": round(float(r["profit"]) / ns, 4) if ns > 0 else 0.0,
                "sessions": int(sess),
                "cvr": round(float(r["orders"]) / sess, 4) if sess > 0 else 0.0,
                "fbaAvail": int(r["fbaAvail"]),
                "fbaInbound": int(r["fbaInbound"]),
            })
        return rows

    tot_units = int(df["销量"].sum())
    tot_vine = int(df["VINE销量"].sum())
    tot_paid = int(df["付费销量"].sum())
    tot_orders = int(df["订单量"].sum())
    tot_gross = round(float(df["销售额"].sum()), 2)
    tot_disc = round(float(df["商品折扣"].sum()), 2)
    tot_net = round(float(df["净销售额"].sum()), 2)
    tot_ref = round(float(df["退款"].sum()), 2)
    tot_ref_qty = int(df["退款量"].sum())
    tot_ret_qty = int(df["退货量"].sum())
    tot_net_after = round(float(df["实收净销售额"].sum()), 2)
    tot_fba = round(float(df["FBA配送费"].sum()), 2)
    tot_head = round(float(df["采购头程"].sum()), 2)
    tot_comm = round(float(df["平台佣金"].sum()), 2)
    tot_ad = round(float(df["广告花费"].sum()), 2)
    tot_ad_sales = round(float(df["广告销售额"].sum()), 2)
    tot_ad_orders = int(df["广告订单量"].sum())
    tot_sess = int(df["Sessions"].sum())
    tot_pv = int(df["PV"].sum())
    tot_imp = int(df["广告曝光量"].sum())
    tot_clk = int(df["广告点击量"].sum())
    pre_ad_profit = round(tot_net_after - tot_fba - tot_head - tot_comm, 2)
    tot_profit = round(pre_ad_profit - tot_ad, 2)

    risk_skus = []
    skus = []
    for _, r in df.iterrows():
        u = int(r["销量"])
        ref_q = int(r["退款量"])
        ref_rate = round(ref_q / u, 4) if u > 0 else 0.0
        dos = round(float(r["FBA可售天数"]), 1)
        fba_avail = int(r["FBA可用"])
        ad_sp = round(float(r["广告花费"]), 2)
        ns = round(float(r["净销售额"]), 2)
        item = {
            "asin": str(r["ASIN"]),
            "parentAsin": str(r["父ASIN"]),
            "msku": str(r["MSKU"]),
            "name": str(r["品名"]),
            "model": str(r["机型"]),
            "color": str(r["颜色"]),
            "batch": str(r["上架批次"]),
            "price": round(float(r["标价USD"]), 2),
            "units": u,
            "vineUnits": int(r["VINE销量"]),
            "paidUnits": int(r["付费销量"]),
            "orders": int(r["订单量"]),
            "netSales": ns,
            "refund": round(float(r["退款"]), 2),
            "refundQty": ref_q,
            "refundRate": ref_rate,
            "adSpend": ad_sp,
            "tacos": round(ad_sp / ns, 4) if ns > 0 else 0.0,
            "profit": round(float(r["运营净利润"]), 2),
            "margin": round(float(r["运营净利润"]) / ns, 4) if ns > 0 else 0.0,
            "sessions": int(r["Sessions"]),
            "cvr": round(float(r["订单量"]) / float(r["Sessions"]), 4) if r["Sessions"] > 0 else 0.0,
            "fbaAvail": fba_avail,
            "fbaInbound": int(r["FBA在途"]),
            "dos": dos,
        }
        skus.append(item)
        tags = []
        if ref_q >= 3 and ref_rate >= 0.15:
            tags.append("高退款预警")
        if u >= 10 and dos < 15:
            tags.append("断货预警")
        if u == 0 and (fba_avail > 0 or ad_sp > 5):
            tags.append("零销量滞销/空耗")
        if tags:
            risk_skus.append({**item, "riskType": " / ".join(tags)})

    return {
        "refreshedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "months": [{"id": f["id"], "label": f["label"]} for f in files],
        "selectedMonth": selected["id"],
        "selectedLabel": selected["label"],
        "excelOutPath": str(STORE_DATA_DIR / f"{STORE_ID}_运营月报.xlsx"),
        "params": params,
        "summary": {
            "skuCount": len(df),
            "parentCount": int(df["父ASIN"].nunique()),
            "units": tot_units,
            "vineUnits": tot_vine,
            "paidUnits": tot_paid,
            "orders": tot_orders,
            "grossSales": tot_gross,
            "discount": tot_disc,
            "netSales": tot_net,
            "refund": tot_ref,
            "refundQty": tot_ref_qty,
            "returnQty": tot_ret_qty,
            "refundRate": round(tot_ref_qty / tot_units, 4) if tot_units > 0 else 0.0,
            "netAfterRefund": tot_net_after,
            "fbaFee": tot_fba,
            "cogsAndHead": tot_head,
            "commission": tot_comm,
            "preAdProfit": pre_ad_profit,
            "adSpend": tot_ad,
            "adSales": tot_ad_sales,
            "adOrders": tot_ad_orders,
            "organicOrders": int(df["自然订单量"].sum()),
            "organicShare": round(float(df["自然订单量"].sum()) / tot_orders, 4) if tot_orders > 0 else 0.0,
            "directAdSales": round(float(df["本产品广告销售额"].sum()), 2),
            "adOrderShare": round(tot_ad_orders / tot_orders, 4) if tot_orders > 0 else 0.0,
            "tacos": round(tot_ad / tot_net, 4) if tot_net > 0 else 0.0,
            "acos": round(tot_ad / tot_ad_sales, 4) if tot_ad_sales > 0 else 0.0,
            "profit": tot_profit,
            "margin": round(tot_profit / tot_net, 4) if tot_net > 0 else 0.0,
            "sessions": tot_sess,
            "pv": tot_pv,
            "cvr": round(tot_orders / tot_sess, 4) if tot_sess > 0 else 0.0,
            "impressions": tot_imp,
            "clicks": tot_clk,
            "ctr": round(tot_clk / tot_imp, 4) if tot_imp > 0 else 0.0,
            "cpc": round(tot_ad / tot_clk, 2) if tot_clk > 0 else 0.0,
            "fbaAvail": int(df["FBA可用"].sum()),
            "fbaInbound": int(df["FBA在途"].sum()),
        },
        "models": agg_group("机型", "净销售额", False),
        "colors": agg_group("颜色", "净销售额", False),
        "batches": agg_group("上架批次", "上架批次", True),
        "riskSkus": risk_skus,
        "skus": skus,
    }


def send_msg(obj: dict) -> None:
    line = json.dumps(obj, ensure_ascii=False)
    _MCP_STDOUT.write(line + "\n")
    _MCP_STDOUT.flush()


def handle_request(req: dict) -> None:
    req_id = req.get("id")
    method = req.get("method", "")
    params = req.get("params") or {}

    if method == "initialize":
        send_msg({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": params.get("protocolVersion", "2024-11-05"),
                "capabilities": {"tools": {}, "resources": {}},
                "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            },
        })
    elif method == "notifications/initialized":
        return
    elif method == "ping":
        send_msg({"jsonrpc": "2.0", "id": req_id, "result": {}})
    elif method == "tools/list":
        send_msg({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "tools": [
                    {
                        "name": "open_monthly_report",
                        "title": "UPBestKS 月报汇总",
                        "description": "在侧边栏或全屏打开 UPBestKS 月度运营与损益汇总看板（含 P&L、各机型 TACoS 与退款合并、分颜色、新老品及全量 SKU 明细）。",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "month": {"type": "string", "description": "可选月份 ID，如 2026-11"},
                                "tab": {"type": "string", "enum": ["overview", "models", "colors", "risks", "skus"]},
                            },
                        },
                        "_meta": {
                            "ui": {"resourceUri": APP_URI},
                            "com.google.antigravity/ui": {
                                "entrypoints": [
                                    {"type": "aux_pane", "title": "UPBestKS 月报汇总"},
                                    {"type": "global", "title": "UPBestKS 月报汇总"},
                                ]
                            },
                        },
                    },
                    {
                        "name": "get_monthly_report_data",
                        "title": "刷新/重算 UPBestKS 月报数据",
                        "description": "重新读取月报源数据或按新参数重算月度损益与各机型 TACoS/退款。",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "month": {"type": "string"},
                                "params": {
                                    "type": "object",
                                    "properties": {
                                        "fbaFee": {"type": "number"},
                                        "cogsAndHead": {"type": "number"},
                                        "commissionRate": {"type": "number"},
                                        "fxRate": {"type": "number"},
                                    },
                                },
                            },
                        },
                        "_meta": {"ui": {"visibility": ["app", "model"]}},
                    },
                ]
            },
        })
    elif method == "resources/list":
        send_msg({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "resources": [
                    {
                        "uri": APP_URI,
                        "name": "UPBestKS 月报汇总看板",
                        "description": "Interactive monthly P&L, model TACoS & refund analytics dashboard",
                        "mimeType": "text/html;profile=mcp-app",
                        "_meta": {"ui": {"prefersBorder": False}},
                    }
                ]
            },
        })
    elif method == "resources/read":
        uri = params.get("uri")
        if uri != APP_URI:
            send_msg({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": f"Unknown URI: {uri}"}})
            return
        html = APP_HTML_PATH.read_text(encoding="utf-8") if APP_HTML_PATH.exists() else "<h1>UI not built</h1>"
        send_msg({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "contents": [{
                    "uri": APP_URI,
                    "mimeType": "text/html;profile=mcp-app",
                    "text": html,
                    "_meta": {"ui": {"prefersBorder": False}},
                }]
            },
        })
    elif method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        if name in ("open_monthly_report", "get_monthly_report_data"):
            data = compute_monthly_data(args.get("month"), args.get("params"))
            if "error" in data:
                send_msg({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {"content": [{"type": "text", "text": data["error"]}], "isError": True},
                })
                return
            s = data["summary"]
            text = (
                f"{STORE_ID} {data['selectedMonth']} 月报汇总已加载：总销量 {s['units']} 件（付费 {s['paidUnits']} / VINE {s['vineUnits']}），"
                f"净销售额 ${s['netSales']:.2f}，退款 ${s['refund']:.2f}（{s['refundQty']}单 / {(s['refundRate']*100):.1f}%），"
                f"广告花费 ${s['adSpend']:.2f}（TACoS {(s['tacos']*100):.1f}%），"
                f"运营净利润 ${s['profit']:.2f}。"
            )
            send_msg({
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": text}],
                    "structuredContent": {**data, "initialTab": args.get("tab", "overview")},
                },
            })
        else:
            send_msg({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Unknown tool: {name}"}})
    elif req_id is not None:
        send_msg({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}})


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            handle_request(req)
        except Exception as exc:
            sys.stderr.write(f"[mcp_server] error: {exc}\n")
            sys.stderr.flush()


if __name__ == "__main__":
    main()
