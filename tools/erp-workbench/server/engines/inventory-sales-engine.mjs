import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { ensureExportDir, RESULT_PATH, readAllSheets, readSpreadsheetRows } from './file-io.mjs';

const SNAPSHOT_PATH = RESULT_PATH;
const SALES_DAYS_DEFAULT = 22;
const ALERT_DANGER_DAYS = 15;
const ALERT_WARNING_DAYS = 30;
const TRANSIT_DAYS = { usSea: 40, usAir: 15, usExpress: 30, euTruck: 30, euAir: 15 };

const SUANDUCK_FIELDS = {
  asin: [/^asin$/], parentAsin: [/^父asin$/, /^parentasin$/], msku: [/^msku$/], sku: [/^sku$/],
  productName: [/^品名$/, /^product.?name$/, /^title$/], site: [/^站点$/, /^site$/], shop: [/^店铺$/, /^shop$/],
  fbaDaysSource: [/^fba可售天数$/], fbaAvailable: [/^fba可售$/, /afn.fulfillable.quantity$/],
  fbaUnsellable: [/^不可售$/, /^fba不可售$/, /afn.unsellable.quantity$/],
  fbaReserved: [/^fba预留数$/, /^fba预留$/, /afn.reserved.quantity$/],
  reservedTransit: [/^预留转运$/], reservedProcessing: [/^预留处理中$/], inboundReceiving: [/^入库正在接收$/],
  reservedOrder: [/^预留订单$/], inboundProcessing: [/^入库处理中$/], inboundShipped: [/^入库已发货$/],
  fbaInTransit: [/^fba在途$/], investigating: [/^调查中$/], fbaTotal: [/^fba总库存$/, /afn.total.quantity$/],
  avgDailySales: [/^均值$/, /^日均销量$/, /daily.sales/], subtotal: [/^小计$/, /^销量小计$/], monthSales: [/^month.sales$/],
};

const AD_FIELDS = {
  portfolioName: [/^广告组合名称$/, /^portfolio name$/], currency: [/^货币$/, /^currency$/],
  campaignName: [/^广告活动名称$/, /^campaign name$/], adGroupName: [/^广告组名称$/, /^ad group name$/],
  retailer: [/^零售商$/, /^retailer$/], country: [/^国家\/地区$/, /^country$/],
  advertisedSku: [/^广告sku$/, /^advertised sku$/], advertisedAsin: [/^广告asin$/, /^advertised asin$/],
  impressions: [/^展示量$/, /^impressions$/], clicks: [/^点击量$/, /^clicks$/],
  ctr: [/^点击率.*ctr.*$/, /^click.through rate.*ctr.*$/], cpc: [/^单次点击成本.*cpc.*$/, /^cost per click.*cpc.*$/],
  spend: [/^花费$/, /^spend$/], sales7d: [/^7天总销售额$/, /^7 day total sales$/],
  acos: [/^广告投入产出比.*acos.*$/, /^total advertising cost of sales.*acos.*$/],
  roas: [/^总广告投资回报率.*roas.*$/, /^total return on advertising spend.*roas.*$/],
  orders7d: [/^7天总订单数.*$/, /^7 day total orders.*$/], units7d: [/^7天总销售量.*$/, /^7 day total units.*$/],
  conversionRate: [/^7天的转化率$/, /^7 day conversion rate$/], adSkuUnits7d: [/^7天内广告sku销售量.*$/, /^7 day advertised sku units.*$/],
  otherSkuUnits7d: [/^7天内其他sku销售量.*$/, /^7 day other sku units.*$/], adSkuSales7d: [/^7天内广告sku销售额$/, /^7 day advertised sku sales$/],
  otherSkuSales7d: [/^7天内其他sku销售额$/, /^7 day other sku sales$/],
};

const RESTOCK_FIELDS = {
  asin: [/^asin$/], sku: [/^sku$/],
  yesterdaySales: [/^昨日销量$/], sales3d: [/^3天销量$/], sales7d: [/^7天销量$/],
  sales14d: [/^14天销量$/], sales30d: [/^30天销量$/], sales60d: [/^60天销量$/], sales90d: [/^90天销量$/],
  dynamicDailySales: [/^日均销量动态$/, /^动态日均销量$/], procurementInTransit: [/^采购在途$/],
};

const FBA_FIELDS = {
  sku: [/^sku$/], asin: [/^asin$/], fnsku: [/^fnsku$/], productName: [/^product.name$/, /^product_name$/, /^品名$/],
  afnWarehouse: [/^afn.warehouse.quantity$/], afnFulfillable: [/^afn.fulfillable.quantity$/],
  afnUnsellable: [/^afn.unsellable.quantity$/], afnReserved: [/^afn.reserved.quantity$/], afnTotal: [/^afn.total.quantity$/],
  afnInboundShipped: [/^afn.inbound.shipped.quantity$/], afnInboundReceiving: [/^afn.inbound.receiving.quantity$/],
  afnFulfillableLocal: [/^afn.fulfillable.quantity.local$/, /^afn.fc.transfer.quantity$/],
  afnFulfillableRemote: [/^afn.fulfillable.quantity.remote$/, /^afn.onhand.buyable.quantity$/],
};

const SHIPMENT_FIELDS = {
  asin: [/^asin$/], msku: [/^msku$/], sku: [/^sku$/],
  name: [/^货件名称$/, /^shipment name$/], id: [/^货件编号$/, /^shipment id$/],
  status: [/^货件状态$/, /^shipment status$/],
  create: [/^货件创建时间$/, /^货件创建日期$/, /^创建时间$/, /^创建日期$/, /^发货日期$/, /^ship date$/, /^created at$/],
  eta: [/^预计到货日期$/, /^预计到货$/, /^预计送达时段$/, /^estimated arrival.*$/, /^eta$/],
  method: [/^货运方式$/, /^运输方式$/, /^shipping method$/, /^shipment method$/],
  transitDays: [/^在途天数$/, /^运输天数$/, /^transit days$/],
  country: [/^国家$/, /^country$/], shipCount: [/^发货量.*$/, /^发货数量$/, /^货件数量$/, /^已发货数量$/, /^quantity shipped$/, /^units shipped$/],
};

const COLUMN_SCHEMAS = {
  suanduck: SUANDUCK_FIELDS,
  fba: FBA_FIELDS,
  restock: RESTOCK_FIELDS,
  ad: AD_FIELDS,
  ad30d: AD_FIELDS,
  shipment: SHIPMENT_FIELDS,
};

const REQUIRED_COLUMN_GROUPS = {
  suanduck: [['msku'], ['asin']],
  fba: [['asin', 'sku']],
  restock: [['sku'], ['dynamicDailySales']],
  ad: [['advertisedSku', 'advertisedAsin']],
  ad30d: [['advertisedSku', 'advertisedAsin']],
  shipment: [['asin', 'msku', 'sku'], ['id']],
};

function normalizeHeader(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s\-_()（）:#]/g, '');
}

function findColumn(headers, patterns, fallback = -1) {
  const raw = headers.map((header) => String(header ?? '').trim().toLowerCase());
  const normalized = headers.map(normalizeHeader);
  for (const pattern of patterns) {
    const idx = normalized.findIndex((header, index) => pattern.test(header) || pattern.test(raw[index]));
    if (idx >= 0) return idx;
  }
  return fallback;
}

function locateHeaderRow(rows, fields, requiredGroups = [], maxRows = 30) {
  let best = null;
  const scanCount = Math.min(Array.isArray(rows) ? rows.length : 0, maxRows);
  for (let rowIndex = 0; rowIndex < scanCount; rowIndex += 1) {
    const headers = (rows[rowIndex] || []).map(stringValue);
    const columns = Object.fromEntries(Object.entries(fields).map(([field, patterns]) => [field, findColumn(headers, patterns)]));
    const recognized = Object.entries(columns).filter(([, index]) => index >= 0).map(([field]) => field);
    const satisfiedGroups = requiredGroups.filter((group) => group.some((field) => columns[field] >= 0)).length;
    const allRequiredGroups = requiredGroups.length === 0 || satisfiedGroups === requiredGroups.length;
    const score = recognized.length * 10 + satisfiedGroups * 100;
    if (!best || score > best.score) best = { rowIndex, headers, columns, recognized, satisfiedGroups, requiredGroups: requiredGroups.length, allRequiredGroups, score };
  }
  return best || { rowIndex: 0, headers: [], columns: {}, recognized: [], satisfiedGroups: 0, requiredGroups: requiredGroups.length, allRequiredGroups: false, score: 0 };
}

