# -*- coding: utf-8 -*-
"""GitHub holds source code; cloud storage and Drive hold business data."""
from __future__ import annotations

import glob
import json
import os
import re
import shutil
import subprocess
import time
import zipfile

PLUGIN_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_LAST_SYNC_STATUS: dict = {
    "ok": True, "changed": False, "commit": "", "message": "等待云端服务配置", "timestamp": "",
}


def get_last_sync_status() -> dict:
    return dict(_LAST_SYNC_STATUS)


def _run_git(args: list[str], timeout: int = 25) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            ["git", *args], cwd=PLUGIN_ROOT, capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=timeout,
        )
        return proc.returncode, (proc.stdout or "").strip(), (proc.stderr or "").strip()
    except Exception as e:
        return 1, "", str(e)


def _read_head_short() -> str:
    """Read current short commit hash directly from .git without spawning git.exe."""
    try:
        git_dir = os.path.join(PLUGIN_ROOT, ".git")
        head_path = os.path.join(git_dir, "HEAD")
        if not os.path.isfile(head_path):
            return ""
        with open(head_path, "r", encoding="utf-8") as f:
            head = f.read().strip()
        if head.startswith("ref:"):
            ref = head.split(":", 1)[1].strip()
            ref_path = os.path.join(git_dir, *ref.split("/"))
            if os.path.isfile(ref_path):
                with open(ref_path, "r", encoding="utf-8") as rf:
                    return rf.read().strip()[:7]
            return ""
        return head[:7]
    except Exception:
        return ""


def pull_from_github(timeout: int = 10) -> dict:
    """Runtime pull is intentionally disabled so app startup cannot replace user data."""
    return {"ok": True, "updated": False, "message": "运行时不从 GitHub 拉取；店铺数据由云端存储同步"}


def sync_to_github(reason: str = "update app data", timeout: int = 25) -> dict:
    """No-op compatibility endpoint: never stage business data into a public repository."""
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    commit = _read_head_short()
    _LAST_SYNC_STATUS.update(
        ok=True, changed=False, commit=commit,
        message="GitHub 仅管理代码版本；店铺配置和业务数据由云端存储同步",
        timestamp=ts,
    )
    return dict(_LAST_SYNC_STATUS)


def schedule_sync_to_github(reason: str = "auto save app data", delay_sec: float = 1.5) -> None:
    """Retain old call sites while moving runtime data persistence to the cloud service."""
    sync_to_github(reason)


def _find_gdrive_cli() -> str | None:
    hit = shutil.which("gdrive")
    if hit:
        return hit
    local_temp = os.environ.get("LOCALAPPDATA") or ""
    if local_temp:
        candidates = glob.glob(os.path.join(local_temp, "Temp", "agy-plugin-cli-*", "gdrive*"))
        for candidate in candidates:
            if candidate.lower().endswith((".cmd", ".exe", ".bat")):
                return candidate
    return None


def _excluded_dir(rel_dir: str, name: str) -> bool:
    if name in {".git", "node_modules", "__pycache__", ".venv", "dist_tmp", ".cache", ".pytest_cache", "coverage"}:
        return True
    return (rel_dir == "." and name == "backups") or (rel_dir == "tools/neg-keyword" and name in {"backups", "logs"})


def _excluded_file(name: str) -> bool:
    lower = name.lower()
    if lower in {".env", ".auth_secret", "api_config.json", "credentials.json", "token.json", "service-account.json"}:
        return True
    if lower.startswith(".env.") and lower not in {".env.example", ".env.template"}:
        return True
    if lower.endswith((".pyc", ".pyo", ".tmp", ".temp", ".pem", ".p12", ".pfx", ".key", ".secret")):
        return True
    return False


