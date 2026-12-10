"""Conflict-safe file synchronization between Discover amzn and its cloud store."""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Callable


def _parse_remote_mtime(remote_meta: dict) -> float | None:
    raw = str((remote_meta or {}).get("modifiedAt") or (remote_meta or {}).get("updatedAt") or "").strip()
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None

PLUGIN_ROOT = Path(__file__).resolve().parents[1]
SHELL_DIR = Path(__file__).resolve().parent


def _load_local_env() -> None:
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
_MODULE_FOLDERS = {
    "ops-planner": "ops-planner",
    "ad-scout": "ad-scout",
    "sales-hub": "sales-hub",
    "weekly-planner": "weekly-planner",
    "erp-workbench": "erp-workbench",
    "product-hub": "product-hub",
    "xydc-asin-analyzer": "xydc-asin-analyzer",
}
_SKIP_NAMES = {
    ".env", ".auth_secret", "api_config.json", "credentials.json", "token.json",
    "service-account.json", "private.key", "private.pem",
}
_SKIP_SUFFIXES = (".tmp", ".temp", ".pyc", ".pyo", ".log", ".db", ".sqlite", ".sqlite3", ".pem", ".p12", ".pfx", ".key")


def _safe_id(value: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]", "", str(value or ""))[:80]
    return cleaned or "default"


def _state_file() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / ".discover-amzn"))
    if os.environ.get("LOCALAPPDATA"):
        base = base / "DiscoverAmzn"
    base.mkdir(parents=True, exist_ok=True)
    return base / "cloud-sync-state.json"