function locateBestSheet(sheets, source) {
  const fields = COLUMN_SCHEMAS[source] || {};
  const requiredGroups = REQUIRED_COLUMN_GROUPS[source] || [];
  const preferredNames = source === 'suanduck' ? ['销量', 'Sales', 'Quantity'] : [];
  let best = null;
  for (const [sheetName, rows] of Object.entries(sheets || {})) {
    const located = locateHeaderRow(rows, fields, requiredGroups);
    const preferred = preferredNames.some((name) => normalizeHeader(name) === normalizeHeader(sheetName));
    const score = located.score + (preferred ? 1 : 0);
    if (!best || score > best.score) best = { sheetName, rows, ...located, score };
  }
  return best;
}

export async function previewInventoryFileHeaders(filePath, source, sheetSelector = 0) {
  const sheets = await loadSheets(filePath);
  let located = source ? locateBestSheet(sheets, source) : null;
  if (!located) {
    const sheetName = typeof sheetSelector === 'string' && sheets[sheetSelector] ? sheetSelector : Object.keys(sheets)[Number(sheetSelector) || 0];
    const rows = sheets[sheetName] || [];
    located = { sheetName, rows, ...locateHeaderRow(rows, {}) };
  }
  const schema = COLUMN_SCHEMAS[source] || {};
  const requiredGroups = REQUIRED_COLUMN_GROUPS[source] || [];
  const requiredMissing = requiredGroups
    .filter((group) => !group.some((field) => located.columns[field] >= 0))
    .map((group) => group.join(' / '));
  const autoMapping = Object.fromEntries(Object.entries(located.columns).filter(([, index]) => index >= 0));
  return {
    fileName: path.basename(filePath),
    source: source || '',
    sheetNames: Object.keys(sheets),
    sheetName: located.sheetName,
    headerRowNumber: located.rowIndex + 1,
    rowCount: Math.max(0, located.rows.length - located.rowIndex - 1),
    headers: located.headers.map((name, index) => ({ index, name: String(name ?? '').trim() || `Col_${index + 1}` })),
    sampleRows: located.rows.slice(located.rowIndex + 1, located.rowIndex + 4),
    autoMapping,
    autoDetectedFields: Object.keys(autoMapping),
    requiredMissing,
    identificationComplete: requiredMissing.length === 0 && Object.keys(schema).length > 0,
  };
}

