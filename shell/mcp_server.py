# -*- coding: utf-8 -*-
"""
UPBestKS 否词工具 MCP Server (stdio JSON-RPC 2.0 + MCP App UI)
==============================================================
纯 Python 标准库实现：
- 内部在后台线程启动独立的 serve.py HTTP 服务（127.0.0.1:空闲端口），
  直接以插件内 backend/rules_config.json 作为唯一独立规则源。
- 为 Antigravity Agent 提供否词分类、审计、规则查询与受控更新工具。
- 为否词工作台 UI (MCP App: ui://neg-keyword/app.html) 提供 app_api_request 透传。
"""
from __future__ import annotations

import gzip
import importlib
import json
import os
import re
import shutil
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

# 严格保护 MCP stdio 通道：强制 UTF-8 编码，所有普通 print 输出重定向到 stderr
if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
_MCP_STDOUT = sys.stdout
sys.stdout = sys.stderr

SHELL_DIR = Path(__file__).resolve().parent
PLUGIN_ROOT = SHELL_DIR.parent
NEG_BACKEND_DIR = PLUGIN_ROOT / "tools" / "neg-keyword"
UI_HTML_PATH = SHELL_DIR / "ui" / "dist" / "app.html"
RULES_PATH = NEG_BACKEND_DIR / "rules_config.json"
BACKUPS_DIR = NEG_BACKEND_DIR / "backups"


def _load_local_env() -> None:
    """Load optional root .env without replacing variables supplied by the host."""
    env_path = PLUGIN_ROOT / ".env"
    try:
        lines = env_path.read_text(encoding="utf-8-sig").splitlines()
    except OSError:
        return
    for line in lines:
        value = line.strip()
        if not value or value.startswith("#"):
            continue
        if value.startswith("export "):
            value = value[7:].lstrip()
        key, sep, raw = value.partition("=")
        key = key.strip()
        if not sep or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key) or key in os.environ:
            continue
        raw = raw.strip()
        if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in ("'", '"'):
            raw = raw[1:-1]
        os.environ[key] = raw


_load_local_env()
os.environ.setdefault("DISCOVER_PYTHON_EXECUTABLE", sys.executable)

for _p in (str(SHELL_DIR), str(NEG_BACKEND_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

APP_URI = "ui://neg-keyword/app.html"
SERVER_NAME = "upbestks-neg-keyword"
SERVER_VERSION = "1.0.0"

_EMBEDDED_BASE_URL: str | None = None
_EMBEDDED_LOCK = threading.Lock()


def _ensure_embedded_server() -> str:
    """惰性启动内置 serve.py HTTP 服务（随机空闲端口），返回 base URL。"""
    global _EMBEDDED_BASE_URL
    with _EMBEDDED_LOCK:
        if _EMBEDDED_BASE_URL:
            return _EMBEDDED_BASE_URL

        import serve  # noqa: WPS433

        # 优先绑定固定端口 19890（配合 MCP App frameDomains CSP），若被占用则自动回退空闲端口
        os.environ["AMZ_NEG_PORT"] = "19890"
        orig_argv = sys.argv
        sys.argv = ["serve.py", "--serve", "--port", "19890"]
        try:
            t = threading.Thread(target=serve.serve_mode, daemon=True, name="neg-embedded-http")
            t.start()
        finally:
            sys.argv = orig_argv

        deadline = time.time() + 10.0
        while time.time() < deadline:
            srv = getattr(serve, "_ACTIVE_SERVER", None)
            if srv is not None:
                port = srv.server_address[1]
                if port:
                    _EMBEDDED_BASE_URL = f"http://127.0.0.1:{port}"
                    return _EMBEDDED_BASE_URL
            time.sleep(0.05)
        raise RuntimeError("内置否词 HTTP 服务启动超时")


def _restart_embedded_services() -> dict:
    """重启内嵌 HTTP 服务与全部子插件进程，并热重载核心后端模块。"""
    global _EMBEDDED_BASE_URL
    stopped_sub = 0
    try:
        import sub_mcp_bridge  # noqa: WPS433
        stopped_sub = sub_mcp_bridge.stop_all_sub_plugins()
    except Exception:
        pass

    reloaded: list[str] = []
    with _EMBEDDED_LOCK:
        _EMBEDDED_BASE_URL = None
        if "serve" in sys.modules:
            try:
                sys.modules["serve"].stop_server(timeout=5.0)
            except Exception:
                pass
        for mod_name in (
            "normalization",
            "matching",
            "rules",
            "asin_audit_service",
            "neg_audit_engine",
            "config",
            "cloud_sync",
            "git_sync",
            "scifi_theme",
            "sub_mcp_bridge",
            "serve",
        ):
            mod = sys.modules.get(mod_name)
            if mod is not None:
                importlib.reload(mod)
                reloaded.append(mod_name)

    base_url = _ensure_embedded_server()
    return {
        "ok": True,
        "baseUrl": base_url,
        "stoppedSubPlugins": stopped_sub,
        "reloadedModules": reloaded,
    }


def _http_call(method: str, path: str, body: dict | list | str | None = None, timeout: int = 120) -> dict | list:
    base_url = _ensure_embedded_server()
    if not path.startswith("/"):
        path = "/" + path
    url = base_url + path
    data_bytes = None
    headers = {"Accept": "application/json"}
    if body is not None and method.upper() not in ("GET", "HEAD"):
        if isinstance(body, str):
            data_bytes = body.encode("utf-8")
        else:
            data_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"

    for attempt in range(2):
        req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method.upper())
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"HTTP {e.code} {path}: {err_body}") from e
        except Exception as e:
            if attempt == 0 and ("Remote end closed connection" in str(e) or isinstance(e, ConnectionResetError)):
                time.sleep(0.2)
                continue
            raise


