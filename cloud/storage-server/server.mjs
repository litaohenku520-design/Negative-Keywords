import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getStoreIntegrations, integrationNotReady } from './integrations.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_ROOT = path.resolve(process.env.DISCOVER_STORAGE_DATA || path.join(ROOT, 'data'));
const TOKEN = process.env.DISCOVER_STORAGE_TOKEN || '';
const PORT = Number(process.env.PORT || 8080);
const CONFIGURED_MAX_MB = Number(process.env.DISCOVER_STORAGE_MAX_MB || 100);
const MAX_BYTES = (Number.isFinite(CONFIGURED_MAX_MB) && CONFIGURED_MAX_MB > 0 ? CONFIGURED_MAX_MB : 100) * 1024 * 1024;
const FILE_LOCKS = new Map();
const HASH_CACHE = new Map();

if (TOKEN.length < 32) {
  console.error('DISCOVER_STORAGE_TOKEN must contain at least 32 characters.');
  process.exit(1);
}
fs.mkdirSync(DATA_ROOT, { recursive: true });

function safeSegment(value, label) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(value)) throw Object.assign(new Error(`Invalid ${label}`), { status: 400 });
  return value;
}

function filePathFor(store, moduleName, relative) {
  safeSegment(store, 'store');
  safeSegment(moduleName, 'module');
  const parts = relative.split('/');
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\') || /[\x00-\x1f]/.test(part))) {
    throw Object.assign(new Error('Invalid file path'), { status: 400 });
  }
  const base = path.join(DATA_ROOT, store, moduleName);
  const resolved = path.resolve(base, ...parts);
  if (!resolved.startsWith(`${base}${path.sep}`)) throw Object.assign(new Error('Invalid file path'), { status: 400 });
  return { base, resolved };
}

function assertNoSymlink(base, resolved, allowMissingLeaf = false) {
  const rel = path.relative(base, resolved).split(path.sep);
  let cursor = base;
  for (let i = 0; i < rel.length; i += 1) {
    cursor = path.join(cursor, rel[i]);
    try {
      const stat = fs.lstatSync(cursor);
      if (stat.isSymbolicLink()) throw Object.assign(new Error('Symbolic links are not allowed'), { status: 400 });
      if (i < rel.length - 1 && !stat.isDirectory()) throw Object.assign(new Error('Invalid file path'), { status: 400 });
    } catch (error) {
      if (error.code === 'ENOENT' && allowMissingLeaf) continue;
      if (error.code === 'ENOENT') return;
      throw error;
    }
  }
}

async function withFileLock(key, action) {
  const previous = FILE_LOCKS.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const current = previous.then(() => gate);
  FILE_LOCKS.set(key, current);
  await previous;
  try {
    return await action();
  } finally {
    release();
    if (FILE_LOCKS.get(key) === current) FILE_LOCKS.delete(key);
  }
}

function digest(buffer) {
  return `sha256:${crypto.createHash('sha256').update(buffer).digest('hex')}`;
}

function digestFile(filePath) {
  const stat = fs.statSync(filePath);
  const signature = `${stat.size}:${stat.mtimeMs}`;
  const cached = HASH_CACHE.get(filePath);
  if (cached?.signature === signature) return cached.version;
  const version = digest(fs.readFileSync(filePath));
  HASH_CACHE.set(filePath, { signature, version });
  return version;
}

function authorized(req) {
  const header = req.headers.authorization || '';
  const supplied = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '');
  const expected = Buffer.from(TOKEN);
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

function sendJson(res, status, value, extra = {}) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extra,
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES) throw Object.assign(new Error(`File exceeds ${Math.floor(MAX_BYTES / 1024 / 1024)} MB limit`), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function listFiles(directory, prefix = '') {
  if (!fs.existsSync(directory)) return [];
  const out = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const abs = path.join(directory, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(abs, rel));
    else if (entry.isFile()) {
      const stat = fs.statSync(abs);
      out.push({ path: rel, version: digestFile(abs), size: stat.size, modifiedAt: stat.mtime.toISOString() });
    }
  }
  return out;
}

