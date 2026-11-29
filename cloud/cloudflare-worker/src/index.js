const FILE_PATH_LIMIT = 300;
const STORE_LIMIT = 500;
const MAX_MANIFEST_FILES = 8000;
const CHUNK_BYTES = 1024 * 1024;

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  });
}

function authorized(request, token) {
  const header = request.headers.get('authorization') || '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token || supplied.length !== token.length) return false;
  let difference = 0;
  for (let index = 0; index < token.length; index += 1) {
    difference |= token.charCodeAt(index) ^ supplied.charCodeAt(index);
  }
  return difference === 0;
}

function safeSegment(value, label) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(value)) throw new Error(`Invalid ${label}`);
  return value;
}

function decodePart(value) {
  let decoded;
  try { decoded = decodeURIComponent(value); } catch { throw new Error('Invalid URL encoding'); }
  if (!decoded || decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\') || /[\x00-\x1f]/.test(decoded)) {
    throw new Error('Invalid file path');
  }
  return decoded;
}

function fileIdentity(store, moduleName, relative) {
  safeSegment(store, 'store');
  safeSegment(moduleName, 'module');
  const parts = relative.split('/').map(decodePart);
  if (!parts.length || parts.length > FILE_PATH_LIMIT) throw new Error('Invalid file path');
  const path = parts.join('/');
  const identityBytes = new TextEncoder().encode(`${store}/${moduleName}/${path}`).byteLength;
  if (identityBytes > 480) throw new Error('File path is too long');
  return { store, moduleName, path };
}

function expectedVersion(request) {
  return (request.headers.get('if-match') || '').replace(/^"|"$/g, '');
}

function safeVersion(value) {
  return /^sha256:[a-f0-9]{64}$/i.test(value);
}

async function readBodyLimited(request, maxBytes) {
  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > maxBytes) throw Object.assign(new Error('File size limit reached'), { status: 413 });
  if (!request.body) return new Uint8Array();

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw Object.assign(new Error('File size limit reached'), { status: 413 });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function sha256Version(body) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `sha256:${hex}`;
}

function rowToManifest(row) {
  return {
    path: row.path,
    version: row.version,
    size: Number(row.size),
    modifiedAt: row.modified_at,
  };
}

async function listStoreFiles(db, store, moduleName = null) {
  const statement = moduleName
    ? db.prepare(`
        SELECT module, path, version, size, modified_at
        FROM sync_files
        WHERE store = ? AND module = ?
        ORDER BY path
        LIMIT ?
      `).bind(store, moduleName, MAX_MANIFEST_FILES + 1)
    : db.prepare(`
        SELECT module, path, version, size, modified_at
        FROM sync_files
        WHERE store = ?
        ORDER BY module, path
        LIMIT ?
      `).bind(store, MAX_MANIFEST_FILES + 1);
  const result = await statement.all();
  if ((result.results || []).length > MAX_MANIFEST_FILES) {
    throw Object.assign(new Error('Manifest is too large; reduce the number of synced files'), { status: 507 });
  }
  return result.results || [];
}

async function storeManifest(db, store) {
  safeSegment(store, 'store');
  const rows = await listStoreFiles(db, store);
  const modules = {};
  for (const row of rows) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(row.module)) continue;
    (modules[row.module] ||= []).push(rowToManifest(row));
  }
  return modules;
}