def _load_rules_json() -> dict:
    with open(RULES_PATH, "r", encoding="utf-8-sig") as f:
        return json.load(f)


def _backup_rules_file() -> str:
    BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    bak = BACKUPS_DIR / f"rules_config_{ts}.json"
    if not bak.exists() and RULES_PATH.exists():
        shutil.copy2(RULES_PATH, bak)
    return str(bak)


def _load_live_neg_report(store_id: str | None = None, marketplace: str | None = None) -> tuple[dict | None, str, str]:
    """加载持久化在 stores/<store_id>/reports/<marketplace>/latest.json.gz 的实时否词报告。"""
    from config import get_stores_state  # noqa: WPS433

    state = get_stores_state() or {}
    resolved_store = str(store_id or state.get("active_store_id") or "UPBestKS").strip()
    active_store = state.get("active_store") or {}
    default_mkt = (active_store.get("marketplace") if isinstance(active_store, dict) else None) or "US"
    resolved_mkt = str(marketplace or default_mkt).strip() or "US"

    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", resolved_store):
        raise ValueError("店铺 ID 格式无效")
    if not re.fullmatch(r"[A-Za-z0-9_-]{2,12}", resolved_mkt):
        raise ValueError("站点格式无效")

    mkt_lower = resolved_mkt.lower()
    candidates = [mkt_lower]
    alias = {"us": "usa", "usa": "us"}.get(mkt_lower)
    if alias and alias not in candidates:
        candidates.append(alias)

    reports_root = NEG_BACKEND_DIR / "stores" / resolved_store / "reports"
    target_path = None
    matched_mkt = resolved_mkt
    for cand in candidates:
        p = reports_root / cand / "latest.json.gz"
        if p.is_file():
            target_path = p
            matched_mkt = cand.upper() if cand != "usa" else "usa"
            break

    if target_path is None:
        return None, resolved_store, resolved_mkt

    raw_bytes = gzip.decompress(target_path.read_bytes())
    report = json.loads(raw_bytes.decode("utf-8"))
    if not isinstance(report, dict) or not isinstance(report.get("rows"), list):
        raise ValueError("实时否词报告格式无效")
    return report, resolved_store, str(report.get("marketplace") or matched_mkt)


def _rules_summary_dict() -> dict:
    cfg = _load_rules_json()
    return {
        "rules_path": str(RULES_PATH),
        "require_case": cfg.get("require_case", True),
        "intercept_brand": cfg.get("intercept_brand", True),
        "counts": {
            "model_groups": len(cfg.get("model_groups") or []),
            "alias_rules": len(cfg.get("alias_rules") or []),
            "deny_model_library": len(cfg.get("deny_model_library") or []),
            "campaign_group_map": len(cfg.get("campaign_group_map") or {}),
            "deny_brands": len(cfg.get("deny_brands") or []),
            "deny_models": len(cfg.get("deny_models") or []),
            "keep_case_words": len(cfg.get("keep_case_words") or []),
            "screen_protector_words": len(cfg.get("screen_protector_words") or []),
        },
    }


