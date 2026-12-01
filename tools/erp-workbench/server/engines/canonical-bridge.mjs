import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STORE_ID, resolveUploadedFile } from './file-io.mjs';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(dirname, '../../../..');
const ingestModule = 'shell.data_core.report_ingest';
const overviewPath = path.join(pluginRoot, 'shell', 'data_core', 'overview.py');
const dbRoot = path.join(pluginRoot, 'stores');
const statusPath = path.join(dbRoot, STORE_ID, 'last-ingest.json');
const queue = [];
const queuedPaths = new Set();
let active = null;
let last = null;

function saveLast(job) {
  const record = {
    fileName: job.fileName,
    state: job.state,
    startedAt: job.startedAt || null,
    finishedAt: job.finishedAt || null,
    importedRows: job.importedRows || 0,
    sheets: job.sheets || [],
    error: job.error || null,
  };
  fs.mkdirSync(path.dirname(statusPath), { recursive: true });
  const temporary = `${statusPath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(record), 'utf8');
  fs.renameSync(temporary, statusPath);
  last = record;
}

function publicJob(job) {
  if (!job) return null;
  return { fileName: job.fileName, state: job.state, startedAt: job.startedAt || null };
}

export function getCanonicalStatus() {
  if (!last && fs.existsSync(statusPath)) {
    try { last = JSON.parse(fs.readFileSync(statusPath, 'utf8')); } catch { last = null; }
  }
  return { storeId: STORE_ID, running: publicJob(active), pending: queue.map(publicJob), last };
}

export function getCanonicalOverview() {
  if (!fs.existsSync(path.join(dbRoot, STORE_ID, 'analytics.db'))) {
    return Promise.resolve({ storeId: STORE_ID, available: false });
  }
  const executable = process.env.DISCOVER_PYTHON_EXECUTABLE || (process.platform === 'win32' ? 'py' : 'python3');
  const args = executable === 'py'
    ? ['-3', overviewPath, '--store', STORE_ID, '--db-root', dbRoot]
    : [overviewPath, '--store', STORE_ID, '--db-root', dbRoot];
  return new Promise((resolve, reject) => {
    execFile(executable, args, { cwd: pluginRoot, windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) return reject(new Error(String(stderr || error.message).slice(0, 500)));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('分析库概览返回了无效数据')); }
    });
  });
}

function runNext() {
  if (active || !queue.length) return;
  const job = queue.shift();
  active = job;
  job.state = 'running';
  job.startedAt = new Date().toISOString();
  const executable = process.env.DISCOVER_PYTHON_EXECUTABLE || (process.platform === 'win32' ? 'py' : 'python3');
  const args = executable === 'py'
    ? ['-3', '-m', ingestModule, '--store', STORE_ID, '--db-root', dbRoot, job.filePath]
    : ['-m', ingestModule, '--store', STORE_ID, '--db-root', dbRoot, job.filePath];
  let stdout = '';
  let stderr = '';
  const child = spawn(executable, args, { cwd: pluginRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-262144); });
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8192); });
  let finished = false;
  const finish = (error) => {
    if (finished) return;
    finished = true;
    job.finishedAt = new Date().toISOString();
    if (error) {
      job.state = 'failed';
      job.error = String(error).slice(0, 500);
    } else {
      try {
        const parsed = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
        job.importedRows = parsed.imported_rows || 0;
        job.sheets = (parsed.sheets || []).map(s => ({ sheet: s.sheet, kind: s.kind, rows: s.rows, status: s.status }));
        job.state = job.importedRows > 0 ? 'completed'
          : job.sheets.every(s => s.status === 'already_imported') ? 'unchanged' : 'unsupported';
      } catch {
        job.state = 'failed';
        job.error = '标准化导入没有返回有效结果';
      }
    }
    try { saveLast(job); } catch (cause) { console.error('canonical status save failed', cause); }
    queuedPaths.delete(job.filePath);
    active = null;
    setImmediate(runNext);
  };
  child.on('error', cause => finish(cause.message));
  child.on('close', code => finish(code === 0 ? null : stderr || `导入进程退出码 ${code}`));
}

export function queueCanonicalImport(filePath) {
  const safePath = resolveUploadedFile(filePath);
  if (!fs.existsSync(path.join(pluginRoot, 'shell', 'data_core', 'report_ingest.py'))) return { queued: false, reason: '标准化导入脚本未安装' };
  if (queuedPaths.has(safePath)) return { queued: true, alreadyQueued: true };
  const job = { filePath: safePath, fileName: path.basename(safePath), state: 'pending' };
  queuedPaths.add(safePath);
  queue.push(job);
  setImmediate(runNext);
  return { queued: true, pending: queue.length };
}