function errorResponse(error) {
  if (error?.status) return json({ error: error.message }, error.status);
  const message = String(error?.message || '');
  if (/free tier|daily limit|database is full|SQLITE_FULL|storage limit/i.test(message)) {
    return json({ error: 'Cloudflare D1 free storage or daily quota is full; data was not overwritten. Check the D1 usage dashboard.' }, 507);
  }
  return json({ error: 'Storage backend unavailable' }, 503);
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method === 'GET' && url.pathname === '/healthz') {
    return json({ status: 'ok', service: 'discover-amzn-storage', database: 'd1-free' });
  }
  if (!authorized(request, env.DISCOVER_STORAGE_TOKEN)) return json({ error: 'Unauthorized' }, 401);

  if (request.method === 'GET' && url.pathname === '/api/v1/stores') {
    const result = await env.DATA.prepare(`
      SELECT DISTINCT store FROM sync_files ORDER BY store LIMIT ?
    `).bind(STORE_LIMIT + 1).all();
    const stores = (result.results || []).map((row) => row.store).filter((value) => /^[A-Za-z0-9_-]{1,80}$/.test(value));
    if (stores.length > STORE_LIMIT) return json({ error: 'Store count limit exceeded' }, 507);
    return json({ stores });
  }

  const aggregate = url.pathname.match(/^\/api\/v1\/stores\/([^/]+)\/manifest$/);
  if (request.method === 'GET' && aggregate) {
    try {
      return json({ modules: await storeManifest(env.DATA, decodeURIComponent(aggregate[1])) });
    } catch (error) {
      return errorResponse(error.status ? error : Object.assign(error, { status: 400 }));
    }
  }

  const route = url.pathname.match(/^\/api\/v1\/stores\/([^/]+)\/modules\/([^/]+)\/files(?:\/(.*))?$/);
  if (!route) return json({ error: 'Not found' }, 404);

  let store;
  let moduleName;
  try {
    store = decodeURIComponent(route[1]);
    moduleName = decodeURIComponent(route[2]);
    safeSegment(store, 'store');
    safeSegment(moduleName, 'module');
  } catch {
    return json({ error: 'Invalid path' }, 400);
  }

  if (request.method === 'GET' && !route[3]) {
    try {
      const rows = await listStoreFiles(env.DATA, store, moduleName);
      return json({ files: rows.map(rowToManifest) });
    } catch (error) {
      return errorResponse(error);
    }
  }

  let identity;
  if (route[3]) {
    try {
      identity = fileIdentity(store, moduleName, route[3]);
    } catch {
      return json({ error: 'Invalid file path' }, 400);
    }
  }

  if (request.method === 'GET' && identity) {
    const file = await env.DATA.prepare(`
      SELECT version, size, content_type, chunk_count
      FROM sync_files WHERE store = ? AND module = ? AND path = ?
    `).bind(identity.store, identity.moduleName, identity.path).first();
    if (!file) return json({ error: 'File not found' }, 404);

    let chunkNumber = 0;
    const stream = new ReadableStream({
      async pull(controller) {
        if (chunkNumber >= Number(file.chunk_count)) {
          controller.close();
          return;
        }
        try {
          const row = await env.DATA.prepare(`
            SELECT body FROM sync_file_chunks
            WHERE store = ? AND module = ? AND path = ? AND chunk_number = ?
          `).bind(identity.store, identity.moduleName, identity.path, chunkNumber).first();
          if (!row) throw new Error('Stored file chunk is missing');
          const bytes = Array.isArray(row.body) ? Uint8Array.from(row.body) : new Uint8Array(row.body);
          controller.enqueue(bytes);
          chunkNumber += 1;
        } catch (error) {
          controller.error(error);
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': file.content_type || 'application/octet-stream',
        'content-length': String(file.size),
        'etag': JSON.stringify(file.version),
        'x-discover-version': file.version,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  if (request.method === 'PUT' && identity) {
    const maxFileBytes = Math.min(10, Number(env.MAX_FILE_MB) || 10) * 1024 * 1024;
    const maxTotalBytes = Math.min(400, Number(env.MAX_TOTAL_MB) || 400) * 1024 * 1024;
    const expected = expectedVersion(request);
    if (!expected) return json({ error: 'If-Match required' }, 428);

    const claimedVersion = request.headers.get('x-discover-content-sha256') || '';
    if (!safeVersion(claimedVersion)) return json({ error: 'A valid X-Discover-Content-SHA256 header is required' }, 400);

    const current = await env.DATA.prepare(`
      SELECT version, size FROM sync_files WHERE store = ? AND module = ? AND path = ?
    `).bind(identity.store, identity.moduleName, identity.path).first();
    const currentVersion = current?.version || '0';
    if (currentVersion === claimedVersion) {
      return json({ path: route[3], version: claimedVersion, size: Number(current.size) });
    }
    if (currentVersion !== expected) return json({ error: 'Version conflict', currentVersion }, 409);

    let body;
    try {
      body = await readBodyLimited(request, maxFileBytes);
    } catch (error) {
      return errorResponse(error);
    }
    if (await sha256Version(body) !== claimedVersion) {
      return json({ error: 'Payload checksum does not match X-Discover-Content-SHA256' }, 422);
    }

    const usage = await env.DATA.prepare('SELECT COALESCE(SUM(size), 0) AS total FROM sync_files').first();
    const nextTotal = Number(usage?.total || 0) - Number(current?.size || 0) + body.byteLength;
    if (nextTotal > maxTotalBytes) {
      return json({ error: 'Dedicated free database limit reached (400 MB)' }, 507);
    }

    const chunkCount = Math.ceil(body.byteLength / CHUNK_BYTES);
    const modifiedAt = new Date().toISOString();
    const contentType = request.headers.get('content-type') || 'application/octet-stream';
    const statements = [
      env.DATA.prepare(`
        INSERT INTO sync_files (store, module, path, version, size, content_type, modified_at, chunk_count)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(store, module, path) DO UPDATE SET
          version = excluded.version,
          size = excluded.size,
          content_type = excluded.content_type,
          modified_at = excluded.modified_at,
          chunk_count = excluded.chunk_count
        WHERE sync_files.version = ?
      `).bind(
        identity.store, identity.moduleName, identity.path, claimedVersion,
        body.byteLength, contentType, modifiedAt, chunkCount, expected,
      ),
      env.DATA.prepare(`
        DELETE FROM sync_file_chunks
        WHERE store = ? AND module = ? AND path = ?
          AND EXISTS (
            SELECT 1 FROM sync_files
            WHERE store = ? AND module = ? AND path = ? AND version = ?
          )
      `).bind(
        identity.store, identity.moduleName, identity.path,
        identity.store, identity.moduleName, identity.path, claimedVersion,
      ),
    ];

    for (let chunkNumber = 0; chunkNumber < chunkCount; chunkNumber += 1) {
      const start = chunkNumber * CHUNK_BYTES;
      const part = body.subarray(start, Math.min(start + CHUNK_BYTES, body.byteLength));
      statements.push(env.DATA.prepare(`
        INSERT INTO sync_file_chunks (store, module, path, chunk_number, body)
        SELECT ?, ?, ?, ?, ?
        WHERE EXISTS (
          SELECT 1 FROM sync_files
          WHERE store = ? AND module = ? AND path = ? AND version = ?
        )
      `).bind(
        identity.store, identity.moduleName, identity.path, chunkNumber, part,
        identity.store, identity.moduleName, identity.path, claimedVersion,
      ));
    }

    const results = await env.DATA.batch(statements);
    const changed = Number(results[0]?.meta?.changes || 0);
    if (!changed) {
      const latest = await env.DATA.prepare(`
        SELECT version FROM sync_files WHERE store = ? AND module = ? AND path = ?
      `).bind(identity.store, identity.moduleName, identity.path).first();
      return json({ error: 'Version conflict', currentVersion: latest?.version || '0' }, 409);
    }
    return json({ path: route[3], version: claimedVersion, size: body.byteLength });
  }

  return json({ error: 'Method not allowed' }, 405, { allow: 'GET, PUT' });
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      return errorResponse(error);
    }
  },
};
