export interface PersistedKeywordReport<T = unknown> {
  version: 1;
  scope: string;
  storeId: string;
  marketplace: string;
  fileName: string;
  importedAt: string;
  updatedAt: string;
  rows: T[];
}

const DB_NAME = 'discover-amzn-neg-keyword';
const STORE_NAME = 'reports';
const REPORT_VERSION = 1;
const TRANSFER_CHUNK_BYTES = 192 * 1024;
const MAX_REPORT_BYTES = 10 * 1024 * 1024;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前运行环境不支持 IndexedDB，无法本地持久化否词报告'));
      return;
    }
    const request = indexedDB.open(DB_NAME, REPORT_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'scope' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('打开本地否词数据失败'));
    request.onblocked = () => reject(new Error('本地否词数据库正在被旧页面占用，请关闭重复的插件页面后重试'));
  });
}

export function keywordReportScope(storeId: string, marketplace: string): string {
  return `${String(storeId || 'default').trim()}::${String(marketplace || 'US').trim().toUpperCase()}`;
}

export async function loadKeywordReport<T>(scope: string): Promise<PersistedKeywordReport<T> | null> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(scope);
      request.onsuccess = () => resolve((request.result as PersistedKeywordReport<T> | undefined) || null);
      request.onerror = () => reject(request.error || new Error('读取本地否词报告失败'));
    });
  } finally {
    database.close();
  }
}

export async function saveKeywordReport<T>(report: PersistedKeywordReport<T>): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(report);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('本地保存否词报告失败'));
      transaction.onabort = () => reject(transaction.error || new Error('本地保存否词报告失败'));
    });
  } finally {
    database.close();
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const stride = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += stride) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + stride, bytes.length)));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function gzipReport(report: PersistedKeywordReport): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持报告压缩，已保留本地数据，服务器同步稍后重试');
  }
  const input = new Blob([JSON.stringify(report)]).stream();
  const compressed = await new Response(input.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  return new Uint8Array(compressed);
}

async function ungzipReport<T>(bytes: Uint8Array): Promise<PersistedKeywordReport<T>> {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持恢复压缩的否词报告');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text()) as PersistedKeywordReport<T>;
}

type ApiFetch = (path: string, options?: RequestInit & { timeoutMs?: number }) => Promise<any>;

const pendingUploads = new Map<string, { report: PersistedKeywordReport<any>; apiFetch: ApiFetch }>();
let uploadRunner: Promise<void> | null = null;
let uploadTimer: number | null = null;

export async function uploadKeywordReport<T>(report: PersistedKeywordReport<T>, apiFetch: ApiFetch): Promise<void> {
  const bytes = await gzipReport(report);
  if (bytes.byteLength > MAX_REPORT_BYTES) {
    throw new Error(`压缩后的报告为 ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB，超过云端单文件 10 MB 限制；本地副本已保存`);
  }
  const uploadId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const totalChunks = Math.ceil(bytes.byteLength / TRANSFER_CHUNK_BYTES);
  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * TRANSFER_CHUNK_BYTES;
    const chunk = bytes.subarray(start, Math.min(start + TRANSFER_CHUNK_BYTES, bytes.byteLength));
    await apiFetch('/api/neg-keyword/report/chunk', {
      method: 'POST',
      body: JSON.stringify({
        store_id: report.storeId,
        marketplace: report.marketplace,
        upload_id: uploadId,
        chunk_index: index,
        total_chunks: totalChunks,
        chunk_base64: bytesToBase64(chunk),
      }),
      timeoutMs: 120000,
    });
  }
  await apiFetch('/api/neg-keyword/report/commit', {
    method: 'POST',
    body: JSON.stringify({
      store_id: report.storeId,
      marketplace: report.marketplace,
      upload_id: uploadId,
      total_chunks: totalChunks,
      file_name: report.fileName,
      expected_rows: report.rows.length,
    }),
    timeoutMs: 120000,
  });
}

export function queueKeywordReportUpload<T>(report: PersistedKeywordReport<T>, apiFetch: ApiFetch): void {
  pendingUploads.set(report.scope, { report, apiFetch });
  if (uploadTimer !== null) window.clearTimeout(uploadTimer);
  uploadTimer = window.setTimeout(() => {
    uploadTimer = null;
    if (uploadRunner) return;
    uploadRunner = (async () => {
      while (pendingUploads.size > 0) {
        const [scope, item] = pendingUploads.entries().next().value as [string, { report: PersistedKeywordReport<any>; apiFetch: ApiFetch }];
        pendingUploads.delete(scope);
        try {
          await uploadKeywordReport(item.report, item.apiFetch);
        } catch (error) {
          console.warn('[否词工具] 报告已本地保存，后台服务器同步失败:', error);
        }
      }
    })().finally(() => { uploadRunner = null; });
  }, 2000);
}

export async function downloadKeywordReport<T>(
  storeId: string,
  marketplace: string,
  apiFetch: ApiFetch,
): Promise<PersistedKeywordReport<T> | null> {
  const query = `store_id=${encodeURIComponent(storeId)}&marketplace=${encodeURIComponent(marketplace)}`;
  const first = await apiFetch(`/api/neg-keyword/report?${query}&offset=0`);
  if (!first?.exists) return null;
  const totalBytes = Number(first.total_bytes || 0);
  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0 || totalBytes > MAX_REPORT_BYTES) {
    throw new Error('服务器上的否词报告大小无效或超过 10 MB 限制');
  }
  const chunks: Uint8Array[] = [];
  let offset = 0;
  let revision = String(first.revision || '');
  let response = first;
  while (offset < totalBytes) {
    if (!response?.chunk_base64 || String(response.revision || '') !== revision) {
      throw new Error('服务器报告在读取期间发生变化，请稍后重试');
    }
    const chunk = base64ToBytes(response.chunk_base64);
    if (!chunk.length || offset + chunk.length > totalBytes) throw new Error('服务器报告分块不完整');
    chunks.push(chunk);
    offset += chunk.length;
    if (offset < totalBytes) response = await apiFetch(`/api/neg-keyword/report?${query}&offset=${offset}`);
  }
  const bytes = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, cursor);
    cursor += chunk.length;
  }
  const report = await ungzipReport<T>(bytes);
  if (report.storeId !== storeId || report.marketplace.toUpperCase() !== marketplace.toUpperCase()) {
    throw new Error('服务器报告的店铺或站点与当前选择不一致');
  }
  return report;
}
