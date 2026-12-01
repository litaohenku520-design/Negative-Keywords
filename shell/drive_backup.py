"""Debounced Google Drive snapshots for imported negative-keyword reports."""
from __future__ import annotations

import base64
import hashlib
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


class DriveReportBackupWorker:
    """Upload the latest compressed report snapshot through the Apps Script API.

    The normal cloud server remains the primary remote sync target. This worker
    mirrors only finished negative-keyword report snapshots to Drive and keeps
    all network activity off the UI request path.
    """

    MAX_FILE_BYTES = 10 * 1024 * 1024
    DEBOUNCE_SECONDS = 8

    def __init__(self) -> None:
        self.base_url = os.environ.get("DISCOVER_DRIVE_BACKUP_URL", "").strip().rstrip("/")
        self.token = os.environ.get("DISCOVER_DRIVE_BACKUP_TOKEN", "").strip()
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._lock = threading.RLock()
        self._pending: dict[tuple[str, str, str], Path] = {}
        self._thread: threading.Thread | None = None
        self._status = {
            "enabled": bool(self.base_url and self.token),
            "connected": False,
            "pending": 0,
            "last_success": "",
            "last_error": "",
            "uploaded": 0,
        }

    def start(self) -> None:
        if not self.base_url or not self.token or self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, daemon=True, name="discover-drive-neg-backup")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2)

    def enqueue_report(self, store_id: str, marketplace: str, path: Path) -> None:
        if not self.base_url or not self.token:
            return
        key = (store_id, marketplace.upper(), str(path))
        with self._lock:
            self._pending[key] = path
            self._status["pending"] = len(self._pending)
        self._wake.set()

    def status(self) -> dict:
        with self._lock:
            result = dict(self._status)
            result["url_configured"] = bool(self.base_url)
            return result

    def _run(self) -> None:
        while not self._stop.is_set():
            self._wake.wait()
            self._wake.clear()
            if self._stop.is_set():
                return

            # Coalesce the import and classification writes into one Drive copy.
            while self._wake.wait(self.DEBOUNCE_SECONDS):
                self._wake.clear()
                if self._stop.is_set():
                    return

            with self._lock:
                pending = list(self._pending.items())
                self._pending.clear()
                self._status["pending"] = 0

            for key, path in pending:
                store_id, marketplace, _ = key
                if self._stop.is_set():
                    break
                try:
                    self._upload_report(store_id, marketplace, path)
                    with self._lock:
                        self._status.update(
                            connected=True,
                            last_success=time.strftime("%Y-%m-%d %H:%M:%S"),
                            last_error="",
                            uploaded=int(self._status.get("uploaded", 0)) + 1,
                        )
                except Exception as exc:
                    with self._lock:
                        self._pending[key] = path
                        self._status["pending"] = len(self._pending)
                        self._status.update(connected=False, last_error=str(exc)[:300])
                    # Retain the latest snapshot for retry, but back off on auth/quota failures.
                    self._stop.wait(30)
                    self._wake.set()

    def _request(self, method: str, api_path: str, body: bytes | None = None, expected_version: str = "0") -> dict:
        payload: dict = {"method": method, "path": api_path, "token": self.token}
        if body is not None:
            payload["bodyBase64"] = base64.b64encode(body).decode("ascii")
            payload["expectedVersion"] = expected_version
            payload["contentSha256"] = "sha256:" + hashlib.sha256(body).hexdigest()
        request = urllib.request.Request(
            self.base_url,
            data=json.dumps(payload, separators=(",", ":")).encode("utf-8"),
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                raw = response.read()
        except urllib.error.HTTPError as exc:
            detail = exc.read(1024).decode("utf-8", errors="replace")
            raise RuntimeError(f"Google Drive 返回 HTTP {exc.code}: {detail[:180]}") from exc
        try:
            result = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise RuntimeError("Google Drive 接口未返回有效 JSON；请检查 Web App 部署和授权") from exc
        status = int(result.get("status", 200))
        if status >= 400:
            raise RuntimeError(f"Google Drive 返回 HTTP {status}: {str(result.get('error') or '同步失败')[:180]}")
        return result

    def _upload_report(self, store_id: str, marketplace: str, path: Path) -> None:
        if not path.is_file():
            raise RuntimeError("本地否词报告快照不存在")
        body = path.read_bytes()
        if len(body) > self.MAX_FILE_BYTES:
            raise RuntimeError("压缩后的否词报告超过 Google Drive 单文件 10 MiB 限制；本地和服务器副本已保留")

        relative = f"reports/{marketplace.lower()}/latest.json.gz"
        base = (
            f"/api/v1/stores/{urllib.parse.quote(store_id, safe='')}"
            f"/modules/neg-keyword/files"
        )
        manifest = self._request("GET", base)
        files = manifest.get("files") or []
        expected = next(
            (str(item.get("version") or "0") for item in files
             if isinstance(item, dict) and item.get("path") == relative),
            "0",
        )
        quoted_relative = "/".join(urllib.parse.quote(part, safe="") for part in relative.split("/"))
        target = f"{base}/{quoted_relative}"
        claimed = "sha256:" + hashlib.sha256(body).hexdigest()

        for attempt in range(3):
            payload = {
                "method": "PUT",
                "path": target,
                "token": self.token,
                "bodyBase64": base64.b64encode(body).decode("ascii"),
                "expectedVersion": expected,
                "contentSha256": claimed,
            }
            request = urllib.request.Request(
                self.base_url,
                data=json.dumps(payload, separators=(",", ":")).encode("utf-8"),
                headers={"Content-Type": "application/json", "Accept": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    result = json.loads(response.read().decode("utf-8"))
            except urllib.error.HTTPError as exc:
                detail = exc.read(1024).decode("utf-8", errors="replace")
                raise RuntimeError(f"Google Drive 上传失败 HTTP {exc.code}: {detail[:180]}") from exc
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise RuntimeError("Google Drive 上传接口未返回有效 JSON") from exc

            status = int(result.get("status", 200))
            if status < 400:
                return
            if status != 409 or attempt == 2:
                raise RuntimeError(f"Google Drive 返回 HTTP {status}: {str(result.get('error') or '同步失败')[:180]}")

            # A second client updated the backup while this copy was in flight.
            # Refresh its ETag and retry without silently dropping the latest report.
            manifest = self._request("GET", base)
            files = manifest.get("files") or []
            expected = next(
                (str(item.get("version") or "0") for item in files
                 if isinstance(item, dict) and item.get("path") == relative),
                "0",
            )