TOOLS = [
    {
        "name": "open_neg_workbench",
        "title": "Discover amzn",
        "description": "打开 Discover amzn 亚马逊运营集成工作台（默认主页面为运营计划，侧边栏集成否词助手、分时调价优化、搜索词劣词优化、广告数据汇总、周广告复盘优化、销售采购与补货、库存销售分析、产品库、西柚竞品分析）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "module": {
                    "type": "string",
                    "enum": ["planner", "erp-cockpit", "neg", "dayparting", "roas", "ad-scout", "sales-hub", "weekly-planner", "erp-workbench", "product-hub", "xydc", "aba-rank", "review-audit", "monthly-report"],
                    "description": "可选：初始打开的功能模块（默认 planner=运营计划）",
                }
            },
        },
        "_meta": {
            "ui": {"resourceUri": APP_URI},
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {"type": "aux_pane", "title": "Discover amzn"},
                    {"type": "global", "title": "Discover amzn"},
                ]
            },
        },
    },
    {
        "name": "app_api_request",
        "description": "仅供 Discover amzn 工作台 UI 调用的否词后端接口透传。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "method": {"type": "string", "default": "GET"},
                "path": {"type": "string"},
                "body": {},
            },
            "required": ["path"],
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_sub_mcp_open",
        "description": "仅供 Discover amzn 工作台 UI 调用的子插件启动与初始数据拉取。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "pluginId": {"type": "string"},
                "storeId": {"type": "string"},
            },
            "required": ["pluginId"],
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "app_sub_mcp_call",
        "description": "仅供 Discover amzn 工作台 UI 调用的子插件工具透传。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "pluginId": {"type": "string"},
                "toolName": {"type": "string"},
                "arguments": {"type": "object"},
                "storeId": {"type": "string"},
            },
            "required": ["pluginId", "toolName"],
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "get_neg_rules_summary",
        "description": "获取独立维护的 rules_config.json 规则库统计概要（机型组、别名规则、否词库、品牌词、Campaign映射等数量）。",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "query_neg_rules",
        "description": "按模块查询 rules_config.json 中的具体规则，支持关键词过滤和分页。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "section": {
                    "type": "string",
                    "enum": [
                        "model_groups",
                        "alias_rules",
                        "deny_model_library",
                        "campaign_group_map",
                        "deny_brands",
                        "deny_models",
                        "keep_case_words",
                        "screen_protector_words",
                    ],
                    "description": "要查询的配置区块",
                },
                "keyword": {"type": "string", "description": "可选过滤关键词（不区分大小写）"},
                "limit": {"type": "integer", "default": 30},
                "offset": {"type": "integer", "default": 0},
            },
            "required": ["section"],
        },
    },
    {
        "name": "classify_search_terms",
        "description": "调用否词引擎对搜索词列表执行自动分类（deny/keep/review），并给出命中规则与原因。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "items": {
                    "type": "array",
                    "description": "待分类条目列表，每项至少包含 searchTerm 和 campaign（可选）",
                    "items": {
                        "type": "object",
                        "properties": {
                            "searchTerm": {"type": "string"},
                            "campaign": {"type": "string"},
                            "adGroup": {"type": "string"},
                        },
                        "required": ["searchTerm"],
                    },
                },
                "site": {"type": "string", "default": "usa", "description": "站点，如 usa, uk, de, fr, it, es, ca, jp"},
                "require_case": {"type": "boolean", "default": True},
                "intercept_brand": {"type": "boolean", "default": True},
            },
            "required": ["items"],
        },
    },
    {
        "name": "audit_neg_results",
        "description": "调用 neg_audit_engine 对分类结果进行误否、冲突词、机型错配、漏否垃圾词等深度审计。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "rows": {
                    "type": "array",
                    "description": "分类后的结果行（包含 searchTerm/campaign/tag/reason 等）",
                    "items": {"type": "object"},
                },
                "site": {"type": "string", "default": "usa"},
            },
            "required": ["rows"],
        },
    },
    {
        "name": "get_live_neg_report",
        "description": "读取当前店铺在否词工作台最新保存/同步的实时否词分类报告（latest.json.gz），支持按 tag 过滤和分页。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "description": "店铺 ID，默认使用当前激活店铺"},
                "marketplace": {"type": "string", "description": "站点，如 US / usa / UK / DE，默认使用当前店铺站点"},
                "tag": {
                    "type": "string",
                    "enum": ["all", "deny", "keep", "review"],
                    "default": "all",
                    "description": "按分类标签过滤（all/deny/keep/review）",
                },
                "limit": {"type": "integer", "default": 100, "description": "返回行数上限（默认 100，最大 1000）"},
                "offset": {"type": "integer", "default": 0, "description": "分页起始偏移量（默认 0）"},
            },
        },
    },
    {
        "name": "audit_live_neg_report",
        "description": "自动读取当前店铺最新保存的实时否词报告，并结合 rules_config.json 规则库运行 neg_audit_engine 深度审计。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "description": "店铺 ID，默认使用当前激活店铺"},
                "marketplace": {"type": "string", "description": "站点，如 US / usa / UK / DE，默认使用当前店铺站点"},
            },
        },
    },
    {
        "name": "update_neg_rules_partial",
        "description": "受控更新 rules_config.json 的指定字段（如 deny_brands/keep_case_words/campaign_group_map 等），更新前自动备份到 backups/。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "patch": {
                    "type": "object",
                    "description": "要合并更新的顶层键值对",
                },
            },
            "required": ["patch"],
        },
    },
    {
        "name": "erp_sync_product_master",
        "description": "同步、查询或更新店铺产品主数据中心（dim_product：SKU/ASIN/采购成本/头程/FBA费/交期），支持从已入库报表自动补全或批量写入成本参数。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "default": "UPBestKS", "description": "店铺 ID，如 UPBestKS 或 SUANPOT"},
                "action": {"type": "string", "enum": ["sync", "list", "upsert"], "default": "sync"},
                "limit": {"type": "integer", "default": 200},
                "items": {
                    "type": "array",
                    "description": "可选：批量更新产品成本/交期参数（含 sku/asin/unit_cost/shipping_cost/fba_fee/lead_time_days/moq）",
                    "items": {"type": "object"},
                },
            },
        },
    },
    {
        "name": "erp_stock_ad_linkage",
        "description": "执行库存×广告跨模块联动诊断：识别断货高危仍在烧钱的广告活动（建议降预算控流速）以及高库龄积压待推的 SKU。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "default": "UPBestKS"},
                "danger_days": {"type": "integer", "default": 15},
                "overstock_days": {"type": "integer", "default": 90},
            },
        },
    },
    {
        "name": "erp_profit_summary",
        "description": "基于店铺 analytics.db 及库存销售快照汇总销售、广告花费与产品主数据成本，计算店铺及单 SKU 预估毛利/净利与 TACoS。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "default": "UPBestKS"},
                "days": {"type": "integer", "default": 30},
            },
        },
    },
    {
        "name": "erp_fba_discrepancy",
        "description": "FBA 丢件/损坏与逾期货件差异审计引擎：自动扫描 inventory 预留/丢失差异与超期未关闭货件并估算可索赔金额。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "default": "UPBestKS"},
                "min_gap": {"type": "integer", "default": 1},
                "est_unit_value": {"type": "number", "default": 14.99},
                "limit": {"type": "integer", "default": 150},
            },
        },
    },
    {
        "name": "erp_supply_pipeline",
        "description": "参考 wimoor 的采购发货全链路引擎：汇总 FBA 可售/在途/采购在途与货件状态分布，并输出补货建议量。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "default": "UPBestKS"},
                "target_cover_days": {"type": "integer", "default": 60},
                "limit": {"type": "integer", "default": 150},
            },
        },
    },
    {
        "name": "erp_suite_manage",
        "description": "统一管理多平台渠道(Lemon-Ecom)、WMS 多仓/供应商/出入库(GreaterWMS/ModernWMS) 与采购单 P2P(Odoo)。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "default": "UPBestKS"},
                "section": {"type": "string", "enum": ["overview", "channels", "warehouses", "suppliers", "stock_moves", "purchase_orders"], "default": "overview"},
                "action": {"type": "string", "enum": ["list", "create", "update_status", "delete"], "default": "list"},
                "payload": {"type": "object"},
            },
        },
    },
    {
        "name": "erp_workspace_summary",
        "description": "汇总当前店铺在 Discover amzn 所有功能页面（库存销售、否词助手、运营计划、广告汇总、周复盘、采购补货、产品库、月报）的实时数据状态。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "default": "UPBestKS"},
            },
        },
    },
    {
        "name": "erp_action_audit",
        "description": "管理 ERP 待执行动作与审计日志（支持 list/record/mark_executed/export_csv，导出自动落盘到桌面 AMZ否词导出）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "store_id": {"type": "string", "default": "UPBestKS"},
                "action": {"type": "string", "enum": ["list", "record", "mark_executed", "export_csv"], "default": "list"},
                "action_id": {"type": "string"},
                "module": {"type": "string"},
                "action_type": {"type": "string"},
                "target_key": {"type": "string"},
                "summary": {"type": "string"},
                "payload": {"type": "object"},
            },
        },
    },
]


