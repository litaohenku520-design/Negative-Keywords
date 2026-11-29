import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORE_ID = String(process.env.DISCOVER_STORE_ID || 'default').replace(/[^A-Za-z0-9_-]/g, '_');
const DATA_DIR = path.resolve(process.env.DISCOVER_STORE_DATA_DIR || path.join(__dirname, 'data'));
const OUTPUT_PATH = path.join(DATA_DIR, `UPBestKS_广告周复盘_${STORE_ID}.xlsx`);

function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'));
  } catch {
    return fallback;
  }
}

function excelValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

function addRowsSheet(workbook, name, rows) {
  const sheet = workbook.addWorksheet(name.slice(0, 31));
  const safeRows = Array.isArray(rows) ? rows.filter((row) => row && typeof row === 'object' && !Array.isArray(row)) : [];
  const columns = [...new Set(safeRows.flatMap((row) => Object.keys(row)))];
  if (!columns.length) {
    sheet.addRow(['暂无记录']);
    return sheet;
  }
  sheet.columns = columns.map((header) => ({ header, key: header, width: Math.min(42, Math.max(14, header.length * 2 + 4)) }));
  for (const row of safeRows) {
    sheet.addRow(Object.fromEntries(columns.map((key) => [key, excelValue(row[key])])));
  }
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, safeRows.length + 1), column: columns.length } };
  sheet.getRow(1).height = 24;
  sheet.getRow(1).eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '17365D' } };
    cell.font = { bold: true, color: { argb: 'FFFFFF' }, name: 'Microsoft YaHei', size: 10 };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  for (let row = 2; row <= safeRows.length + 1; row += 1) {
    if (row % 2 === 1) {
      sheet.getRow(row).eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'F3F6FA' } };
      });
    }
  }
  return sheet;
}

const workbook = new ExcelJS.Workbook();
workbook.creator = 'Discover amzn';
workbook.created = new Date();
workbook.modified = new Date();
workbook.properties.title = `广告周复盘 - ${STORE_ID}`;
workbook.properties.subject = '广告活动、广告位、周计划与优化记录';

const summary = workbook.addWorksheet('备份说明');
summary.columns = [{ width: 24 }, { width: 48 }];
summary.addRows([
  ['项目', '内容'],
  ['店铺', STORE_ID],
  ['生成时间', new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })],
  ['包含工作表', '7天广告、14天广告、自动调整、7天广告位、14天广告位、周计划、优化复盘'],
  ['数据目录', `按店铺隔离目录 / ${STORE_ID}`],
]);
summary.views = [{ state: 'frozen', ySplit: 1 }];
summary.getRow(1).eachCell((cell) => {
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '17365D' } };
  cell.font = { bold: true, color: { argb: 'FFFFFF' }, name: 'Microsoft YaHei', size: 10 };
});

const campaignData = readJson('upbestks_data.json', {});
const placementData = readJson('placement_data.json', {});
const checklist = readJson('checklist_state.json', []);
const optimizationLog = readJson('optimization_log.json', []);
addRowsSheet(workbook, '广告活动_7天', campaignData.d7);
addRowsSheet(workbook, '广告活动_14天', campaignData.d14);
addRowsSheet(workbook, '自动调整', campaignData.auto_up);
addRowsSheet(workbook, '广告位_7天', placementData.p7);
addRowsSheet(workbook, '广告位_14天', placementData.p14);
addRowsSheet(workbook, '周计划', checklist);
addRowsSheet(workbook, '优化复盘', optimizationLog);

fs.mkdirSync(DATA_DIR, { recursive: true });
const tempPath = `${OUTPUT_PATH}.${process.pid}.tmp`;
try {
  await workbook.xlsx.writeFile(tempPath);
  fs.renameSync(tempPath, OUTPUT_PATH);
} finally {
  try { fs.unlinkSync(tempPath); } catch { /* already renamed or absent */ }
}
process.stdout.write(JSON.stringify({ ok: true, fileName: path.basename(OUTPUT_PATH), size: fs.statSync(OUTPUT_PATH).size }));