function numberValue(value) {
  if (value == null || value === '') return 0;
  const cleaned = String(value).replace(/[$,%¥€£,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function nullableNumberValue(value) {
  return value == null || value === '' ? null : numberValue(value);
}

function ratioValue(value) {
  if (value == null || value === '') return 0;
  const text = String(value).trim();
  const n = numberValue(text);
  if (!Number.isFinite(n)) return 0;
  if (text.endsWith('%') || n > 1) return n / 100;
  return n;
}

function stringValue(value) {
  return value == null ? '' : String(value).trim();
}

function excelColumnName(columnNumber) {
  let number = columnNumber;
  let name = '';
  while (number > 0) {
    const remainder = (number - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    number = Math.floor((number - 1) / 26);
  }
  return name;
}

function normalizeMatch(value) {
  return stringValue(value).toUpperCase();
}

function getValue(row, headers, field, config = {}) {
  const key = config[field];
  const idx = Number.isInteger(key) ? key : findColumn(headers, SUANDUCK_FIELDS[field] || []);
  return idx >= 0 ? row[idx] : '';
}

async function loadSheets(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.xlsx' || ext === '.xlsm') return await readAllSheets(filePath);
  if (ext === '.csv' || ext === '.txt') {
    const parsed = await readSpreadsheetRows(filePath, 0);
    return { [parsed.sheetName || 'CSV']: parsed.rows };
  }
  throw new Error('仅支持 XLSX、XLSM、CSV 和制表符 TXT 文件：' + path.basename(filePath));
}

function findSheet(sheets, names) {
  const wanted = names.map((name) => normalizeHeader(name));
  const key = Object.keys(sheets).find((name) => wanted.includes(normalizeHeader(name)));
  return key ? sheets[key] : null;
}

function parseSuanduckSheet(rows, columnMapping = {}) {
  if (!Array.isArray(rows) || rows.length < 2) return new Map();
  const located = locateHeaderRow(rows, SUANDUCK_FIELDS, REQUIRED_COLUMN_GROUPS.suanduck);
  const headers = located.headers;
  const columns = { ...located.columns };
  for (const field of Object.keys(SUANDUCK_FIELDS)) if (Number.isInteger(columnMapping[field])) columns[field] = columnMapping[field];
  const monthIdx = findColumn(headers, [/^\d{4}年\d{1,2}月$/, /^\d{4}-\d{2}$/]);
  columns.monthSales = Number.isInteger(columnMapping.monthSales) ? columnMapping.monthSales : monthIdx;
  if (columns.msku < 0) columns.msku = 2;

  const result = new Map();
  for (const row of rows.slice(located.rowIndex + 1)) {
    const msku = stringValue(row[columns.msku]);
    if (!msku) continue;
    const record = {};
    for (const [field, idx] of Object.entries(columns)) {
      record[field] = idx >= 0 ? row[idx] : '';
    }
    for (const field of ['asin', 'parentAsin', 'msku', 'sku', 'productName', 'site', 'shop']) record[field] = stringValue(record[field]);
    for (const field of Object.keys(SUANDUCK_FIELDS)) {
      if (!['asin', 'parentAsin', 'msku', 'sku', 'productName', 'site', 'shop'].includes(field)) record[field] = numberValue(record[field]);
    }
    result.set(msku, record);
  }
  return result;
}

async function parseSalesSource(filePath, columnMapping = {}) {
  const sheets = await loadSheets(filePath);
  const qtyRows = findSheet(sheets, ['销量', 'Sales', 'Quantity']);
  const amountRows = findSheet(sheets, ['销售额', 'Sales Amount', 'Revenue']);
  const orderRows = findSheet(sheets, ['订单量', 'Orders', 'Order Quantity']);
  if (qtyRows) {
    const located = locateHeaderRow(qtyRows, SUANDUCK_FIELDS, REQUIRED_COLUMN_GROUPS.suanduck);
    return {
      type: 'saihu',
      fileName: path.basename(filePath),
      salesQty: parseSuanduckSheet(qtyRows, columnMapping),
      salesAmt: amountRows ? parseSuanduckSheet(amountRows, columnMapping) : new Map(),
      orders: orderRows ? parseSuanduckSheet(orderRows, columnMapping) : new Map(),
      headers: located.headers,
    };
  }

  const sheetName = Object.keys(sheets)[0];
  const rows = sheets[sheetName] || [];
  if (rows.length < 2) throw new Error('报表「' + path.basename(filePath) + '」为空或仅有表头');
  const located = locateHeaderRow(rows, SUANDUCK_FIELDS, [['msku', 'sku'], ['asin']]);
  const headers = located.headers;
  const generic = new Map();
  for (const row of rows.slice(located.rowIndex + 1)) {
    const skuIdx = findColumn(headers, [/^msku$/, /^sku$/, /seller.?sku/, /advertised.?sku/]);
    const asinIdx = findColumn(headers, [/^asin$/, /advertised.?asin/]);
    const sku = stringValue(row[skuIdx]);
    const asin = stringValue(row[asinIdx]);
    const key = sku || asin;
    if (!key) continue;
    const get = (field) => getValue(row, headers, field, columnMapping);
    generic.set(key, {
      asin, msku: sku, sku,
      parentAsin: '', productName: stringValue(row[findColumn(headers, [/品名/, /product.?name/, /title/])]),
      site: '', shop: '', fbaAvailable: numberValue(get('fbaAvailable')),
      fbaUnsellable: numberValue(get('fbaUnsellable')), fbaReserved: numberValue(get('fbaReserved')),
      reservedTransit: numberValue(get('reservedTransit')), reservedProcessing: numberValue(get('reservedProcessing')),
      reservedOrder: numberValue(get('reservedOrder')), investigating: numberValue(get('investigating')),
      fbaTotal: numberValue(get('fbaTotal')), fbaInTransit: numberValue(get('fbaInTransit')),
      inboundShipped: numberValue(get('inboundShipped')), inboundReceiving: numberValue(get('inboundReceiving')),
      inboundProcessing: numberValue(get('inboundProcessing')), avgDailySales: numberValue(get('avgDailySales')),
      subtotal: numberValue(get('subtotal')), monthSales: numberValue(get('monthSales')),
    });
  }
  return { type: 'generic', fileName: path.basename(filePath), salesQty: generic, salesAmt: new Map(), orders: new Map(), headers };
}

async function parseRestockSuggestion(filePath, columnMapping = {}) {
  if (!filePath) return null;
  const sheets = await loadSheets(filePath);
  const located = locateBestSheet(sheets, 'restock');
  if (!located || !located.allRequiredGroups) throw new Error('补货建议表未能自动识别 SKU 和「日均销量（动态）」表头，请打开列匹配检查表格。');
  const { sheetName, rows } = located;
  if (rows.length <= located.rowIndex + 1) throw new Error('补货建议表没有商品数据。');
  const headers = located.headers;
  const columns = { ...located.columns };
  for (const field of Object.keys(RESTOCK_FIELDS)) if (Number.isInteger(columnMapping[field])) columns[field] = columnMapping[field];
  if (columns.sku < 0) throw new Error('补货建议表中未找到 SKU 列。');
  if (columns.dynamicDailySales < 0) throw new Error('补货建议表中未找到「日均销量（动态）」列。');

  const bySku = new Map();
  let sourceRows = 0;
  for (const row of rows.slice(located.rowIndex + 1)) {
    const sku = stringValue(row[columns.sku]);
    if (!sku) continue;
    sourceRows++;
    const record = { sku, asin: columns.asin >= 0 ? stringValue(row[columns.asin]) : '' };
    for (const field of Object.keys(RESTOCK_FIELDS)) {
      if (field === 'sku' || field === 'asin') continue;
      const idx = columns[field];
      record[field] = idx >= 0 ? nullableNumberValue(row[idx]) : null;
    }
    const key = normalizeMatch(sku);
    const candidates = bySku.get(key) || [];
    candidates.push(record);
    bySku.set(key, candidates);
  }
  const duplicateSkuCount = [...bySku.values()].filter((rowsForSku) => rowsForSku.length > 1).length;
  return {
    fileName: path.basename(filePath),
    sheetName,
    bySku,
    sourceRows,
    uniqueSkuCount: bySku.size,
    duplicateSkuCount,
  };
}

function matchRestockSuggestion(source, skuValue, asinValue) {
  if (!source) return { status: 'not-imported', record: null };
  const candidates = source.bySku.get(normalizeMatch(skuValue)) || [];
  if (!candidates.length) return { status: 'unmatched', record: null };
  if (candidates.length === 1) return { status: 'matched', record: candidates[0] };
  const asin = normalizeMatch(asinValue);
  const exact = asin ? candidates.filter((candidate) => normalizeMatch(candidate.asin) === asin) : [];
  if (exact.length === 1) return { status: 'matched', record: exact[0] };
  return { status: 'ambiguous', record: null };
}

function parseAdRows(rows, columnMapping = {}) {
  if (!Array.isArray(rows) || rows.length < 2) throw new Error('广告商品报告为空或仅有表头');
  const located = locateHeaderRow(rows, AD_FIELDS, REQUIRED_COLUMN_GROUPS.ad);
  const headers = located.headers;
  const columns = { ...located.columns };
  for (const field of Object.keys(AD_FIELDS)) if (Number.isInteger(columnMapping[field])) columns[field] = columnMapping[field];
  // 亚马逊推广商品报告旧版无表头或列名变化时，C-J 与 K-Y 固定列布局兜底。
  if (columns.portfolioName < 0) columns.portfolioName = 2;
  if (columns.currency < 0) columns.currency = 3;
  if (columns.campaignName < 0) columns.campaignName = 4;
  if (columns.adGroupName < 0) columns.adGroupName = 5;
  if (columns.retailer < 0) columns.retailer = 6;
  if (columns.country < 0) columns.country = 7;
  if (columns.advertisedSku < 0) columns.advertisedSku = 8;
  if (columns.advertisedAsin < 0) columns.advertisedAsin = 9;
  const fallbackMetrics = { impressions: 10, clicks: 11, ctr: 12, cpc: 13, spend: 14, sales7d: 15, acos: 16, roas: 17, orders7d: 18, units7d: 19, conversionRate: 20, adSkuUnits7d: 21, otherSkuUnits7d: 22, adSkuSales7d: 23, otherSkuSales7d: 24 };
  for (const [field, idx] of Object.entries(fallbackMetrics)) if (columns[field] < 0) columns[field] = idx;

  return rows.slice(located.rowIndex + 1).filter((row) => row && (row[columns.advertisedSku] != null || row[columns.advertisedAsin] != null)).map((row) => {
    const out = {};
    for (const [field, idx] of Object.entries(columns)) {
      const raw = idx >= 0 ? row[idx] : '';
      if (['portfolioName', 'currency', 'campaignName', 'adGroupName', 'retailer', 'country', 'advertisedSku', 'advertisedAsin'].includes(field)) out[field] = stringValue(raw);
      else if (['ctr', 'acos', 'conversionRate'].includes(field)) out[field] = ratioValue(raw);
      else out[field] = numberValue(raw);
    }
    return out;
  });
}

async function parseAdFile(filePath, columnMapping = {}) {
  const sheets = await loadSheets(filePath);
  const located = locateBestSheet(sheets, 'ad');
  if (!located || !located.allRequiredGroups) throw new Error('广告报告未能自动识别广告 SKU/ASIN 表头，请打开列匹配检查报告。');
  return parseAdRows(located.rows || [], columnMapping);
}

function mergeAdPeriods(yesterdayRows, thirtyDayRows) {
  if (!yesterdayRows?.length) return { rows: thirtyDayRows || [], matchedRows: 0, unmatchedRows: 0, unusedRows: 0 };
  if (!thirtyDayRows?.length) return { rows: yesterdayRows, matchedRows: 0, unmatchedRows: 0, unusedRows: 0 };
  const matchFields = ['portfolioName', 'currency', 'campaignName', 'adGroupName', 'retailer', 'country', 'advertisedSku', 'advertisedAsin'];
  const metricFields = ['impressions', 'clicks', 'ctr', 'cpc', 'spend', 'sales7d', 'acos', 'roas', 'orders7d', 'units7d', 'conversionRate', 'adSkuUnits7d', 'otherSkuUnits7d', 'adSkuSales7d', 'otherSkuSales7d'];
  const keyOf = (row) => JSON.stringify(matchFields.map((field) => stringValue(row[field]).toLowerCase()));
  const index = new Map();
  for (const row of thirtyDayRows) {
    const key = keyOf(row);
    if (index.has(key)) throw new Error('30天广告报告存在重复的 C-J 匹配组合，请检查报告后重新导入。');
    index.set(key, row);
  }
  const seen = new Set();
  let unmatchedRows = 0;
  const rows = yesterdayRows.map((yesterday) => {
    const key = keyOf(yesterday);
    if (seen.has(key)) throw new Error('昨日广告报告存在重复的 C-J 匹配组合，请检查报告后重新导入。');
    seen.add(key);
    const thirty = index.get(key);
    if (!thirty) unmatchedRows++;
    const merged = { ...yesterday };
    for (const field of metricFields) merged[field] = thirty ? thirty[field] : 0;
    return merged;
  });
  return { rows, matchedRows: rows.length - unmatchedRows, unmatchedRows, unusedRows: Math.max(0, thirtyDayRows.length - (rows.length - unmatchedRows)) };
}

async function parseFbaFile(filePath, keyName = 'asin', columnMapping = {}) {
  if (!filePath) return new Map();
  const sheets = await loadSheets(filePath);
  const located = locateBestSheet(sheets, 'fba');
  if (!located || !located.allRequiredGroups) throw new Error('FBA 库存报告未能自动识别 ASIN/SKU 表头，请打开列匹配检查报告。');
  const { rows } = located;
  if (rows.length <= located.rowIndex + 1) return new Map();
  const cols = { ...located.columns };
  for (const field of Object.keys(FBA_FIELDS)) if (Number.isInteger(columnMapping[field])) cols[field] = columnMapping[field];
  const map = new Map();
  for (const row of rows.slice(located.rowIndex + 1)) {
    const record = {};
    for (const [field, idx] of Object.entries(cols)) record[field] = idx >= 0 ? row[idx] : '';
    record.sku = stringValue(record.sku);
    record.asin = stringValue(record.asin);
    record.fnsku = stringValue(record.fnsku);
    record.productName = stringValue(record.productName);
    if (!record.sku && !record.asin) continue;
    for (const field of Object.keys(cols)) if (!['sku', 'asin', 'fnsku', 'productName'].includes(field)) record[field] = numberValue(record[field]);
    const key = normalizeMatch(record[keyName] || record.asin || record.sku);
    if (key) map.set(key, record);
  }
  return map;
}

function parseShippingMethod(name, country = '') {
  const text = (stringValue(name) + ' ' + stringValue(country)).toLowerCase();
  if (text.includes('快船') || text.includes('express')) return 'usExpress';
  if (text.includes('空运') || text.includes('air') || text.includes('航空')) return /欧洲|eu|uk|gb|de|fr/.test(text) ? 'euAir' : 'usAir';
  if (text.includes('卡航') || text.includes('truck') || text.includes('陆运') || text.includes('卡车')) return 'euTruck';
  return 'usSea';
}

function parseDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === 'number' && value >= 25569 && value < 100000) {
    return new Date(Date.UTC(1899, 11, 30) + value * 86400000).toISOString().slice(0, 10);
  }
  const text = stringValue(value);
  if (!text) return '';
  const match = text.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (match) return match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0');
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

async function parseShipmentFile(filePath, keyName = 'asin', columnMapping = {}) {
  if (!filePath) return new Map();
  const sheets = await loadSheets(filePath);
  const located = locateBestSheet(sheets, 'shipment');
  if (!located || !located.allRequiredGroups) throw new Error('FBA 货件报告未能自动识别货件编号和 ASIN/MSKU/SKU 表头，请打开列匹配检查报告。');
  const { rows } = located;
  if (rows.length <= located.rowIndex + 1) return new Map();
  const cols = { ...located.columns };
  for (const field of Object.keys(SHIPMENT_FIELDS)) if (Number.isInteger(columnMapping[field])) cols[field] = columnMapping[field];
  const groups = new Map();
  for (const row of rows.slice(located.rowIndex + 1)) {
    const asin = stringValue(row[cols.asin]);
    const msku = stringValue(row[cols.msku]);
    const sku = stringValue(row[cols.sku]);
    const key = normalizeMatch(keyName === 'msku' ? msku : keyName === 'sku' ? sku : asin || msku || sku);
    const status = stringValue(row[cols.status]);
    if (!key || /cancel|取消|作废/i.test(status)) continue;
    const shipmentName = stringValue(row[cols.name]);
    const method = parseShippingMethod(row[cols.method] || shipmentName, row[cols.country]);
    const transitDays = numberValue(row[cols.transitDays]) || TRANSIT_DAYS[method] || 0;
    const shipDate = parseDate(row[cols.create]);
    const eta = parseDate(row[cols.eta]) || (shipDate ? new Date(new Date(shipDate + 'T00:00:00').getTime() + transitDays * 86400000).toISOString().slice(0, 10) : '');
    const shipment = { shipmentId: stringValue(row[cols.id]), shipmentName, status, asin, msku, sku, shipCount: numberValue(row[cols.shipCount]), method, transitDays, shipDate, eta };
    const list = groups.get(key) || [];
    list.push(shipment);
    groups.set(key, list);
  }
  for (const list of groups.values()) list.sort((a, b) => (a.eta || '9999').localeCompare(b.eta || '9999'));
  return groups;
}

function chooseSalesRows(source, dataDays, keyName) {
  const rows = [];
  for (const [msku, qty] of source.salesQty.entries()) {
    const amount = source.salesAmt.get(msku) || {};
    const order = source.orders.get(msku) || {};
    const totalSales = numberValue(order.subtotal || order.monthSales || qty.subtotal || qty.monthSales);
    const totalRevenue = numberValue(amount.subtotal || amount.monthSales || 0);
    const avgDailySales = totalSales > 0 ? totalSales / dataDays : numberValue(qty.avgDailySales);
    rows.push({
      ...qty,
      msku: qty.msku || msku,
      totalSales,
      totalRevenue,
      avgDailySales,
      fbaAvailable: numberValue(order.fbaAvailable || qty.fbaAvailable),
      fbaTotal: numberValue(order.fbaTotal || qty.fbaTotal),
      fbaInTransit: numberValue(order.fbaInTransit || qty.fbaInTransit),
      matchValue: normalizeMatch(qty[keyName] || qty.asin || qty.msku || qty.sku),
    });
  }
  return rows;
}

function campaignTotals(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = [row.portfolioName, row.campaignName, row.adGroupName].join('|');
    const item = map.get(key) || { portfolioName: row.portfolioName, campaignName: row.campaignName, adGroupName: row.adGroupName, spend: 0, sales7d: 0, orders7d: 0, units7d: 0, impressions: 0, clicks: 0 };
    item.spend += row.spend || 0;
    item.sales7d += row.sales7d || 0;
    item.orders7d += row.orders7d || 0;
    item.units7d += row.units7d || 0;
    item.impressions += row.impressions || 0;
    item.clicks += row.clicks || 0;
    map.set(key, item);
  }
  return [...map.values()].map((item) => ({
    ...item,
    ctr: item.impressions > 0 ? item.clicks / item.impressions : 0,
    cpc: item.clicks > 0 ? item.spend / item.clicks : 0,
    acos: item.sales7d > 0 ? item.spend / item.sales7d : 0,
    roas: item.spend > 0 ? item.sales7d / item.spend : 0,
    conversionRate: item.clicks > 0 ? item.orders7d / item.clicks : 0,
  }));
}

function buildRecord(sales, fba, adRows, shipmentRows, dataDays, restockMatch) {
  const adSpend = adRows.reduce((sum, row) => sum + numberValue(row.spend), 0);
  const adRevenue = adRows.reduce((sum, row) => sum + numberValue(row.sales7d), 0);
  const adSales = adRows.reduce((sum, row) => sum + numberValue(row.units7d), 0);
  const adOrders = adRows.reduce((sum, row) => sum + numberValue(row.orders7d), 0);
  const adImpressions = adRows.reduce((sum, row) => sum + numberValue(row.impressions), 0);
  const adClicks = adRows.reduce((sum, row) => sum + numberValue(row.clicks), 0);
  const totalSales = numberValue(sales?.totalSales);
  const totalRevenue = numberValue(sales?.totalRevenue);
  const fbaAvailable = sales ? numberValue(sales.fbaAvailable) : numberValue(fba?.afnFulfillable);
  const fbaTotal = sales ? numberValue(sales.fbaTotal) : numberValue(fba?.afnTotal);
  const erpAvgDailySales = totalSales > 0 ? totalSales / dataDays : numberValue(sales?.avgDailySales);
  const avgDailySales = restockMatch?.record?.dynamicDailySales == null
    ? erpAvgDailySales
    : numberValue(restockMatch.record.dynamicDailySales);
  const fbaDays = avgDailySales > 0 ? Math.round(fbaAvailable / avgDailySales) : 0;
  const fbaVerified = Boolean(sales && fba && numberValue(fba.afnTotal) === fbaTotal && numberValue(fba.afnFulfillable) === fbaAvailable);
  const shipments = Array.isArray(shipmentRows) ? shipmentRows : [];
  const firstShipment = shipments[0] || null;
  const activeShipmentQty = shipments.reduce((sum, shipment) => {
    const delivered = /received|delivered|closed|completed|已完成|已接收|已送达|签收/i.test(String(shipment.status || ''));
    return sum + (delivered ? 0 : numberValue(shipment.shipCount));
  }, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const daysUntilArrival = firstShipment?.eta ? Math.ceil((new Date(firstShipment.eta + 'T00:00:00').getTime() - today.getTime()) / 86400000) : null;
  const stockoutBeforeArrivalDays = daysUntilArrival == null ? fbaDays : daysUntilArrival - fbaDays;
  const naturalSales = Math.max(0, totalSales - adSales);
  const naturalRevenue = Math.max(0, totalRevenue - adRevenue);
  const alertLevel = avgDailySales <= 0 ? 'noSales' : fbaDays <= ALERT_DANGER_DAYS ? 'danger' : fbaDays <= ALERT_WARNING_DAYS ? 'warning' : 'safe';
  const key = sales?.matchValue || normalizeMatch(adRows[0]?.advertisedAsin || adRows[0]?.advertisedSku || fba?.asin || fba?.sku);
  return {
    key: key || String(Math.random()),
    asin: sales?.asin || fba?.asin || adRows.find((r) => r.advertisedAsin)?.advertisedAsin || '',
    sku: sales?.sku || fba?.sku || adRows.find((r) => r.advertisedSku)?.advertisedSku || '',
    msku: sales?.msku || '',
    parentAsin: sales?.parentAsin || '',
    productName: sales?.productName || fba?.productName || '',
    site: sales?.site || '', shop: sales?.shop || '',
    fbaAvailable, fbaTotal, fbaDays,
    procurementInTransit: restockMatch?.record?.procurementInTransit ?? null,
    yesterdaySales: restockMatch?.record?.yesterdaySales ?? null,
    sales3d: restockMatch?.record?.sales3d ?? null,
    sales7d: restockMatch?.record?.sales7d ?? null,
    sales14d: restockMatch?.record?.sales14d ?? null,
    sales30d: restockMatch?.record?.sales30d ?? null,
    sales60d: restockMatch?.record?.sales60d ?? null,
    sales90d: restockMatch?.record?.sales90d ?? null,
    restockMatchStatus: restockMatch?.status || 'not-imported',
    avgDailySalesSource: restockMatch?.record?.dynamicDailySales == null ? 'ERP周期销量' : '补货建议动态销量',
    fbaUnsellable: numberValue(sales?.fbaUnsellable ?? fba?.afnUnsellable),
    fbaReserved: numberValue(sales?.fbaReserved ?? fba?.afnReserved),
    reservedTransit: numberValue(sales?.reservedTransit), reservedProcessing: numberValue(sales?.reservedProcessing),
    reservedOrder: numberValue(sales?.reservedOrder), investigating: numberValue(sales?.investigating),
    avgDailySales: Math.round(avgDailySales * 100) / 100,
    fbaInTransit: numberValue(sales?.fbaInTransit || fba?.afnInboundShipped || activeShipmentQty),
    inboundShipped: numberValue(sales?.inboundShipped || fba?.afnInboundShipped || activeShipmentQty),
    inboundReceiving: numberValue(sales?.inboundReceiving || fba?.afnInboundReceiving),
    inboundProcessing: numberValue(sales?.inboundProcessing),
    fbaVerified, fbaDiscrepancy: sales && fba ? numberValue(fba.afnTotal) - fbaTotal : 0,
    fbaActualAvailable: fba ? numberValue(fba.afnFulfillable) : -1,
    fbaActualTotal: sales && fba ? numberValue(fba.afnTotal) : -1,
    fbaWarehouse: fba ? numberValue(fba.afnWarehouse) : -1,
    fbaCsvUnsellable: fba ? numberValue(fba.afnUnsellable) : -1,
    fbaCsvReserved: fba ? numberValue(fba.afnReserved) : -1,
    fbaFulfillableLocal: numberValue(fba?.afnFulfillableLocal),
    fbaFulfillableRemote: numberValue(fba?.afnFulfillableRemote),
    totalSales, naturalSales, adSales, adSalesRatio: totalSales > 0 ? adSales / totalSales : 0,
    totalOrders: totalSales, adOrders, naturalOrders: Math.max(0, totalSales - adOrders), adOrderRatio: totalSales > 0 ? adOrders / totalSales : 0,
    totalRevenue, naturalRevenue, adRevenue, adRevenueRatio: totalRevenue > 0 ? adRevenue / totalRevenue : 0,
    adSpend, adImpressions, adClicks,
    adCTR: adImpressions > 0 ? adClicks / adImpressions : 0,
    adCPC: adClicks > 0 ? adSpend / adClicks : 0,
    adACOS: adRevenue > 0 ? adSpend / adRevenue : 0,
    adROAS: adSpend > 0 ? adRevenue / adSpend : 0,
    adCVR: adClicks > 0 ? adOrders / adClicks : 0,
    portfolioDetails: campaignTotals(adRows),
    campaignName: adRows[0]?.campaignName || '-',
    adGroupName: adRows[0]?.adGroupName || '',
    campaignNames: [...new Set(adRows.map((row) => row.campaignName).filter(Boolean))],
    portfolioNames: [...new Set(adRows.map((row) => row.portfolioName).filter(Boolean))],
    alertLevel, daysOfInventory: fbaDays, stockoutDays: fbaDays,
    shippingMethod: firstShipment?.method || '未存在发货计划',
    transitDays: firstShipment?.transitDays || 0,
    shipDate: firstShipment?.shipDate || null,
    estimatedArrivalDate: firstShipment?.eta || '',
    daysUntilArrival,
    daysUntilStockout: fbaDays,
    stockoutBeforeArrivalDays,
    shipmentId: firstShipment?.shipmentId || '',
    shipmentStatus: firstShipment?.status || '',
    shipmentName: firstShipment?.shipmentName || '',
    shipments,
    inventoryTurnoverRate: fbaTotal > 0 ? Math.round((avgDailySales * 31 * 6 / fbaTotal) * 100) / 100 : 0,
    dataDays,
  };
}

function summarize(items, sources, adMerge) {
  const summary = items.reduce((acc, row) => {
    acc.totalSales += row.totalSales;
    acc.totalAdSales += row.adSales;
    acc.totalNaturalSales += row.naturalSales;
    acc.totalAdSpend += row.adSpend;
    acc.totalRevenue += row.totalRevenue;
    acc.totalAdRevenue += row.adRevenue;
    acc.totalFbaAvailable += row.fbaAvailable;
    acc.totalFbaInTransit += row.fbaInTransit;
    acc.dangerCount += row.alertLevel === 'danger' ? 1 : 0;
    acc.warningCount += row.alertLevel === 'warning' ? 1 : 0;
    acc.noSalesCount += row.alertLevel === 'noSales' ? 1 : 0;
    acc.fbaDiscrepancyCount += row.fbaActualTotal >= 0 && !row.fbaVerified ? 1 : 0;
    return acc;
  }, { total: items.length, totalSales: 0, totalAdSales: 0, totalNaturalSales: 0, totalAdSpend: 0, totalRevenue: 0, totalAdRevenue: 0, totalFbaAvailable: 0, totalFbaInTransit: 0, dangerCount: 0, warningCount: 0, noSalesCount: 0, fbaDiscrepancyCount: 0 });
  summary.adSalesPercent = summary.totalSales > 0 ? summary.totalAdSales / summary.totalSales : 0;
  summary.naturalSalesPercent = summary.totalSales > 0 ? summary.totalNaturalSales / summary.totalSales : 0;
  summary.adAcos = summary.totalAdRevenue > 0 ? summary.totalAdSpend / summary.totalAdRevenue : 0;
  summary.adRoas = summary.totalAdSpend > 0 ? summary.totalAdRevenue / summary.totalAdSpend : 0;
  return { ...summary, sources, adMerge };
}

export function loadInventorySalesResult() {
  try { return JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8')); } catch { return null; }
}

export function clearInventorySalesResult() {
  try { if (fs.existsSync(SNAPSHOT_PATH)) fs.unlinkSync(SNAPSHOT_PATH); } catch { /* best effort */ }
}

function writeInventoryWorkbook(result) {
  const outDir = ensureExportDir();
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const exportPath = path.join(outDir, '库存销售分析_' + ts + '.xlsx');
  const wb = new ExcelJS.Workbook();
  const summarySheet = wb.addWorksheet('分析汇总');
  summarySheet.addRows([
    ['指标', '值'],
    ['商品数', result.summary.total], ['总销量', result.summary.totalSales], ['广告销量', result.summary.totalAdSales],
    ['自然销量', result.summary.totalNaturalSales], ['广告花费', result.summary.totalAdSpend], ['总销售额', result.summary.totalRevenue],
    ['断货预警', result.summary.dangerCount], ['补货预警', result.summary.warningCount], ['无销量', result.summary.noSalesCount],
    ['FBA库存差异', result.summary.fbaDiscrepancyCount], ['销售周期(天)', result.dataDays],
  ]);
  summarySheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  summarySheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  summarySheet.columns = [{ width: 24 }, { width: 20 }];

  const sheet = wb.addWorksheet('库存销售明细');
  const periodSalesHeaders = ['昨日销量', '3天销量', '7天销量', '14天销量', '30天销量', '60天销量', '90天销量'];
  const headers = ['ASIN', 'MSKU', 'SKU', '品名', '广告活动', '广告组', 'FBA可售', 'FBA总库存', 'FBA在途', '采购在途', '日均销量', ...periodSalesHeaders, '总销量', '广告销量', '自然销量', '总销售额', '广告销售额', '广告花费', '广告ACOS%', 'ROAS', '展示量', '点击量', 'CTR%', '可售天数', '货件名称', '预计到货', '到货前断货天数', 'FBA核对', '库存差异', '预警状态'];
  sheet.addRow(headers);
  for (const row of result.rows) {
    sheet.addRow([row.asin, row.msku, row.sku, row.productName, row.campaignNames.join(' | '), row.adGroupName,
      row.fbaAvailable, row.fbaTotal, row.fbaInTransit, row.procurementInTransit, row.avgDailySales,
      row.yesterdaySales, row.sales3d, row.sales7d, row.sales14d, row.sales30d, row.sales60d, row.sales90d,
      row.totalSales, row.adSales, row.naturalSales,
      row.totalRevenue, row.adRevenue, row.adSpend, row.adACOS * 100, row.adROAS, row.adImpressions, row.adClicks,
      row.adCTR * 100, row.fbaDays, row.shipmentId ? row.shipmentId + ' ' + row.shippingMethod : '', row.estimatedArrivalDate,
      row.stockoutBeforeArrivalDays, row.fbaActualTotal < 0 ? '未提供 FBA 快照' : row.fbaVerified ? '一致' : '有差异', row.fbaDiscrepancy, row.alertLevel]);
  }
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: 'A1', to: `${excelColumnName(headers.length)}1` };
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  sheet.columns = headers.map((header, idx) => ({ header, width: [0, 1, 2, 3, 4, 5].includes(idx) ? 22 : 15 }));
  for (let i = 2; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    const riskCell = row.getCell(headers.indexOf('预警状态') + 1);
    const risk = riskCell.value;
    if (risk === 'danger') riskCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFCCC7' } };
    else if (risk === 'warning') riskCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE7BA' } };
  }
  const adSheet = wb.addWorksheet('广告活动明细');
  adSheet.addRow(['ASIN', 'MSKU', 'Portfolio', 'Campaign', 'Ad Group', 'Spend', 'Sales', 'Orders', 'Units', 'Impressions', 'Clicks', 'ACOS%', 'ROAS', 'CTR%']);
  for (const row of result.rows) for (const ad of row.portfolioDetails) {
    adSheet.addRow([row.asin, row.msku, ad.portfolioName, ad.campaignName, ad.adGroupName, ad.spend, ad.sales7d, ad.orders7d, ad.units7d, ad.impressions, ad.clicks, ad.acos * 100, ad.roas, ad.ctr * 100]);
  }
  adSheet.views = [{ state: 'frozen', ySplit: 1 }];
  adSheet.autoFilter = { from: 'A1', to: 'N1' };
  adSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  adSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  adSheet.columns = Array.from({ length: 14 }, (_, idx) => ({ width: idx < 5 ? 22 : 15 }));

  const addDataSheet = (name, headers, rows) => {
    const ws = wb.addWorksheet(name);
    ws.addRow(headers);
    for (const row of rows) ws.addRow(row);
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + headers.length)}1` };
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    ws.columns = headers.map((header, index) => ({ header, width: index < 4 ? 22 : 15 }));
    return ws;
  };
  const productModel = (row) => String(row.msku || '').split('-')[0].trim() || row.sku || row.asin || '未知';
  const modelGroups = new Map();
  for (const row of result.rows) {
    const model = productModel(row);
    const group = modelGroups.get(model) || { model, products: new Set(), sales: 0, revenue: 0, adSales: 0, adRevenue: 0, spend: 0, fbaAvailable: 0, fbaTotal: 0 };
    group.adSales += Number(row.adSales || 0); group.adRevenue += Number(row.adRevenue || 0); group.spend += Number(row.adSpend || 0);
    const identity = row.asin || row.msku || row.sku || row.key;
    if (!group.products.has(identity)) {
      group.products.add(identity); group.sales += Number(row.totalSales || 0); group.revenue += Number(row.totalRevenue || 0);
      group.fbaAvailable += Number(row.fbaAvailable || 0); group.fbaTotal += Number(row.fbaTotal || 0);
    }
    modelGroups.set(model, group);
  }
  addDataSheet('机型总览', ['机型', '商品数', '总销量', '总销售额', '广告销量', '广告销售额', '广告花费', 'ACOS', 'ROAS', 'FBA可售', 'FBA总库存'], [...modelGroups.values()].map((row) => [row.model, row.products.size, row.sales, row.revenue, row.adSales, row.adRevenue, row.spend, row.adRevenue ? row.spend / row.adRevenue : 0, row.spend ? row.adRevenue / row.spend : 0, row.fbaAvailable, row.fbaTotal]));
  addDataSheet('库存预警', ['ASIN', 'MSKU', 'SKU', '品名', 'FBA可售', '日均销量', '采购在途', ...periodSalesHeaders, '可售天数', 'FBA在途', '货运方式', '在途天数', '货件状态', '货件编号', '发货/创建日期', '预计到货', '到货前断货天数', '风险'], result.rows.map((row) => [row.asin, row.msku, row.sku, row.productName, row.fbaAvailable, row.avgDailySales, row.procurementInTransit, row.yesterdaySales, row.sales3d, row.sales7d, row.sales14d, row.sales30d, row.sales60d, row.sales90d, row.fbaDays, row.fbaInTransit, row.shippingMethod, row.transitDays, row.shipmentStatus, row.shipmentId, row.shipDate, row.estimatedArrivalDate, row.stockoutBeforeArrivalDays, row.alertLevel]));
  const logisticsSheetRows = result.rows.flatMap((row) => {
    const shipments = Array.isArray(row.shipments) && row.shipments.length ? row.shipments : [{
      shipmentId: row.shipmentId, shipmentName: row.shipmentName, status: row.shipmentStatus,
      method: row.shippingMethod, shipCount: row.fbaInTransit, shipDate: row.shipDate,
      transitDays: row.transitDays, eta: row.estimatedArrivalDate,
    }];
    return shipments.map((shipment) => {
      const eta = shipment.eta || row.estimatedArrivalDate || '';
      const daysUntilArrival = eta ? Math.ceil((new Date(eta + 'T00:00:00').getTime() - Date.now()) / 86400000) : null;
      const stockoutBeforeArrivalDays = daysUntilArrival == null ? '' : daysUntilArrival - Number(row.fbaDays || 0);
      return [row.asin, row.msku, row.sku, shipment.shipmentId || row.shipmentId, shipment.shipmentName || row.shipmentName,
        shipment.status || row.shipmentStatus, shipment.method || row.shippingMethod, numberValue(shipment.shipCount) || row.fbaInTransit,
        shipment.shipDate || row.shipDate, numberValue(shipment.transitDays) || row.transitDays, eta, row.fbaAvailable,
        row.fbaDays, stockoutBeforeArrivalDays, row.alertLevel];
    });
  });
  addDataSheet('物流跟踪', ['ASIN', 'MSKU', 'SKU', '货件编号', '货件名称', '货件状态', '货运方式', '发货/在途数量', '发货/创建日期', '预计运输天数', '预计到货日期', 'FBA可售', '预计可售天数', '到货前断货天数', '库存风险'], logisticsSheetRows);
  const restockRows = result.rows.map((row) => {
    const avg = Number(row.avgDailySales || 0); const days = Number(row.fbaDays || 0); const transitDays = Number(row.transitDays || 7); const transit = Number(row.fbaInTransit || 0);
    const safety = Math.ceil(avg * transitDays * 1.5);
    const action = days <= 15 && avg > 0 ? '紧急补货' : days <= 30 && avg > 0 ? '建议补货' : days <= 60 && avg > 0 ? '可补货' : '无需补货';
    const suggested = action === '紧急补货' ? Math.ceil(avg * 30 - transit) : action === '建议补货' ? Math.ceil(avg * transitDays * 1.5 - transit) : action === '可补货' ? Math.ceil(avg * transitDays - transit) : 0;
    return { row, safety, action, suggested: Math.max(0, suggested) };
  }).filter(({ action, suggested }) => suggested > 0 || action !== '无需补货');
  addDataSheet('补货建议', ['ASIN', 'MSKU', 'SKU', '品名', '可售天数', '日均销量', '采购在途', 'FBA在途', ...periodSalesHeaders, '在途天数', '安全库存', '建议补货量', '补货建议', '货运方式', '预计到货'], restockRows.map(({ row, safety, action, suggested }) => [row.asin, row.msku, row.sku, row.productName, row.fbaDays, row.avgDailySales, row.procurementInTransit, row.fbaInTransit, row.yesterdaySales, row.sales3d, row.sales7d, row.sales14d, row.sales30d, row.sales60d, row.sales90d, row.transitDays, safety, suggested, action, row.shippingMethod, row.estimatedArrivalDate]));
  addDataSheet('库存周转分析', ['ASIN', 'MSKU', 'SKU', '品名', 'FBA总库存', '日均销量', '可售天数', '半年周转率', '风险'], result.rows.map((row) => [row.asin, row.msku, row.sku, row.productName, row.fbaTotal, row.avgDailySales, row.fbaDays, row.inventoryTurnoverRate, row.alertLevel]));
  addDataSheet('SKU效率矩阵', ['ASIN', 'MSKU', 'SKU', '品名', '效率评分', '等级', '总销量', '估算利润', '广告花费', '可售天数', '风险'], result.rows.map((row) => {
    const profit = Number(row.totalRevenue || 0) - Number(row.adSpend || 0) - Number(row.adSales || 0) * 5;
    const turnover = Number(row.fbaDays || 0) > 0 ? 365 / Number(row.fbaDays) : 0;
    const score = (Number(row.totalSales || 0) * 0.3 + Math.max(0, profit) * 0.5 + Math.min(turnover, 10) * 0.2) / 100;
    return [row.asin, row.msku, row.sku, row.productName, Number(score.toFixed(2)), score >= 8 ? 'S' : score >= 5 ? 'A' : score >= 3 ? 'B' : 'C', row.totalSales, Number(profit.toFixed(2)), row.adSpend, row.fbaDays, row.alertLevel];
  }));
  addDataSheet('广告效率分析', ['ASIN', 'MSKU', 'SKU', '品名', '效率评分', '评级', '广告花费', '广告销售额', 'ACOS', 'ROAS', 'CTR', 'CPC'], result.rows.filter((row) => Number(row.adSpend || 0) > 0).map((row) => {
    const acos = Number(row.adRevenue || 0) > 0 ? Number(row.adSpend || 0) / Number(row.adRevenue) : 0;
    const roas = Number(row.adSpend || 0) > 0 ? Number(row.adRevenue || 0) / Number(row.adSpend) : 0;
    const score = acos > 0 ? 50 / acos * 0.4 + Number(row.adCTR || 0) * 100 * 0.003 + Math.min(roas, 10) * 0.6 : 0;
    return [row.asin, row.msku, row.sku, row.productName, Number(score.toFixed(2)), score >= 8 ? '优秀' : score >= 5 ? '良好' : score >= 3 ? '一般' : '差', row.adSpend, row.adRevenue, acos, roas, row.adCTR, row.adCPC];
  }));
  addDataSheet('产品分析列表', ['ASIN', 'MSKU', 'SKU', '品名', '销量', '销售额', 'FBA可售', 'FBA总库存', '广告销量', '广告销售额', '广告花费', '可售天数', '预警'], result.rows.map((row) => [row.asin, row.msku, row.sku, row.productName, row.totalSales, row.totalRevenue, row.fbaAvailable, row.fbaTotal, row.adSales, row.adRevenue, row.adSpend, row.fbaDays, row.alertLevel]));

  const theme = {
    navy: 'FF17365D',
    blue: 'FF2F65CB',
    paleBlue: 'FFEAF1FB',
    stripe: 'FFF4F7FB',
    border: 'FFE2E8F0',
    text: 'FF243247',
    muted: 'FF64748B',
    white: 'FFFFFFFF',
    redFill: 'FFFFE8E6',
    redText: 'FFB42318',
    amberFill: 'FFFFF3D6',
    amberText: 'FF9A6700',
    greenFill: 'FFE7F5EC',
    greenText: 'FF18794E',
    grayFill: 'FFF1F3F5',
    grayText: 'FF667085',
  };
  const exportTime = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  const workbookSubtitle = `导出时间：${exportTime}  ·  销售周期：${result.dataDays || 0} 天  ·  商品：${Number(result.totalSkus || 0).toLocaleString('zh-CN')}`;
  const statusStyles = [
    { pattern: /danger|断货风险|紧急补货|有差异/i, fill: theme.redFill, color: theme.redText },
    { pattern: /warning|补货预警|建议补货|可补货/i, fill: theme.amberFill, color: theme.amberText },
    { pattern: /nosales|无销量|未提供/i, fill: theme.grayFill, color: theme.grayText },
    { pattern: /^(?:safe|库存安全|一致|无需补货|优秀|良好)$/i, fill: theme.greenFill, color: theme.greenText },
  ];
  const riskLabels = { danger: '断货风险', warning: '补货预警', noSales: '无销量数据', safe: '库存安全' };
  const getColumnWidth = (header, sheetName) => {
    if (sheetName === '分析汇总') return header === '指标' ? 28 : 22;
    if (/^ASIN$/i.test(header)) return 16;
    if (/^(MSKU|SKU)$/i.test(header)) return 25;
    if (/品名|广告活动|广告组|Campaign|Ad Group|货件名称/i.test(header)) return 30;
    if (/货件编号|Portfolio/i.test(header)) return 25;
    if (/日期|预计到货/i.test(header)) return 18;
    if (/状态|风险|核对|评级|等级|建议/i.test(header)) return 16;
    if (/ROAS|ACOS|CTR|CPC|CVR|率|评分/i.test(header)) return 14;
    if (/销量|数量|库存|点击量|展示量|天数|销售额|花费|在途|订单/i.test(header)) return 15;
    return 18;
  };
  const getNumberFormat = (header, value) => {
    if (/销售额|广告花费|花费|利润|Revenue|Spend|^Sales$/i.test(header)) return '$#,##0.00;[Red]-$#,##0.00;"-"';
    if (/^广告ACOS%$|^CTR%$/.test(header)) return '0.00"%"';
    if (/^(ACOS|CTR)$/.test(header)) return header === 'ACOS' ? '0.0%' : '0.00%';
    if (/ROAS/i.test(header)) return '0.00"x"';
    if (/CPC/i.test(header)) return '$0.00';
    if (/日均销量|效率评分|评分|半年周转率/.test(header)) return '#,##0.00;[Red]-#,##0.00;"-"';
    if (/天数|在途天数/.test(header)) return '#,##0.0" 天";[Red]-#,##0.0" 天";"-"';
    if (/销量|数量|库存|点击量|展示量|商品数|采购在途|订单|补货量/.test(header) && typeof value === 'number') return '#,##0.##;[Red]-#,##0.##;"-"';
    return null;
  };

  wb.creator = 'Discover amzn';
  wb.lastModifiedBy = 'Discover amzn';
  wb.subject = '库存、销量、补货与物流分析';
  wb.company = 'Discover amzn';
  for (const ws of wb.worksheets) {
    ws.properties.tabColor = { argb: ws.name === '分析汇总' ? theme.blue : theme.navy };
    const columnCount = Math.max(1, ws.getRow(1).cellCount);
    const title = ws.name === '分析汇总' ? '库存销售分析报告' : `库存销售分析 · ${ws.name}`;
    ws.spliceRows(1, 0, [title], [workbookSubtitle], []);
    ws.mergeCells(1, 1, 1, columnCount);
    ws.mergeCells(2, 1, 2, columnCount);

    const titleRow = ws.getRow(1);
    titleRow.height = 36;
    titleRow.font = { name: 'Aptos Display', size: 18, bold: true, color: { argb: theme.white } };
    titleRow.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    const subtitleRow = ws.getRow(2);
    subtitleRow.height = 24;
    subtitleRow.font = { name: 'Aptos', size: 10, color: { argb: theme.muted } };
    subtitleRow.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (let col = 1; col <= columnCount; col += 1) {
      titleRow.getCell(col).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.navy } };
      subtitleRow.getCell(col).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.paleBlue } };
    }
    ws.getRow(3).height = 8;

    const headerRow = ws.getRow(4);
    const headers = Array.from({ length: headerRow.cellCount }, (_, idx) => String(headerRow.getCell(idx + 1).value || ''));
    const lastColumn = excelColumnName(headers.length);
    headerRow.height = 34;
    headerRow.font = { name: 'Aptos', size: 10, bold: true, color: { argb: theme.white } };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    headerRow.eachCell({ includeEmpty: true }, (cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.blue } };
      cell.border = { bottom: { style: 'medium', color: { argb: theme.navy } } };
    });

    ws.columns = headers.map((header) => ({ width: getColumnWidth(header, ws.name) }));
    ws.autoFilter = { from: 'A4', to: `${lastColumn}4` };
    ws.views = [{ state: 'frozen', xSplit: ws.name === '库存销售明细' ? 3 : 0, ySplit: 4, zoomScale: 85, showGridLines: false }];
    ws.properties.defaultRowHeight = 22;
    ws.pageSetup = {
      orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9,
      margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    };
    ws.headerFooter = { oddFooter: '&LDiscover amzn&C库存销售分析&R第 &P 页 / 共 &N 页' };
    ws.pageSetup.printTitlesRow = '4:4';

    for (let rowNumber = 5; rowNumber <= ws.rowCount; rowNumber += 1) {
      const row = ws.getRow(rowNumber);
      row.height = 23;
      const stripeColor = rowNumber % 2 === 0 ? theme.stripe : theme.white;
      row.eachCell({ includeEmpty: true }, (cell) => {
        const header = headers[cell.col - 1] || '';
        const isNumeric = typeof cell.value === 'number';
        cell.font = { name: 'Aptos', size: 10, color: { argb: theme.text } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: isNumeric ? 'right' : /日期/.test(header) ? 'center' : 'left',
          shrinkToFit: !isNumeric,
        };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: stripeColor } };
        cell.border = { bottom: { style: 'hair', color: { argb: theme.border } } };
        const numberFormat = getNumberFormat(header, cell.value);
        if (numberFormat && isNumeric) cell.numFmt = numberFormat;

        if (/(风险|预警|评级|等级|核对|建议)/.test(header) && typeof cell.value === 'string') {
          if (riskLabels[cell.value]) cell.value = riskLabels[cell.value];
          const statusStyle = statusStyles.find((style) => style.pattern.test(String(cell.value)));
          if (statusStyle) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: statusStyle.fill } };
            cell.font = { name: 'Aptos', size: 10, bold: true, color: { argb: statusStyle.color } };
          }
        }
      });
    }
    if (ws.name === '分析汇总') {
      for (let rowNumber = 5; rowNumber <= ws.rowCount; rowNumber += 1) {
        const row = ws.getRow(rowNumber);
        const label = String(row.getCell(1).value || '');
        const valueCell = row.getCell(2);
        valueCell.font = { name: 'Aptos Display', size: 12, bold: true, color: { argb: /断货/.test(label) ? theme.redText : /补货/.test(label) ? theme.amberText : theme.blue } };
        valueCell.alignment = { vertical: 'middle', horizontal: 'right' };
        valueCell.numFmt = /销售额|花费/.test(label) ? '$#,##0.00;[Red]-$#,##0.00;"-"' : '#,##0;[Red]-#,##0;"-"';
        row.getCell(1).font = { name: 'Aptos', size: 10, bold: true, color: { argb: theme.text } };
      }
    }
    ws.views[0].state = 'frozen';
  }
  return wb.xlsx.writeFile(exportPath).then(() => exportPath);
}

export async function analyzeInventorySales({
  filePath,
  fbaFilePath,
  restockFilePath,
  adFilePath,
  adYesterdayFilePath,
  ad30dFilePath,
  shipmentFilePath,
  columnMapping = {},
  matchKeyConfig = {},
  dataDays = SALES_DAYS_DEFAULT,
  stockoutWarnDays,
  overstockWarnDays,
  exportExcel = true,
}) {
  const salesDays = Math.max(1, Number(dataDays) || SALES_DAYS_DEFAULT);
  const sourcePath = filePath || fbaFilePath || adYesterdayFilePath || ad30dFilePath || adFilePath;
  if (!sourcePath) throw new Error('请至少选择赛狐库存销售报告');

  const sales = await parseSalesSource(sourcePath, columnMapping.suanduck || {});
  const restockSource = await parseRestockSuggestion(restockFilePath, columnMapping.restock || {});
  const adYPath = adYesterdayFilePath || adFilePath || '';
  const ad30Path = ad30dFilePath || '';
  const yesterdayRows = adYPath ? await parseAdFile(adYPath, columnMapping.ad || {}) : [];
  const thirtyRows = ad30Path && ad30Path !== adYPath ? await parseAdFile(ad30Path, columnMapping.ad30d || columnMapping.ad || {}) : [];
  const adMerge = adYPath && ad30Path && adYPath !== ad30Path
    ? mergeAdPeriods(yesterdayRows, thirtyRows)
    : { rows: yesterdayRows.length ? yesterdayRows : thirtyRows, matchedRows: 0, unmatchedRows: 0, unusedRows: 0 };
  const adRows = adMerge.rows;
  const fbaMap = await parseFbaFile(fbaFilePath, matchKeyConfig.fbaKey || 'asin', columnMapping.fba || {});
  const shipmentMap = await parseShipmentFile(shipmentFilePath, matchKeyConfig.shipmentKey || 'asin', columnMapping.shipment || {});
  const salesKey = matchKeyConfig.suanduckKey || 'asin';
  const adKey = matchKeyConfig.adProductKey || 'advertisedAsin';
  const fbaKey = matchKeyConfig.fbaKey || 'asin';
  const shipmentKey = matchKeyConfig.shipmentKey || 'asin';

  const salesRows = chooseSalesRows(sales, salesDays, salesKey);
  const salesByKey = new Map();
  for (const row of salesRows) if (row.matchValue) salesByKey.set(row.matchValue, row);
  const usedSalesKeys = new Set();
  const records = [];
  const fbaLookupKey = fbaKey;
  const resolveRestock = (salesRow, fba, adRows = []) => {
    const ad = adRows[0] || {};
    return matchRestockSuggestion(
      restockSource,
      salesRow?.sku || fba?.sku || ad.advertisedSku,
      salesRow?.asin || fba?.asin || ad.advertisedAsin,
    );
  };
  for (const ad of adRows) {
    const matchValue = normalizeMatch(ad[adKey] || ad.advertisedAsin || ad.advertisedSku);
    const salesRow = salesByKey.get(matchValue) || null;
    const fba = fbaMap.get(normalizeMatch((salesRow && salesRow[fbaLookupKey]) || ad[adKey] || ad.advertisedAsin || ad.advertisedSku)) || null;
    const shipmentMatch = normalizeMatch((salesRow && salesRow[shipmentKey]) || ad[adKey] || ad.advertisedAsin || ad.advertisedSku);
    const shipments = shipmentMap.get(shipmentMatch) || [];
    if (salesRow) {
      usedSalesKeys.add(salesRow.matchValue);
    }
    records.push(buildRecord(salesRow, fba, [ad], shipments, salesDays, resolveRestock(salesRow, fba, [ad])));
  }

  // 保留无广告投放的 ERP 商品行，与 ERP 原页面一致。
  for (const salesRow of salesRows) {
    if (usedSalesKeys.has(salesRow.matchValue)) continue;
    const fbaMatch = normalizeMatch(salesRow[fbaKey] || salesRow.asin || salesRow.sku);
    const shipmentMatch = normalizeMatch(salesRow[shipmentKey] || salesRow.asin || salesRow.sku);
    const fba = fbaMap.get(fbaMatch) || null;
    records.push(buildRecord(salesRow, fba, [], shipmentMap.get(shipmentMatch) || [], salesDays, resolveRestock(salesRow, fba)));
  }

  // 若只上传 FBA 快照，保留该快照中的 SKU，避免用户无法分析库存差异。
  if (!salesRows.length && !adRows.length) {
    for (const [, fba] of fbaMap) records.push(buildRecord(null, fba, [], [], salesDays, resolveRestock(null, fba)));
  }

  records.sort((a, b) => (b.totalSales - a.totalSales) || (b.adSpend - a.adSpend) || a.sku.localeCompare(b.sku));
  records.forEach((row, index) => { row.key = String(row.key || row.asin || row.msku || row.sku || 'row') + ':' + (index + 1); });
  const cumulativeMetric = records.reduce((sum, row) => sum + (row.totalSales || 0), 0);
  let cumulative = 0;
  for (const row of records) {
    cumulative += row.totalSales || 0;
    const share = cumulativeMetric > 0 ? cumulative / cumulativeMetric : 1;
    row.abc = share <= 0.7 ? 'A' : share <= 0.9 ? 'B' : 'C';
  }

  const sourceNames = {
    sales: path.basename(sourcePath),
    fba: fbaFilePath ? path.basename(fbaFilePath) : '',
    restock: restockFilePath ? path.basename(restockFilePath) : '',
    adYesterday: adYPath ? path.basename(adYPath) : '',
    ad30d: ad30Path ? path.basename(ad30Path) : '',
    shipments: shipmentFilePath ? path.basename(shipmentFilePath) : '',
  };
  const summary = summarize(records, sourceNames, adMerge);
  const restockMatchSummary = restockSource ? {
    sourceRows: restockSource.sourceRows,
    uniqueSkus: restockSource.uniqueSkuCount,
    duplicateSkus: restockSource.duplicateSkuCount,
    matchedRows: records.filter((row) => row.restockMatchStatus === 'matched').length,
    unmatchedRows: records.filter((row) => row.restockMatchStatus === 'unmatched').length,
    ambiguousRows: records.filter((row) => row.restockMatchStatus === 'ambiguous').length,
    resultRows: records.length,
  } : null;
  summary.restockMatch = restockMatchSummary;
  const result = {
    fileName: sourceNames.sales,
    sourceType: sales.type,
    sheetName: sales.type === 'saihu' ? '销量 / 销售额 / 订单量' : '通用报表',
    extraSources: [sourceNames.fba && 'FBA:' + sourceNames.fba, sourceNames.restock && '补货建议:' + sourceNames.restock, sourceNames.adYesterday && '广告昨天:' + sourceNames.adYesterday, sourceNames.ad30d && '广告30天:' + sourceNames.ad30d, sourceNames.shipments && '货件:' + sourceNames.shipments].filter(Boolean),
    totalSkus: records.length,
    totalAvail: summary.totalFbaAvailable,
    totalTransit: summary.totalFbaInTransit,
    totalSales: summary.totalSales,
    totalAdSpend: Math.round(summary.totalAdSpend * 100) / 100,
    riskCounts: { 断货高危: summary.dangerCount, 补货预警: summary.warningCount, 健康: records.filter((row) => row.alertLevel === 'safe').length, 库龄积压: 0, 无动销积压: summary.noSalesCount },
    summary,
    dataDays: salesDays,
    alertThresholds: { dangerDays: ALERT_DANGER_DAYS, warningDays: ALERT_WARNING_DAYS },
    exportPath: null,
    rows: records,
    previewRows: records.slice(0, 200),
    generatedAt: new Date().toISOString(),
  };

  if (exportExcel) result.exportPath = await writeInventoryWorkbook(result);
  fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
  fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(result), 'utf8');
  return result;
}