def _handle_tool_call(name: str, args: dict) -> dict:
    if name == "open_neg_workbench":
        # 后台预热内置 HTTP 服务，避免首次点击面板时等待规则加载
        threading.Thread(target=_ensure_embedded_server, daemon=True).start()
        summary = _rules_summary_dict()
        mod = args.get("module")
        if mod:
            summary["module"] = mod
        return {
            "content": [{"type": "text", "text": json.dumps(summary, ensure_ascii=False, indent=2)}],
            "structuredContent": summary,
        }

    if name == "app_sub_mcp_open":
        from sub_mcp_bridge import open_sub_plugin  # noqa: WPS433
        from config import get_stores_state  # noqa: WPS433

        plugin_id = str(args.get("pluginId") or "").strip()
        store_id = str(args.get("storeId") or get_stores_state().get("active_store_id") or "default").strip()
        base_url = _ensure_embedded_server()
        res = open_sub_plugin(plugin_id, store_id=store_id)
        res["subUrl"] = f"{base_url}/sub/{plugin_id}"
        return {
            "content": [{"type": "text", "text": f"已打开子插件：{res.get('title') or plugin_id}"}],
            "structuredContent": res,
        }

    if name == "app_sub_mcp_call":
        from sub_mcp_bridge import call_sub_plugin_tool  # noqa: WPS433
        from config import get_stores_state  # noqa: WPS433

        plugin_id = str(args.get("pluginId") or "").strip()
        tool_name = str(args.get("toolName") or "").strip()
        tool_args = args.get("arguments") or {}
        store_id = str(args.get("storeId") or get_stores_state().get("active_store_id") or "default").strip()
        res = call_sub_plugin_tool(plugin_id, tool_name, tool_args, store_id=store_id)
        return {
            "content": [{"type": "text", "text": "子插件工具调用完成。"}],
            "structuredContent": res,
        }

    if name == "app_api_request":
        method = str(args.get("method") or "GET").upper()
        path = str(args.get("path") or "")
        body = args.get("body")
        if method == "POST" and path == "/api/system/restart":
            data = _restart_embedded_services()
            return {
                "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}],
                "structuredContent": {"ok": True, "data": data},
            }
        data = _http_call(method, path, body=body)
        return {
            "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}],
            "structuredContent": {"ok": True, "data": data},
        }

    if name == "get_neg_rules_summary":
        summary = _rules_summary_dict()
        return {"content": [{"type": "text", "text": json.dumps(summary, ensure_ascii=False, indent=2)}]}

    if name == "query_neg_rules":
        section = args["section"]
        kw = (args.get("keyword") or "").strip().lower()
        limit = max(1, min(int(args.get("limit") or 30), 200))
        offset = max(0, int(args.get("offset") or 0))
        cfg = _load_rules_json()
        raw = cfg.get(section)
        if isinstance(raw, list):
            filtered = [
                item for item in raw
                if not kw or kw in json.dumps(item, ensure_ascii=False).lower()
            ]
            total = len(filtered)
            items = filtered[offset : offset + limit]
        elif isinstance(raw, dict):
            pairs = [
                {k: v} for k, v in raw.items()
                if not kw or kw in k.lower() or kw in json.dumps(v, ensure_ascii=False).lower()
            ]
            total = len(pairs)
            items = pairs[offset : offset + limit]
        else:
            total = 0
            items = []
        return {
            "content": [{
                "type": "text",
                "text": json.dumps({"section": section, "total": total, "offset": offset, "limit": limit, "items": items}, ensure_ascii=False, indent=2),
            }]
        }

    if name == "classify_search_terms":
        raw_items = args.get("items") or []
        norm_items = [
            {**it, "term": it.get("term") or it.get("searchTerm") or ""}
            for it in raw_items if isinstance(it, dict)
        ]
        payload = {
            "items": norm_items,
            "site": args.get("site") or "usa",
            "require_case": args.get("require_case", True),
            "intercept_brand": args.get("intercept_brand", True),
        }
        res = _http_call("POST", "/classify", body=payload)
        return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}]}

    if name == "audit_neg_results":
        from neg_audit_engine import run_audit  # noqa: WPS433

        rows = args.get("rows") or []
        site = args.get("site") or "usa"
        report = run_audit(rows, site=site) if "site" in run_audit.__code__.co_varnames else run_audit(rows)
        return {"content": [{"type": "text", "text": json.dumps(report, ensure_ascii=False, indent=2)}]}

    if name == "get_live_neg_report":
        report, store_id, marketplace = _load_live_neg_report(
            args.get("store_id"), args.get("marketplace")
        )
        if report is None:
            res = {
                "exists": False,
                "store_id": store_id,
                "marketplace": marketplace,
                "message": f"未找到店铺 {store_id} ({marketplace}) 的实时否词报告，请先在否词助手中导入或同步报告。",
            }
            return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}]}

        all_rows = report.get("rows") or []
        tag_counts = {"deny": 0, "keep": 0, "review": 0}
        for r in all_rows:
            if isinstance(r, dict):
                t = str(r.get("tag") or "").lower()
                if t in tag_counts:
                    tag_counts[t] += 1

        tag_filter = str(args.get("tag") or "all").strip().lower()
        if tag_filter not in ("all", "deny", "keep", "review"):
            tag_filter = "all"
        limit = max(1, min(int(args.get("limit") or 100), 1000))
        offset = max(0, int(args.get("offset") or 0))

        filtered = (
            all_rows
            if tag_filter == "all"
            else [r for r in all_rows if isinstance(r, dict) and str(r.get("tag") or "").lower() == tag_filter]
        )
        res = {
            "exists": True,
            "store_id": report.get("storeId") or store_id,
            "marketplace": report.get("marketplace") or marketplace,
            "fileName": report.get("fileName") or "",
            "updatedAt": report.get("updatedAt") or "",
            "totalRows": len(all_rows),
            "tagCounts": tag_counts,
            "tag": tag_filter,
            "filteredTotal": len(filtered),
            "offset": offset,
            "limit": limit,
            "rows": filtered[offset : offset + limit],
        }
        return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}]}

    if name == "audit_live_neg_report":
        from neg_audit_engine import run_audit  # noqa: WPS433

        report, store_id, marketplace = _load_live_neg_report(
            args.get("store_id"), args.get("marketplace")
        )
        if report is None:
            res = {
                "exists": False,
                "store_id": store_id,
                "marketplace": marketplace,
                "message": f"未找到店铺 {store_id} ({marketplace}) 的实时否词报告，请先在否词助手中导入或同步报告。",
            }
            return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}]}

        all_rows = report.get("rows") or []
        tag_counts = {"deny": 0, "keep": 0, "review": 0}
        mapped_items = []
        for r in all_rows:
            if not isinstance(r, dict):
                continue
            t = str(r.get("tag") or "").lower()
            if t in tag_counts:
                tag_counts[t] += 1
            mapped_items.append({
                **r,
                "term": r.get("searchTerm") or r.get("term") or "",
                "campaign": r.get("campaign") or "",
                "tag": t,
                "reason": r.get("reason") or "",
                "targetGroupName": r.get("mappedGroup") or r.get("targetGroupName") or r.get("model") or "",
            })

        cfg = _load_rules_json()
        audit_report = run_audit(
            items=mapped_items,
            model_groups=cfg.get("model_groups"),
            deny_brands=cfg.get("deny_brands"),
            keep_case_words=cfg.get("keep_case_words"),
            deny_model_library=cfg.get("deny_model_library"),
            alias_rules=cfg.get("alias_rules"),
        )
        res = {
            "exists": True,
            "store_id": report.get("storeId") or store_id,
            "marketplace": report.get("marketplace") or marketplace,
            "updatedAt": report.get("updatedAt") or "",
            "totalRows": len(all_rows),
            "tagCounts": tag_counts,
            "summary": audit_report.get("summary") or {},
            "report": audit_report,
        }
        return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}]}

    if name == "update_neg_rules_partial":
        patch = args.get("patch")
        if not isinstance(patch, dict) or not patch:
            raise ValueError("patch 必须是非空对象")
        backup_path = _backup_rules_file()
        res = _http_call("POST", "/api/config/partial", body=patch)
        return {
            "content": [{
                "type": "text",
                "text": json.dumps({"ok": True, "backup": backup_path, "result": res}, ensure_ascii=False, indent=2),
            }]
        }

    if name in ("erp_sync_product_master", "erp_stock_ad_linkage", "erp_profit_summary", "erp_workspace_summary", "erp_action_audit", "erp_fba_discrepancy", "erp_supply_pipeline", "erp_suite_manage"):
        import csv as _csv
        import re as _re
        import sqlite3 as _sqlite3
        import time as _time
        from shell.data_core.product_master import list_products, sync_product_master, upsert_product_costs
        from shell.data_core.erp_extensions import get_fba_discrepancy_audit, get_supply_chain_pipeline, manage_erp_suite
        from shell.data_core.erp_linkage import (
            get_stock_ad_linkage,
            get_profit_summary,
            get_workspace_summary,
            list_action_audits,
            record_action_audit,
            update_action_audit_status,
        )

        plugin_root = Path(__file__).resolve().parent.parent
        store_id = str(args.get("store_id") or "UPBestKS").strip()
        if not _re.fullmatch(r"[A-Za-z0-9_-]{1,80}", store_id):
            raise ValueError("Invalid store_id")
        if name == "erp_workspace_summary":
            res = get_workspace_summary(store_id, plugin_root)
            return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}]}
        db_path = plugin_root / "stores" / store_id / "analytics.db"
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = _sqlite3.connect(str(db_path))
        conn.row_factory = _sqlite3.Row
        try:
            if name == "erp_action_audit":
                act = str(args.get("action") or "list").lower()
                if act == "record":
                    aid = record_action_audit(
                        conn,
                        store_id,
                        str(args.get("module") or "erp-cockpit"),
                        str(args.get("action_type") or "adjust"),
                        str(args.get("target_key") or ""),
                        str(args.get("summary") or ""),
                        args.get("payload") or {},
                    )
                    res = {"ok": True, "actionId": aid}
                elif act == "mark_executed":
                    ok = update_action_audit_status(conn, str(args.get("action_id") or ""), "executed")
                    res = {"ok": ok}
                elif act == "export_csv":
                    rows = list_action_audits(conn, store_id, limit=500)
                    export_dir = Path(os.environ.get("DISCOVER_EXPORT_DIR") or (Path.home() / "Desktop" / "AMZ否词导出"))
                    export_dir.mkdir(parents=True, exist_ok=True)
                    out_file = export_dir / f"{store_id}_ERP联动执行清单_{_time.strftime('%Y%m%d_%H%M%S')}.csv"
                    with out_file.open("w", encoding="utf-8-sig", newline="") as fp:
                        w = _csv.writer(fp)
                        w.writerow(["动作ID", "店铺", "模块", "动作类型", "目标活动/SKU", "建议说明", "状态", "创建时间", "执行时间"])
                        for item in rows:
                            w.writerow([item["actionId"], item["storeId"], item["module"], item["actionType"], item["targetKey"], item["summary"], item["status"], item["createdAt"], item["executedAt"] or ""])
                    res = {"ok": True, "exportPath": str(out_file), "count": len(rows)}
                else:
                    res = {"rows": list_action_audits(conn, store_id, limit=100)}
            elif name == "erp_sync_product_master":
                items = args.get("items") or []
                action = str(args.get("action") or ("upsert" if items else "sync")).lower()
                if items or action == "upsert":
                    res = upsert_product_costs(conn, items)
                elif action == "list":
                    res = list_products(conn, limit=int(args.get("limit") or 200))
                else:
                    res = sync_product_master(conn, store_id=store_id, plugin_root=plugin_root)
            elif name == "erp_stock_ad_linkage":
                res = get_stock_ad_linkage(
                    conn,
                    danger_days=int(args.get("danger_days") or 15),
                    overstock_days=int(args.get("overstock_days") or 90),
                    store_id=store_id,
                    plugin_root=plugin_root,
                )
            elif name == "erp_fba_discrepancy":
                res = get_fba_discrepancy_audit(
                    conn,
                    store_id=store_id,
                    min_gap=int(args.get("min_gap") or 1),
                    est_unit_value=float(args.get("est_unit_value") or 14.99),
                    limit=int(args.get("limit") or 150),
                )
            elif name == "erp_supply_pipeline":
                res = get_supply_chain_pipeline(
                    conn,
                    store_id=store_id,
                    target_cover_days=int(args.get("target_cover_days") or 60),
                    limit=int(args.get("limit") or 150),
                )
            elif name == "erp_suite_manage":
                res = manage_erp_suite(
                    conn,
                    section=str(args.get("section") or "overview"),
                    action=str(args.get("action") or "list"),
                    payload=args.get("payload") if isinstance(args.get("payload"), dict) else None,
                    store_id=store_id,
                )
            else:
                res = get_profit_summary(conn, days=int(args.get("days") or 30), store_id=store_id, plugin_root=plugin_root)
        finally:
            conn.close()
        return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}]}

    raise ValueError(f"Unknown tool: {name}")