const server = await import('node:http').then(({ createServer }) => createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/healthz') return sendJson(res, 200, { status: 'ok', service: 'discover-storage' });
    if (!authorized(req)) return sendJson(res, 401, { error: 'Unauthorized' });
    if (req.method === 'GET' && url.pathname === '/api/v1/stores') {
      const stores = fs.readdirSync(DATA_ROOT, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^[A-Za-z0-9_-]{1,80}$/.test(entry.name))
        .map((entry) => entry.name);
      return sendJson(res, 200, { stores });
    }
    const storeIntegrations = url.pathname.match(/^\/api\/v1\/stores\/([^/]+)\/integrations$/);
    if (req.method === 'GET' && storeIntegrations) {
      let store;
      try {
        store = decodeURIComponent(storeIntegrations[1]);
        safeSegment(store, 'store');
      } catch {
        return sendJson(res, 400, { error: 'Invalid store' });
      }
      return sendJson(res, 200, getStoreIntegrations(store));
    }
    const integrationSync = url.pathname.match(/^\/api\/v1\/stores\/([^/]+)\/integrations\/([A-Za-z0-9_-]+)\/sync$/);
    if (req.method === 'POST' && integrationSync) {
      let store;
      try {
        store = decodeURIComponent(integrationSync[1]);
        safeSegment(store, 'store');
      } catch {
        req.resume();
        return sendJson(res, 400, { error: 'Invalid store' });
      }
      const result = integrationNotReady(store, integrationSync[2]);
      if (!result) {
        req.resume();
        return sendJson(res, 404, { error: 'Unknown integration provider' });
      }
      req.resume();
      return sendJson(res, 501, result);
    }
    const storeManifest = url.pathname.match(/^\/api\/v1\/stores\/([^/]+)\/manifest$/);
    if (req.method === 'GET' && storeManifest) {
      const store = decodeURIComponent(storeManifest[1]);
      safeSegment(store, 'store');
      const storeRoot = path.join(DATA_ROOT, store);
      assertNoSymlink(DATA_ROOT, storeRoot);
      const modules = {};
      if (fs.existsSync(storeRoot)) {
        for (const entry of fs.readdirSync(storeRoot, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.isSymbolicLink() || !/^[A-Za-z0-9_-]{1,80}$/.test(entry.name)) continue;
          modules[entry.name] = listFiles(path.join(storeRoot, entry.name));
        }
      }
      return sendJson(res, 200, { modules });
    }
    const route = url.pathname.match(/^\/api\/v1\/stores\/([^/]+)\/modules\/([^/]+)\/files(?:\/(.*))?$/);
    if (!route) return sendJson(res, 404, { error: 'Not found' });
    const store = decodeURIComponent(route[1]);
    const moduleName = decodeURIComponent(route[2]);
    const relative = route[3] ? route[3].split('/').map(decodeURIComponent).join('/') : '';

    if (req.method === 'GET' && !relative) {
      const { base } = filePathFor(store, moduleName, 'manifest-placeholder');
      assertNoSymlink(DATA_ROOT, base);
      return sendJson(res, 200, { files: listFiles(base) });
    }

    if (req.method === 'GET' && relative) {
      const { base, resolved } = filePathFor(store, moduleName, relative);
      assertNoSymlink(DATA_ROOT, base);
      assertNoSymlink(base, resolved);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return sendJson(res, 404, { error: 'File not found' });
      const body = fs.readFileSync(resolved);
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': body.length,
        etag: `"${digest(body)}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      return res.end(body);
    }

    if (req.method === 'PUT' && relative) {
      const { base, resolved } = filePathFor(store, moduleName, relative);
      assertNoSymlink(DATA_ROOT, base);
      return await withFileLock(resolved, async () => {
        assertNoSymlink(base, resolved, true);
        const expected = String(req.headers['if-match'] || '').replace(/^"|"$/g, '');
        if (!expected) return sendJson(res, 428, { error: 'If-Match required' });
        const exists = fs.existsSync(resolved) && fs.statSync(resolved).isFile();
        const current = exists ? digestFile(resolved) : '0';
        if (current !== expected) return sendJson(res, 409, { error: 'Version conflict', currentVersion: current });
        const body = await readBody(req);
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        const temp = path.join(path.dirname(resolved), `.${path.basename(resolved)}.${crypto.randomUUID()}.tmp`);
        try {
          fs.writeFileSync(temp, body, { flag: 'wx', mode: 0o600 });
          fs.renameSync(temp, resolved);
        } finally {
          try { fs.unlinkSync(temp); } catch { /* renamed or absent */ }
        }
        const version = digest(body);
        const stat = fs.statSync(resolved);
        HASH_CACHE.set(resolved, { signature: `${stat.size}:${stat.mtimeMs}`, version });
        return sendJson(res, 200, { path: relative, version, size: body.length }, { etag: `"${version}"` });
      });
    }

    return sendJson(res, 405, { error: 'Method not allowed' }, { allow: 'GET, PUT' });
  } catch (error) {
    if (!res.headersSent) return sendJson(res, error.status || 500, { error: error.status ? error.message : 'Internal server error' });
    res.destroy();
  }
}));

server.listen(PORT, '0.0.0.0', () => console.log(`Discover storage listening on :${PORT}`));