def _read_state() -> dict:
    try:
        value = json.loads(_state_file().read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def _write_state(value: dict) -> None:
    target = _state_file()
    fd, temp = tempfile.mkstemp(prefix=".cloud-state-", suffix=".tmp", dir=str(target.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as stream:
            json.dump(value, stream, ensure_ascii=False, separators=(",", ":"))
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, target)
    except Exception:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise


def _hash_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return f"sha256:{digest.hexdigest()}"


def _include_file(path: Path) -> bool:
    name = path.name.lower()
    if name.startswith(("~$", ".")) or name in _SKIP_NAMES:
        return False
    if name.endswith(_SKIP_SUFFIXES):
        return False
    return True


def _module_roots(store_id: str) -> dict[str, list[tuple[Path, str]]]:
    sid = _safe_id(store_id)
    neg_root = PLUGIN_ROOT / "tools" / "neg-keyword"
    if sid == "shared":
        roas_root = PLUGIN_ROOT / "tools" / "erp-workbench" / "server" / "data" / "roas"
        return {
            "neg-keyword": [
                (Path(os.environ.get("NEG_PLUGIN_CONFIG_DIR") or neg_root) / "rules_config.json", "=shared/rules_config.json"),
                (neg_root / "stores" / "stores.json", "=shared/stores.json"),
            ],
            "roas": [
                (roas_root / "legacy-imports", "legacy/"),
                (roas_root / "migration-manifest.json", "=migration-manifest.json"),
            ],
        }
    roots: dict[str, list[tuple[Path, str]]] = {}
    for module, folder in _MODULE_FOLDERS.items():
        base = PLUGIN_ROOT / "tools" / folder / "server" / "data"
        root = base if sid == "default" else base / "stores" / sid
        roots[module] = [(root, "")]

    # The inventory workbench stores uploads/exports in a dedicated per-store tree.
    inventory_root = PLUGIN_ROOT / "tools" / "erp-workbench" / "server" / "data" / "inventory-sales" / sid
    roots["erp-workbench"].append((inventory_root, "inventory-sales/"))

    # ROAS configs and recoverable snapshots are stored outside the workbench data directory.
    roas_root = PLUGIN_ROOT / "tools" / "erp-workbench" / "server" / "data" / "roas"
    roots["roas"] = [
        (roas_root / "stores" / f"{sid}.json", "=config.json"),
        (roas_root / "backups" / sid, "backups/"),
    ]

    # Deny-word shared config and the current store's campaign-ID map are private business data.
    roots["neg-keyword"] = [(neg_root / "stores" / sid, "")]
    return roots


def _collect_files(roots: list[tuple[Path, str]]) -> dict[str, Path]:
    found: dict[str, Path] = {}
    for root, prefix in roots:
        if prefix.startswith("="):
            if root.is_file() and _include_file(root):
                found[prefix[1:]] = root
            continue
        if not root.exists() or not root.is_dir():
            continue
        for path in root.rglob("*"):
            try:
                if not path.is_file() or path.is_symlink() or not _include_file(path):
                    continue
                relative = path.relative_to(root).as_posix()
                if relative.split("/", 1)[0] == "stores":
                    continue
                found[f"{prefix}{relative}"] = path
            except OSError:
                continue
    return found


def _exclude_default_inventory_mirrors(store_id: str, module: str, files: dict, known_store_ids: set[str]) -> dict:
    """Ignore per-store inventory trees accidentally nested under the legacy default root.

    These files are already synchronized under their own store namespace. Counting the
    same local file again as ``default`` creates false cloud conflicts against stale mirrors.
    Remote mirror files are ignored too, but are deliberately left untouched in cloud storage.
    """
    if store_id != "default" or module != "erp-workbench":
        return files
    mirror_prefixes = tuple(
        f"inventory-sales/{_safe_id(sid)}/"
        for sid in known_store_ids
        if _safe_id(sid) not in {"default", "shared"}
    )
    if not mirror_prefixes:
        return files
    return {relative: value for relative, value in files.items() if not relative.startswith(mirror_prefixes)}


class CloudSyncWorker:
    def __init__(self, get_store_state: Callable[[], dict]):
        self.base_url = os.environ.get("DISCOVER_CLOUD_URL", "").strip().rstrip("/")
        self.token = os.environ.get("DISCOVER_CLOUD_TOKEN", "").strip()
        self.provider = os.environ.get("DISCOVER_CLOUD_PROVIDER", "http").strip().lower()
        self._state_namespace = (
            hashlib.sha256(f"{self.provider}:{self.base_url}".encode("utf-8")).hexdigest()[:16]
            if self.provider == "google-apps-script" else ""
        )
        self.interval = max(5, int(os.environ.get("DISCOVER_CLOUD_SYNC_INTERVAL", "15") or 15))
        self.watch_interval = max(1.0, float(os.environ.get("DISCOVER_CLOUD_WATCH_INTERVAL", "1.5") or 1.5))
        self.get_store_state = get_store_state
        self._stop = threading.Event()
        self._trigger = threading.Event()
        self._thread: threading.Thread | None = None
        self._watch_thread: threading.Thread | None = None
        self._sync_lock = threading.Lock()
        self._status_lock = threading.RLock()
        self._initial_done = threading.Event()
        self._local_hash_cache: dict[str, tuple[int, int, str]] = {}
        self._last_snapshot: dict[str, tuple[int, int]] | None = None
        self._status = {
            "enabled": bool(self.base_url and self.token), "connected": False, "provider": self.provider,
            "last_success": "", "last_error": "", "uploaded": 0, "downloaded": 0,
            "conflict_count": 0, "conflicts": [], "store_count": 0,
        }

    def start(self) -> None:
        if not self.base_url or not self.token or self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, daemon=True, name="discover-cloud-sync")
        self._thread.start()
        self._watch_thread = threading.Thread(target=self._watch_loop, daemon=True, name="discover-cloud-watch")
        self._watch_thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._trigger.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2)
        if self._watch_thread and self._watch_thread.is_alive():
            self._watch_thread.join(timeout=2)

    def trigger(self) -> None:
        if self._thread is not None:
            self._trigger.set()

    def wait_initial(self, timeout: float = 5.0) -> bool:
        if not self.base_url or not self.token:
            return True
        return self._initial_done.wait(max(0, timeout))

    def status(self) -> dict:
        with self._status_lock:
            result = dict(self._status)
            result["conflicts"] = list(self._status["conflicts"])
            result["url_configured"] = bool(self.base_url)
            return result

    def _snapshot_local(self) -> dict[str, tuple[int, int]]:
        """Collect (mtime_ns, size) for all tracked files across active stores."""
        snap: dict[str, tuple[int, int]] = {}
        try:
            store_state = self.get_store_state() or {}
        except Exception:
            store_state = {}
        store_ids = ["shared"]
        for item in store_state.get("stores", []) or []:
            if isinstance(item, dict) and item.get("id"):
                sid = _safe_id(str(item["id"]))
                if sid and sid not in store_ids:
                    store_ids.append(sid)
        if "default" not in store_ids:
            store_ids.append("default")
        known_store_ids = set(store_ids)
        for sid in store_ids:
            for module, roots in _module_roots(sid).items():
                files = _exclude_default_inventory_mirrors(sid, module, _collect_files(roots), known_store_ids)
                for path in files.values():
                    try:
                        st = path.stat()
                        snap[str(path)] = (st.st_mtime_ns, st.st_size)
                    except OSError:
                        continue
        return snap

    def _watch_loop(self) -> None:
        """Poll local tracked files and trigger immediate cloud sync on any change."""
        self._initial_done.wait(timeout=10)
        self._last_snapshot = self._snapshot_local()
        while not self._stop.wait(self.watch_interval):
            if self._sync_lock.locked():
                continue
            current = self._snapshot_local()
            if self._last_snapshot is not None and current != self._last_snapshot:
                self._last_snapshot = current
                self.trigger()

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                self.sync_once()
                self._last_snapshot = self._snapshot_local()
            except Exception as exc:
                with self._status_lock:
                    self._status.update(connected=False, last_error=str(exc)[:400])
            finally:
                self._initial_done.set()
            self._trigger.wait(self.interval)
            self._trigger.clear()

    def _request(
        self,
        method: str,
        url: str,
        body: bytes | None = None,
        version: str | None = None,
        content_sha256: str | None = None,
    ):
        if self.provider == "google-apps-script":
            return self._request_google_apps_script(method, url, body, version, content_sha256)

        headers = {"Authorization": f"Bearer {self.token}", "Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/octet-stream"
        if version is not None:
            headers["If-Match"] = f'"{version}"'
        if content_sha256 is not None:
            headers["X-Discover-Content-SHA256"] = content_sha256
        request = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                return response.status, response.headers, response.read()
        except urllib.error.HTTPError as exc:
            detail = exc.read(2048).decode("utf-8", errors="replace")
            raise RuntimeError(f"云端返回 HTTP {exc.code}: {detail}") from exc

    def _request_google_apps_script(
        self,
        method: str,
        url: str,
        body: bytes | None,
        version: str | None,
        content_sha256: str | None,
    ):
        """Apps Script only accepts doGet/doPost; send the existing API operation as JSON POST."""
        api_path = urllib.parse.urlsplit(url).path
        payload: dict = {"method": method.upper(), "path": api_path, "token": self.token}
        if body is not None:
            payload["bodyBase64"] = base64.b64encode(body).decode("ascii")
            payload["expectedVersion"] = version or "0"
            payload["contentSha256"] = content_sha256 or ""
        request = urllib.request.Request(
            self.base_url,
            data=json.dumps(payload, separators=(",", ":")).encode("utf-8"),
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                raw = response.read()
        except urllib.error.HTTPError as exc:
            detail = exc.read(2048).decode("utf-8", errors="replace")
            raise RuntimeError(f"Google Drive 返回 HTTP {exc.code}: {detail}") from exc
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise RuntimeError("Google Drive 后端没有返回有效 JSON；请确认 Web App 部署为“任何人可访问”") from exc
        status = int(parsed.get("status", 200))
        if status >= 400:
            detail = str(parsed.get("error") or "Google Drive 请求失败")
            raise RuntimeError(f"云端返回 HTTP {status}: {detail[:300]}")
        if method.upper() == "GET" and "bodyBase64" in parsed:
            try:
                content = base64.b64decode(parsed["bodyBase64"], validate=True)
            except (ValueError, TypeError) as exc:
                raise RuntimeError("Google Drive 返回的文件内容编码无效") from exc
            return status, {"x-discover-version": str(parsed.get("version") or "")}, content
        return status, {}, raw

    def _base_path(self, store_id: str, module: str) -> str:
        path = (
            f"/api/v1/stores/{urllib.parse.quote(store_id, safe='')}"
            f"/modules/{urllib.parse.quote(module, safe='')}/files"
        )
        return path if self.provider == "google-apps-script" else f"{self.base_url}{path}"

    def _manifest(self, store_id: str, module: str) -> dict[str, dict]:
        _, _, raw = self._request("GET", self._base_path(store_id, module))
        parsed = json.loads(raw.decode("utf-8"))
        return {item["path"]: item for item in parsed.get("files", []) if isinstance(item, dict) and isinstance(item.get("path"), str)}

    def _store_manifests(self, store_id: str) -> dict[str, dict[str, dict]] | None:
        path = f"/api/v1/stores/{urllib.parse.quote(store_id, safe='')}/manifest"
        url = path if self.provider == "google-apps-script" else f"{self.base_url}{path}"
        try:
            _, _, raw = self._request("GET", url)
        except RuntimeError as exc:
            if "HTTP 404" not in str(exc):
                raise
            return None
        parsed = json.loads(raw.decode("utf-8"))
        modules = parsed.get("modules") or {}
        result: dict[str, dict[str, dict]] = {}
        for module, manifest in modules.items():
            if not isinstance(module, str) or not isinstance(manifest, list):
                continue
            result[module] = {
                item["path"]: item for item in manifest
                if isinstance(item, dict) and isinstance(item.get("path"), str)
            }
        return result

    def _remote_stores(self) -> set[str]:
        path = "/api/v1/stores"
        url = path if self.provider == "google-apps-script" else f"{self.base_url}{path}"
        _, _, raw = self._request("GET", url)
        parsed = json.loads(raw.decode("utf-8"))
        return {_safe_id(value) for value in parsed.get("stores", []) if isinstance(value, str)}

    def _download(self, store_id: str, module: str, relative: str) -> bytes:
        quoted = "/".join(urllib.parse.quote(part, safe="") for part in relative.split("/"))
        _, _, body = self._request("GET", f"{self._base_path(store_id, module)}/{quoted}")
        return body

    def _local_version(self, path: Path) -> str:
        stat = path.stat()
        signature = (stat.st_size, stat.st_mtime_ns)
        key = str(path)
        cached = self._local_hash_cache.get(key)
        if cached and cached[:2] == signature:
            return cached[2]
        version = _hash_file(path)
        self._local_hash_cache[key] = (signature[0], signature[1], version)
        return version

    def _upload(self, store_id: str, module: str, relative: str, local_path: Path, remote_version: str) -> str:
        quoted = "/".join(urllib.parse.quote(part, safe="") for part in relative.split("/"))
        before = local_path.stat()
        body = local_path.read_bytes()
        local_version = f"sha256:{hashlib.sha256(body).hexdigest()}"
        after = local_path.stat()
        cache_key = str(local_path)
        if (before.st_size, before.st_mtime_ns) == (after.st_size, after.st_mtime_ns):
            self._local_hash_cache[cache_key] = (after.st_size, after.st_mtime_ns, local_version)
        else:
            self._local_hash_cache.pop(cache_key, None)
        _, _, raw = self._request(
            "PUT", f"{self._base_path(store_id, module)}/{quoted}", body,
            remote_version, content_sha256=local_version,
        )
        return json.loads(raw.decode("utf-8"))["version"]

    @staticmethod
    def _write_download(local_path: Path, body: bytes) -> None:
        local_path.parent.mkdir(parents=True, exist_ok=True)
        fd, temp = tempfile.mkstemp(prefix=f".{local_path.name}.", suffix=".sync.tmp", dir=str(local_path.parent))
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(body)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temp, local_path)
        except Exception:
            try:
                os.unlink(temp)
            except OSError:
                pass
            raise

    @staticmethod
    def _preserve_initial_copy(local_path: Path, store_id: str, module: str, relative: str) -> Path:
        conflict_dir = _state_file().parent / "initial-conflicts"
        conflict_dir.mkdir(parents=True, exist_ok=True)
        safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", relative.replace("/", "__"))[:160]
        backup = conflict_dir / f"{store_id}__{module}__{int(time.time() * 1000)}__{safe_name}"
        shutil.copy2(local_path, backup)
        return backup

    def sync_once(self) -> dict:
        if not self.base_url or not self.token:
            return self.status()
        if not self._sync_lock.acquire(blocking=False):
            return self.status()
        uploaded = downloaded = 0
        conflicts: list[dict] = []
        store_state = self.get_store_state() or {}
        stores = store_state.get("stores") or []
        store_ids = {_safe_id(str(item.get("id") or "default")) for item in stores if isinstance(item, dict)}
        store_ids.add(_safe_id(str(store_state.get("active_store_id") or "default")))
        store_ids.add("shared")
        state = _read_state()
        try:
            store_ids.update(self._remote_stores())
            processed_stores: set[str] = set()
            while store_ids - processed_stores:
                pending = store_ids - processed_stores
                store_id = "shared" if "shared" in pending else min(pending)
                processed_stores.add(store_id)
                modules = _module_roots(store_id)
                remote_manifests = self._store_manifests(store_id)
                for module, roots in modules.items():
                    local_files = _exclude_default_inventory_mirrors(
                        store_id, module, _collect_files(roots), store_ids
                    )
                    if remote_manifests is None:
                        remote_files = self._manifest(store_id, module)
                    else:
                        remote_files = remote_manifests.get(module, {})
                    remote_files = _exclude_default_inventory_mirrors(
                        store_id, module, remote_files, store_ids
                    )
                    state_prefix = f"{self._state_namespace + '/' if self._state_namespace else ''}{store_id}/{module}/"
                    all_paths = set(local_files) | set(remote_files)
                    for relative in sorted(all_paths):
                        local_path = local_files.get(relative)
                        local_version = self._local_version(local_path) if local_path else None
                        remote_version = remote_files.get(relative, {}).get("version")
                        state_key = state_prefix + relative
                        prior = state.get(state_key) or {}

                        if local_version and remote_version and local_version == remote_version:
                            state[state_key] = {"local": local_version, "remote": remote_version}
                            continue
                        if store_id == "shared" and local_version and remote_version and not prior:
                            backup = self._preserve_initial_copy(local_path, store_id, module, relative)
                            body = self._download(store_id, module, relative)
                            self._write_download(local_path, body)
                            new_local = self._local_version(local_path)
                            state[state_key] = {"local": new_local, "remote": remote_version}
                            downloaded += 1
                            conflicts.append({
                                "store": store_id, "module": module, "path": relative,
                                "reason": f"首次连接采用云端共享配置；本机原副本已备份至 {backup}",
                            })
                            continue
                        if local_version and not remote_version:
                            # Never propagate deletions; restore the local copy remotely.
                            try:
                                new_remote = self._upload(store_id, module, relative, local_path, "0")
                                state[state_key] = {"local": self._local_version(local_path), "remote": new_remote}
                                uploaded += 1
                            except Exception as exc:
                                conflicts.append({"store": store_id, "module": module, "path": relative, "reason": str(exc)[:240]})
                            continue
                        if remote_version and not local_version:
                            try:
                                body = self._download(store_id, module, relative)
                                self._write_download(self._path_for(roots, relative), body)
                                new_local = self._local_version(self._path_for(roots, relative))
                                state[state_key] = {"local": new_local, "remote": remote_version}
                                downloaded += 1
                            except Exception as exc:
                                conflicts.append({"store": store_id, "module": module, "path": relative, "reason": str(exc)[:240]})
                            continue

                        local_changed = local_version != prior.get("local")
                        remote_changed = remote_version != prior.get("remote")
                        if prior and local_changed and not remote_changed:
                            try:
                                new_remote = self._upload(store_id, module, relative, local_path, remote_version or "0")
                                state[state_key] = {"local": self._local_version(local_path), "remote": new_remote}
                                uploaded += 1
                            except Exception as exc:
                                conflicts.append({"store": store_id, "module": module, "path": relative, "reason": str(exc)[:240]})
                        elif prior and remote_changed and not local_changed:
                            try:
                                body = self._download(store_id, module, relative)
                                self._write_download(local_path, body)
                                new_local = self._local_version(local_path)
                                state[state_key] = {"local": new_local, "remote": remote_version}
                                downloaded += 1
                            except Exception as exc:
                                conflicts.append({"store": store_id, "module": module, "path": relative, "reason": str(exc)[:240]})
                        else:
                            remote_mtime = _parse_remote_mtime(remote_files.get(relative, {}))
                            try:
                                local_mtime = local_path.stat().st_mtime if local_path else None
                            except OSError:
                                local_mtime = None
                            if local_mtime is not None and remote_mtime is not None:
                                try:
                                    if local_mtime >= remote_mtime:
                                        new_remote = self._upload(store_id, module, relative, local_path, remote_version or "0")
                                        state[state_key] = {"local": self._local_version(local_path), "remote": new_remote}
                                        uploaded += 1
                                    else:
                                        self._preserve_initial_copy(local_path, store_id, module, relative)
                                        body = self._download(store_id, module, relative)
                                        self._write_download(local_path, body)
                                        new_local = self._local_version(local_path)
                                        state[state_key] = {"local": new_local, "remote": remote_version}
                                        downloaded += 1
                                except Exception as exc:
                                    conflicts.append({"store": store_id, "module": module, "path": relative, "reason": str(exc)[:240]})
                            else:
                                conflicts.append({"store": store_id, "module": module, "path": relative, "reason": "本地与云端内容不同，且缺少时间戳，未自动覆盖"})
                if store_id == "shared":
                    restored_store_state = self.get_store_state() or {}
                    store_ids.update(
                        _safe_id(str(item.get("id") or "default"))
                        for item in (restored_store_state.get("stores") or [])
                        if isinstance(item, dict)
                    )
                    store_ids.add(_safe_id(str(restored_store_state.get("active_store_id") or "default")))

            _write_state(state)
            with self._status_lock:
                self._status.update(
                    connected=True, last_success=time.strftime("%Y-%m-%d %H:%M:%S"), last_error="",
                    uploaded=uploaded, downloaded=downloaded, conflict_count=len(conflicts),
                    conflicts=conflicts[:50], store_count=len(store_ids),
                )
            return self.status()
        except Exception as exc:
            with self._status_lock:
                self._status.update(connected=False, last_error=str(exc)[:400], uploaded=uploaded, downloaded=downloaded,
                                    conflict_count=len(conflicts), conflicts=conflicts[:50], store_count=len(store_ids))
            return self.status()
        finally:
            self._sync_lock.release()

    @staticmethod
    def _path_for(roots: list[tuple[Path, str]], relative: str) -> Path:
        for root, prefix in roots:
            if prefix.startswith("=") and relative == prefix[1:]:
                return root
            if prefix.startswith("="):
                continue
            if relative.startswith(prefix):
                rest = relative[len(prefix):]
                candidate = (root / Path(rest)).resolve()
                if candidate == root.resolve() or root.resolve() not in candidate.parents:
                    raise ValueError("无效的本地同步文件路径")
                return candidate
        raise ValueError("找不到本地同步目录映射")