def _read_ui_html() -> str:
    if UI_HTML_PATH.exists():
        return UI_HTML_PATH.read_text(encoding="utf-8")
    return "<html><body><h3>否词工具 UI 尚未构建（缺少 ui/dist/app.html）</h3></body></html>"


_STDOUT_LOCK = threading.Lock()
_RPC_EXECUTOR = ThreadPoolExecutor(max_workers=16, thread_name_prefix="mcp-rpc")


def _send_json_rpc(obj: dict) -> None:
    line = json.dumps(obj, ensure_ascii=False) + "\n"
    with _STDOUT_LOCK:
        _MCP_STDOUT.write(line)
        _MCP_STDOUT.flush()


def _handle_request(req: dict) -> dict | None:
    req_id = req.get("id")
    method = req.get("method")
    params = req.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": params.get("protocolVersion") or "2024-11-05",
                "capabilities": {
                    "tools": {},
                    "resources": {},
                },
                "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            },
        }
    if method == "notifications/initialized":
        return None
    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        try:
            res = _handle_tool_call(params.get("name", ""), params.get("arguments") or {})
            return {"jsonrpc": "2.0", "id": req_id, "result": res}
        except Exception as e:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "isError": True,
                    "content": [{"type": "text", "text": f"Error: {e}"}],
                },
            }
    if method == "resources/list":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "resources": [
                    {
                        "uri": APP_URI,
                        "name": "Discover amzn",
                        "mimeType": "text/html;profile=mcp-app",
                        "_meta": {
                            "ui": {
                                "prefersBorder": False,
                                "csp": {
                                    "frameDomains": ["http://127.0.0.1:19890", "http://localhost:19890"],
                                },
                            }
                        },
                    }
                ]
            },
        }
    if method == "resources/read":
        uri = params.get("uri")
        if uri == APP_URI:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "contents": [
                        {
                            "uri": APP_URI,
                            "mimeType": "text/html;profile=mcp-app",
                            "text": _read_ui_html(),
                            "_meta": {
                                "ui": {
                                    "prefersBorder": False,
                                    "csp": {
                                        "frameDomains": ["http://127.0.0.1:19890", "http://localhost:19890"],
                                    },
                                }
                            },
                        }
                    ]
                },
            }
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": f"Unknown resource: {uri}"}}

    if req_id is not None:
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}
    return None


def _dispatch_request(req: dict) -> None:
    try:
        resp = _handle_request(req)
        if resp is not None:
            _send_json_rpc(resp)
    except Exception as e:
        req_id = req.get("id")
        if req_id is not None:
            _send_json_rpc({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32603, "message": str(e)}})


def main() -> None:
    while True:
        line = sys.stdin.readline()
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as e:
            _send_json_rpc({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": str(e)}})
            continue
        method = req.get("method")
        if method in ("initialize", "notifications/initialized"):
            _dispatch_request(req)
        else:
            _RPC_EXECUTOR.submit(_dispatch_request, req)


if __name__ == "__main__":
    main()
