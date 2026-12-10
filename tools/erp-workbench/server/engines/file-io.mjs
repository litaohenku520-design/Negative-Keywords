import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PLUGIN_DATA_ROOT = path.resolve(__dirname, '..', 'data', 'inventory-sales');
export const STORE_ID = String(process.env.DISCOVER_STORE_ID || 'UPBestKS')
  .trim()
  .replace(/[^a-zA-Z0-9_-]/g, '_')
  .slice(0, 80) || 'UPBestKS';
export const DATA_DIR = path.join(PLUGIN_DATA_ROOT, STORE_ID);
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DEFAULT_DESKTOP_EXPORT_DIR = path.join(os.homedir(), 'Desktop', 'AMZ否词导出');
export const EXPORTS_DIR = String(process.env.DISCOVER_EXPORT_DIR || '').trim() || DEFAULT_DESKTOP_EXPORT_DIR;
export const RESULT_PATH = path.join(DATA_DIR, 'inventory-sales-result.json');
export const MODEL_MAPPING_PATH = path.join(DATA_DIR, 'model-mapping.json');
export const SUANPOT_PRESET_PATH = path.resolve(__dirname, 'suanpot-model-mapping.json');

export function ensureExportDir() {
  const dir = EXPORTS_DIR;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function sanitizeUploadedFileName(fileName) {
  const safeName = path.basename(String(fileName || 'report')).replace(/[<>:"/\\|?*]/g, '_');
  const extension = path.extname(safeName).toLowerCase();
  if (!['.xlsx', '.xlsm', '.csv', '.txt'].includes(extension)) {
    throw new Error('仅支持 XLSX、XLSM、CSV 和制表符 TXT 报告');
  }
  return safeName;
}

export function saveUploadedFile(fileName, base64Content) {
  const safeName = sanitizeUploadedFileName(fileName);
  const cleanB64 = String(base64Content || '').replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!cleanB64) throw new Error('上传文件内容为空');
  if (cleanB64.length > 56_000_000) throw new Error('单个报告不能超过 40 MB');

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const outPath = path.join(UPLOADS_DIR, `${Date.now()}_${safeName}`);
  fs.writeFileSync(outPath, Buffer.from(cleanB64, 'base64'));
  return outPath;
}

function resolveChildFile(directory, filePath, kind) {
  const resolvedPath = path.resolve(String(filePath || ''));
  const relativePath = path.relative(directory, resolvedPath);
  if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new Error(`文件必须来自插件上传的${kind}目录`);
  }
  if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
    throw new Error(`找不到${kind}文件`);
  }
  return resolvedPath;
}

export function resolveUploadedFile(filePath) {
  return resolveChildFile(UPLOADS_DIR, filePath, '上传');
}

export function resolveExportFile(filePath) {
  return resolveChildFile(EXPORTS_DIR, filePath, '导出');
}

export function clearInventorySalesData() {
  fs.rmSync(UPLOADS_DIR, { recursive: true, force: true });
  if (fs.existsSync(RESULT_PATH)) fs.unlinkSync(RESULT_PATH);
}

function parseDelimitedText(text, delimiter = ',') {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((v) => v !== '')) rows.push(row);
  }
  return rows;
}

function normalizeCellValue(val) {
  if (val == null) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if (val.result !== undefined) return normalizeCellValue(val.result);
    if (Array.isArray(val.richText)) return val.richText.map((r) => r.text).join('');
    if (val.text !== undefined) return String(val.text);
  }
  return val;
}

export async function readSpreadsheetRows(filePath, sheetSelector = 0) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`文件不存在: ${filePath}`);
  }
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv' || ext === '.txt') {
    const raw = fs.readFileSync(filePath, 'utf8');
    const sheetName = ext === '.txt' ? 'TSV' : 'CSV';
    const rows = parseDelimitedText(raw, ext === '.txt' ? '\t' : ',');
    return { sheetNames: [sheetName], sheetName, rows };
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const sheetNames = wb.worksheets.map((ws) => ws.name);
  let ws = null;
  if (typeof sheetSelector === 'number') {
    ws = wb.worksheets[sheetSelector] || wb.worksheets[0];
  } else {
    ws = wb.getWorksheet(sheetSelector) || wb.worksheets[0];
  }
  if (!ws) throw new Error(`工作表为空: ${filePath}`);
  const rows = [];
  const colCount = ws.columnCount || 0;
  ws.eachRow({ includeEmpty: false }, (row) => {
    const arr = [];
    for (let c = 1; c <= colCount; c++) {
      arr.push(normalizeCellValue(row.getCell(c).value));
    }
    if (arr.some((v) => v !== '' && v != null)) {
      rows.push(arr);
    }
  });
  return { sheetNames, sheetName: ws.name, rows };
}

export async function readAllSheets(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`文件不存在: ${filePath}`);
  }
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv' || ext === '.txt') {
    const parsed = await readSpreadsheetRows(filePath, 0);
    return { [parsed.sheetName]: parsed.rows };
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const out = {};
  for (const ws of wb.worksheets) {
    const rows = [];
    const colCount = ws.columnCount || 0;
    ws.eachRow({ includeEmpty: false }, (row) => {
      const arr = [];
      for (let c = 1; c <= colCount; c++) {
        arr.push(normalizeCellValue(row.getCell(c).value));
      }
      if (arr.some((v) => v !== '' && v != null)) rows.push(arr);
    });
    out[ws.name] = rows;
  }
  return out;
}

export async function previewFileHeaders(filePath, sheetSelector = 0) {
  const parsed = await readSpreadsheetRows(filePath, sheetSelector);
  const headers = (parsed.rows[0] || []).map((h, i) => ({
    index: i,
    name: String(h ?? '').trim() || `Col_${i + 1}`,
  }));
  return {
    fileName: path.basename(filePath),
    sheetNames: parsed.sheetNames,
    sheetName: parsed.sheetName,
    rowCount: Math.max(0, parsed.rows.length - 1),
    headers,
    sampleRows: parsed.rows.slice(1, 4),
  };
}