def _create_full_backup_zip() -> tuple[str, float]:
    ts = time.strftime("%Y-%m-%d_%H%M%S")
    desktop_dir = os.path.join(os.path.expanduser("~"), "Desktop")
    out_dir = os.path.join(desktop_dir, "Discover amzn backups") if os.path.isdir(desktop_dir) else os.path.join(PLUGIN_ROOT, "backups")
    os.makedirs(out_dir, exist_ok=True)
    zip_path = os.path.join(out_dir, f"Discover_amzn_数据备份_{ts}.zip")

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for dirpath, dirnames, filenames in os.walk(PLUGIN_ROOT):
            rel_dir = os.path.relpath(dirpath, PLUGIN_ROOT).replace("\\", "/")
            dirnames[:] = [name for name in dirnames if not _excluded_dir(rel_dir, name)]
            for name in filenames:
                if _excluded_file(name):
                    continue
                full_path = os.path.join(dirpath, name)
                if os.path.islink(full_path):
                    continue
                relative = os.path.relpath(full_path, PLUGIN_ROOT).replace("\\", "/")
                archive.write(full_path, relative)

    size_mb = round(os.path.getsize(zip_path) / (1024 * 1024), 2)
    return zip_path, size_mb


def backup_all_to_github_and_gdrive(reason: str = "full plugin backup", timeout: int = 60) -> dict:
    """Build a secret-filtered Drive archive without staging any runtime data in Git."""
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    commit = _read_head_short()
    github = {"ok": True, "changed": False, "commit": commit, "message": "GitHub 只保存应用代码；本次没有提交店铺数据"}

    zip_path, size_mb = _create_full_backup_zip()
    gdrive: dict = {"ok": False, "file_id": "", "message": "未检测到已登录的 Google Drive gdrive CLI"}
    cli = _find_gdrive_cli()
    if cli:
        try:
            listing = subprocess.run(
                [cli, "readonly", "ls", "--max", "100", "--json"],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=20,
            )
            if listing.returncode == 0:
                items = json.loads(listing.stdout or "[]")
                folder = next((item for item in items if item.get("name") == "Discover_amzn_数据备份" and "folder" in str(item.get("mimeType", ""))), None)
                folder_id = folder["id"] if folder else ""
                if not folder_id:
                    created = subprocess.run(
                        [cli, "mutate", "mkdir", "Discover_amzn_数据备份", "--json"],
                        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=15,
                    )
                    if created.returncode == 0:
                        try:
                            folder_id = json.loads(created.stdout or "{}").get("id", "")
                        except json.JSONDecodeError:
                            match = re.search(r"ID:\s*([A-Za-z0-9_-]+)", created.stdout or "")
                            folder_id = match.group(1) if match else ""
                upload_args = [cli, "mutate", "upload", zip_path, "--json"]
                if folder_id:
                    upload_args.extend(["--parent", folder_id])
                uploaded = subprocess.run(upload_args, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
                if uploaded.returncode == 0:
                    try:
                        file_id = json.loads(uploaded.stdout or "{}").get("id", "")
                    except json.JSONDecodeError:
                        match = re.search(r"ID:\s*([A-Za-z0-9_-]+)", uploaded.stdout or "")
                        file_id = match.group(1) if match else ""
                    gdrive = {"ok": True, "file_id": file_id, "folder_id": folder_id, "message": "已上传至 Google Drive"}
                else:
                    gdrive = {"ok": False, "file_id": "", "message": (uploaded.stderr or uploaded.stdout or "Drive upload failed").strip()[:160]}
            else:
                gdrive = {"ok": False, "file_id": "", "message": "gdrive CLI 尚未完成登录授权"}
        except Exception as exc:
            gdrive = {"ok": False, "file_id": "", "message": str(exc)[:160]}

    cloud = {
        "ok": bool(os.environ.get("DISCOVER_CLOUD_URL") and os.environ.get("DISCOVER_CLOUD_TOKEN")),
        "message": "云端实时同步由后台服务持续运行；本按钮生成可恢复备份",
    }
    return {
        "ok": True, "timestamp": ts, "github": github, "cloud_sync": cloud,
        "zip_path": zip_path, "zip_size_mb": size_mb, "gdrive": gdrive,
    }
