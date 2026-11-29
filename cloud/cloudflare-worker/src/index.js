const FILE_PATH_LIMIT = 300;
const STORE_LIMIT = 500;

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

function fileKey(store, moduleName, relative) {
  safeSegment(store, 'store');
  safeSegment(moduleName, 'module');
  const parts = relative.split('/').map(decodePart);
  if (!parts.length || parts.length > FILE_PATH_LIMIT) throw new Error('Invalid file path');
  return `${store}/${moduleName}/${parts.join('/')}`;
}

function versionOf(object) {
  return object?.customMetadata?.version || (object?.etag ? `etag:${object.etag}` : '');
}

function manifestItem(object, prefix) {
  return {
    path: object.key.slice(prefix.length),
    version: versionOf(object),
    size: object.size,
    modifiedAt: object.uploaded?.toISOString?.() || null,
  };
}

async function listObjects(bucket, options = {}, maxItems = 10000) {
  const objects = [];
  let cursor;
  do {
    const page = await bucket.list({ ...options, limit: 1000, cursor, include: ['customMetadata'] });
    objects.push(...page.objects);
    if (objects.length > maxItems) throw Object.assign(new Error('Object count limit exceeded'), { status: 507 });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

async function moduleManifest(bucket, store, moduleName) {
  safeSegment(store, 'store');
  safeSegment(moduleName, 'module');
  const prefix = `${store}/${moduleName}/`;
  const objects = await listObjects(bucket, { prefix });
  return objects.map((object) => manifestItem(object, prefix));
}

async function storeManifest(bucket, store) {
  safeSegment(store, 'store');
  const prefix = `${store}/`;
  const objects = await listObjects(bucket, { prefix });
  const modules = {};
  for (const object of objects) {
    const rest = object.key.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash < 1) continue;
    const moduleName = rest.slice(0, slash);
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(moduleName)) continue;
    (modules[moduleName] ||= []).push(manifestItem(object, `${prefix}${moduleName}/`));
  }
  return modules;
}

async function bucketUsage(bucket, replacingKey, maxObjects = 10000) {
  let total = 0;
  let replacedSize = 0;
  let objectCount = 0;
  let cursor;
  do {
    const page = await bucket.list({ limit: 1000, cursor });
    for (const object of page.objects) {
      objectCount += 1;
      total += object.size;
      if (object.key === replacingKey) replacedSize = object.size;
    }
    if (objectCount > maxObjects) return { total, replacedSize, objectCount, capped: true };
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { total, replacedSize, objectCount, capped: false };
}

function sha256Bytes(value) {
  const hex = value.slice('sha256:'.length);
  if (!/^[a-f0-9]{64}$/i.test(hex)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes.buffer;
}

async function readBodyLimited(request, maxBytes) {
  if (!request.body) return new ArrayBuffer(0);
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
        throw Object.assign(new Error('Payload exceeds file limit'), { status: 413 });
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
  return body.buffer;
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method === 'GET' && url.pathname === '/healthz') {
    return json({ status: 'ok', service: 'discover-amzn-storage' });
  }
  if (!authorized(request, env.DISCOVER_STORAGE_TOKEN)) return json({ error: 'Unauthorized' }, 401);

  if (request.method === 'GET' && url.pathname === '/api/v1/stores') {
    const prefixes = new Set();
    let cursor;
    do {
      const page = await env.DATA.list({ delimiter: '/', limit: 1000, cursor });
      for (const prefix of page.delimitedPrefixes || []) {
        const store = prefix.slice(0, -1);
        if (/^[A-Za-z0-9_-]{1,80}$/.test(store)) prefixes.add(store);
      }
      if (prefixes.size > STORE_LIMIT) return json({ error: 'Store count limit exceeded' }, 507);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return json({ stores: [...prefixes].sort() });
  }

  const aggregate = url.pathname.match(/^\/api\/v1\/stores\/([^/]+)\/manifest$/);
  if (request.method === 'GET' && aggregate) {
    try {
      return json({ modules: await storeManifest(env.DATA, decodeURIComponent(aggregate[1])) });
    } catch (error) {
      return json({ error: error.status === 507 ? error.message : 'Invalid store' }, error.status || 400);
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
    try { return json({ files: await moduleManifest(env.DATA, store, moduleName) }); }
    catch (error) { return json({ error: error.status === 507 ? error.message : 'Invalid path' }, error.status || 400); }
  }

  let key;
  if (route[3]) {
    try { key = fileKey(store, moduleName, route[3].split('/').join('/')); }
    catch { return json({ error: 'Invalid file path' }, 400); }
  }

  if (request.method === 'GET' && key) {
    const object = await env.DATA.get(key);
    if (!object) return json({ error: 'File not found' }, 404);
    return new Response(object.body, {
      status: 200,
      headers: {
        'content-type': object.httpMetadata?.contentType || 'application/octet-stream',
        'content-length': String(object.size),
        'etag': object.httpEtag,
        'x-discover-version': versionOf(object),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  if (request.method === 'PUT' && key) {
    const length = Number(request.headers.get('content-length') || 0);
    const maxFileBytes = Math.min(25, Number(env.MAX_FILE_MB) || 25) * 1024 * 1024;
    if (length > maxFileBytes) return json({ error: `File exceeds ${Math.floor(maxFileBytes / 1024 / 1024)} MB limit` }, 413);
    const expected = (request.headers.get('if-match') || '').replace(/^"|"$/g, '');
    if (!expected) return json({ error: 'If-Match required' }, 428);
    const current = await env.DATA.head(key);
    const currentVersion = current ? versionOf(current) : '0';
    if (currentVersion !== expected) return json({ error: 'Version conflict', currentVersion }, 409);
    const claimedVersion = request.headers.get('x-discover-content-sha256') || '';
    const checksum = sha256Bytes(claimedVersion);
    if (!checksum) return json({ error: 'A valid X-Discover-Content-SHA256 header is required' }, 400);
    let body;
    try {
      body = await readBodyLimited(request, maxFileBytes);
    } catch (error) {
      if (error.status === 413) return json({ error: `File exceeds ${Math.floor(maxFileBytes / 1024 / 1024)} MB limit` }, 413);
      throw error;
    }
    const maxTotalBytes = Math.min(8, Number(env.MAX_TOTAL_GB) || 8) * 1024 * 1024 * 1024;
    const usage = await bucketUsage(env.DATA, key);
    if (usage.capped || usage.total - usage.replacedSize + body.byteLength > maxTotalBytes) {
      return json({ error: `Dedicated bucket limit reached (${Math.floor(maxTotalBytes / 1024 / 1024 / 1024)} GB)` }, 507);
    }
    const onlyIf = current ? { etagMatches: current.etag } : { etagDoesNotMatch: '*' };
    const object = await env.DATA.put(key, body, {
      onlyIf,
      sha256: checksum,
      customMetadata: { version: claimedVersion },
      httpMetadata: { contentType: request.headers.get('content-type') || 'application/octet-stream' },
    });
    if (!object) return json({ error: 'Version conflict', currentVersion: versionOf(await env.DATA.head(key)) || '0' }, 409);
    return json({ path: route[3], version: claimedVersion, size: body.byteLength }, 200, { etag: object.httpEtag });
  }

  return json({ error: 'Method not allowed' }, 405, { allow: 'GET, PUT' });
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      return json({ error: 'Internal server error' }, 500);
    }
  },
};
