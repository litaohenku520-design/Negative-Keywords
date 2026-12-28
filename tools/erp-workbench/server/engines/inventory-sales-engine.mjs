import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ExcelJS from 'exceljs';
import { ensureExportDir, MODEL_MAPPING_PATH, RESULT_PATH, STORE_ID, SUANPOT_PRESET_PATH, readAllSheets, readSpreadsheetRows } from './file-io.mjs';

const SNAPSHOT_PATH = RESULT_PATH;
const SALES_DAYS_DEFAULT = 22;
const ALERT_DANGER_DAYS = 15;
const ALERT_WARNING_DAYS = 30;
const TRANSIT_DAYS = { usSea: 40, usAir: 15, usExpress: 30, euTruck: 30, euAir: 15 };
const SHIPPING_METHOD_LABELS = { usAir: '空运', euAir: '空运', usExpress: '快船', euTruck: '卡航', usSea: '海运' };
const SHIPPING_METHOD_PRIORITY = { usAir: 1, euAir: 1, usExpress: 2, euTruck: 3, usSea: 4 };

function formatShippingMethod(method) {
  return SHIPPING_METHOD_LABELS[method] || (method ? String(method) : '');
}

function compareShipmentsByEarliest(a, b) {
  const dateCmp = (a?.shipDate || '9999-99-99').localeCompare(b?.shipDate || '9999-99-99');
  if (dateCmp !== 0) return dateCmp;
  const prioA = SHIPPING_METHOD_PRIORITY[a?.method] ?? 9;
  const prioB = SHIPPING_METHOD_PRIORITY[b?.method] ?? 9;
  if (prioA !== prioB) return prioA - prioB;
  return (a?.eta || '9999-99-99').localeCompare(b?.eta || '9999-99-99');
}

function formatSellableUntilDate(fbaDays, avgDailySales, baseDate = new Date()) {
  if (numberValue(avgDailySales) <= 0) return '';
  const days = Math.max(0, Math.round(numberValue(fbaDays)));
  const target = new Date(baseDate.getTime());
  target.setHours(0, 0, 0, 0);
  target.setDate(target.getDate() + days);
  const month = target.getMonth() + 1;
  const day = target.getDate();
  return target.getFullYear() !== baseDate.getFullYear()
    ? `${target.getFullYear()}年${month}月${day}日`
    : `${month}月${day}日`;
}

const SUANDUCK_FIELDS = {
  asin: [/^asin$/], parentAsin: [/^父asin$/, /^parentasin$/], msku: [/^msku$/], sku: [/^sku$/],
  productName: [/^品名$/, /^product.?name$/, /^title$/], site: [/^站点$/, /^site$/], shop: [/^店铺$/, /^shop$/],
  fbaDaysSource: [/^fba可售天数$/], fbaAvailable: [/^fba可售$/, /afn.fulfillable.quantity$/],
  fbaUnsellable: [/^不可售$/, /^fba不可售$/, /afn.unsellable.quantity$/],
  fbaReserved: [/^fba预留数$/, /^fba预留$/, /afn.reserved.quantity$/],
  reservedTransit: [/^预留转运$/, /^转运途中$/, /^预留.?转运$/, /^转运中$/], reservedProcessing: [/^预留处理中$/], inboundReceiving: [/^入库正在接收$/],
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
  asin: [/^asin$/], msku: [/^msku$/], sku: [/^sku$/],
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
  eta: [/^预计到货时间$/, /^预计到货日期$/, /^预计到货$/, /^预计到达时间$/, /^预计到达日期$/, /^预计送达时段$/, /^预计送达时间$/, /^预计送达日期$/, /^预计签收时间$/, /^预计签收日期$/, /^预计入库时间$/, /^estimated arrival.*$/, /^eta$/],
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
  restock: [['asin', 'msku', 'sku'], ['dynamicDailySales']],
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
  if (!located || !located.allRequiredGroups) throw new Error('补货建议表未能自动识别 ASIN/MSKU/SKU 和「日均销量（动态）」表头，请打开列匹配检查表格。');
  const { sheetName, rows } = located;
  if (rows.length <= located.rowIndex + 1) throw new Error('补货建议表没有商品数据。');
  const headers = located.headers;
  const columns = { ...located.columns };
  for (const field of Object.keys(RESTOCK_FIELDS)) if (Number.isInteger(columnMapping[field])) columns[field] = columnMapping[field];
  if (columns.asin < 0 && columns.msku < 0 && columns.sku < 0) throw new Error('补货建议表中未找到 ASIN、MSKU 或 SKU 列。');
  if (columns.dynamicDailySales < 0) throw new Error('补货建议表中未找到「日均销量（动态）」列。');

  const bySku = new Map();
  const byMsku = new Map();
  const byAsin = new Map();
  let sourceRows = 0;
  for (const row of rows.slice(located.rowIndex + 1)) {
    const sku = columns.sku >= 0 ? stringValue(row[columns.sku]) : '';
    const msku = columns.msku >= 0 ? stringValue(row[columns.msku]) : '';
    const asin = columns.asin >= 0 ? stringValue(row[columns.asin]) : '';
    if (!sku && !msku && !asin) continue;
    sourceRows++;
    const record = { sku: msku || sku || asin, localSku: sku, msku, asin };
    for (const field of Object.keys(RESTOCK_FIELDS)) {
      if (field === 'sku' || field === 'msku' || field === 'asin') continue;
      const idx = columns[field];
      record[field] = idx >= 0 ? nullableNumberValue(row[idx]) : null;
    }
    const pushKey = (map, raw) => {
      for (const part of String(raw || '').split(/[,，]+/).map((s) => s.trim()).filter(Boolean)) {
        const key = normalizeMatch(part);
        if (!key) continue;
        const candidates = map.get(key) || [];
        candidates.push(record);
        map.set(key, candidates);
      }
    };
    pushKey(bySku, sku);
    pushKey(byMsku, msku);
    pushKey(byAsin, asin);
  }
  const duplicateSkuCount = [...bySku.values()].filter((rowsForSku) => rowsForSku.length > 1).length;
  return {
    fileName: path.basename(filePath),
    sheetName,
    bySku,
    byMsku,
    byAsin,
    sourceRows,
    uniqueSkuCount: byMsku.size || byAsin.size || bySku.size,
    duplicateSkuCount,
  };
}

function matchRestockSuggestion(source, skuValue, asinValue) {
  if (!source) return { status: 'not-imported', record: null };
  const pickFrom = (candidates) => {
    if (!candidates.length) return null;
    if (candidates.length === 1) return { status: 'matched', record: candidates[0] };
    const asin = normalizeMatch(asinValue);
    const exact = asin ? candidates.filter((candidate) => normalizeMatch(candidate.asin) === asin) : [];
    if (exact.length === 1) return { status: 'matched', record: exact[0] };
    if (exact.length > 1) return { status: 'matched', record: exact[0] };
    return { status: 'ambiguous', record: null };
  };

  const normSku = normalizeMatch(skuValue);
  const normAsin = normalizeMatch(asinValue);
  const mskuMatch = normSku ? pickFrom(source.byMsku?.get(normSku) || []) : null;
  if (mskuMatch && mskuMatch.status === 'matched') return mskuMatch;

  const asinMatch = normAsin ? pickFrom(source.byAsin?.get(normAsin) || []) : null;
  if (asinMatch && asinMatch.status === 'matched') return asinMatch;

  const skuMatch = normSku ? pickFrom(source.bySku?.get(normSku) || []) : null;
  if (skuMatch) return skuMatch;

  if (mskuMatch) return mskuMatch;
  if (asinMatch) return asinMatch;
  return { status: 'unmatched', record: null };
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

function aggregateAdRowsByCJ(rows) {
  const matchFields = ['portfolioName', 'currency', 'campaignName', 'adGroupName', 'retailer', 'country', 'advertisedSku', 'advertisedAsin'];
  const additiveFields = ['impressions', 'clicks', 'spend', 'sales7d', 'orders7d', 'units7d', 'adSkuUnits7d', 'otherSkuUnits7d', 'adSkuSales7d', 'otherSkuSales7d'];
  const keyOf = (row) => JSON.stringify(matchFields.map((field) => stringValue(row[field]).toLowerCase()));
  const grouped = new Map();
  for (const row of (rows || [])) {
    const key = keyOf(row);
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { ...row });
    } else {
      for (const field of additiveFields) existing[field] = numberValue(existing[field]) + numberValue(row[field]);
      existing.ctr = existing.impressions > 0 ? existing.clicks / existing.impressions : 0;
      existing.cpc = existing.clicks > 0 ? existing.spend / existing.clicks : 0;
      existing.acos = existing.sales7d > 0 ? existing.spend / existing.sales7d : 0;
      existing.roas = existing.spend > 0 ? existing.sales7d / existing.spend : 0;
      existing.conversionRate = existing.clicks > 0 ? existing.orders7d / existing.clicks : 0;
    }
  }
  return grouped;
}

function mergeAdPeriods(yesterdayRows, thirtyDayRows) {
  if (!yesterdayRows?.length) return { rows: thirtyDayRows || [], matchedRows: 0, unmatchedRows: 0, unusedRows: 0 };
  if (!thirtyDayRows?.length) return { rows: yesterdayRows, matchedRows: 0, unmatchedRows: 0, unusedRows: 0 };
  const metricFields = ['impressions', 'clicks', 'ctr', 'cpc', 'spend', 'sales7d', 'acos', 'roas', 'orders7d', 'units7d', 'conversionRate', 'adSkuUnits7d', 'otherSkuUnits7d', 'adSkuSales7d', 'otherSkuSales7d'];
  const thirtyIndex = aggregateAdRowsByCJ(thirtyDayRows);
  const yesterdayIndex = aggregateAdRowsByCJ(yesterdayRows);
  let unmatchedRows = 0;
  const rows = [...yesterdayIndex.entries()].map(([key, yesterday]) => {
    const thirty = thirtyIndex.get(key);
    if (!thirty) unmatchedRows++;
    const merged = { ...yesterday };
    for (const field of metricFields) merged[field] = thirty ? thirty[field] : 0;
    return merged;
  });
  return { rows, matchedRows: rows.length - unmatchedRows, unmatchedRows, unusedRows: Math.max(0, thirtyIndex.size - (rows.length - unmatchedRows)) };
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

function addDaysToIsoDate(dateStr, days) {
  const match = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + Number(days || 0)));
  return dt.toISOString().slice(0, 10);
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
    // 默认优先按发货日期 + 运输时效（海运40天 / 空运15天 / 卡航30天）估算预计到货，避免亚马逊 STA 初始“预计送达时段”过期失真
    const calculatedEta = shipDate && transitDays > 0 ? addDaysToIsoDate(shipDate, transitDays) : '';
    const eta = calculatedEta || parseDate(row[cols.eta]);
    const shipment = { shipmentId: stringValue(row[cols.id]), shipmentName, status, asin, msku, sku, shipCount: numberValue(row[cols.shipCount]), method, transitDays, shipDate, eta };
    const list = groups.get(key) || [];
    list.push(shipment);
    groups.set(key, list);
  }
  for (const list of groups.values()) list.sort(compareShipmentsByEarliest);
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
      reservedTransit: numberValue(order.reservedTransit || qty.reservedTransit),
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
  // 可售天数仅按 FBA可售 ÷ 日均销量 计算，不计入任何预留转运（已售出数量）。
  const fbaDays = avgDailySales > 0 ? Math.round(fbaAvailable / avgDailySales) : 0;
  const fbaVerified = Boolean(sales && fba && numberValue(fba.afnTotal) === fbaTotal && numberValue(fba.afnFulfillable) === fbaAvailable);
  const shipments = Array.isArray(shipmentRows) ? [...shipmentRows].sort(compareShipmentsByEarliest) : [];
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
    sellableUntilDate: formatSellableUntilDate(fbaDays, avgDailySales, today),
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
  const productMap = new Map();
  for (const row of items) {
    const parts = [row.site, row.shop, row.asin, row.msku, row.sku].map((value) => String(value || '').trim());
    const identity = parts.some(Boolean) ? parts.join('\u001f') : `record:${row.key || productMap.size}`;
    let product = productMap.get(identity);
    if (!product) {
      product = { ...row, adSales: 0, adSpend: 0, adRevenue: 0, adImpressions: 0, adClicks: 0, discrepancy: false };
      productMap.set(identity, product);
    }
    product.adSales += numberValue(row.adSales);
    product.adSpend += numberValue(row.adSpend);
    product.adRevenue += numberValue(row.adRevenue);
    product.adImpressions += numberValue(row.adImpressions);
    product.adClicks += numberValue(row.adClicks);
    product.discrepancy ||= row.fbaActualTotal >= 0 && !row.fbaVerified;
  }
  const uniqueProducts = [...productMap.values()];
  const summary = uniqueProducts.reduce((acc, row) => {
    row.naturalSales = Math.max(0, numberValue(row.totalSales) - row.adSales);
    acc.totalSales += numberValue(row.totalSales);
    acc.totalAdSales += row.adSales;
    acc.totalAdSpend += row.adSpend;
    acc.totalRevenue += numberValue(row.totalRevenue);
    acc.totalAdRevenue += row.adRevenue;
    acc.totalFbaAvailable += numberValue(row.fbaAvailable);
    acc.totalFbaInTransit += numberValue(row.fbaInTransit);
    acc.dangerCount += row.alertLevel === 'danger' ? 1 : 0;
    acc.warningCount += row.alertLevel === 'warning' ? 1 : 0;
    acc.noSalesCount += row.alertLevel === 'noSales' ? 1 : 0;
    acc.safeCount += row.alertLevel === 'safe' ? 1 : 0;
    acc.fbaDiscrepancyCount += row.discrepancy ? 1 : 0;
    return acc;
  }, { total: uniqueProducts.length, totalSales: 0, totalAdSales: 0, totalNaturalSales: 0, totalAdSpend: 0, totalRevenue: 0, totalAdRevenue: 0, totalFbaAvailable: 0, totalFbaInTransit: 0, dangerCount: 0, warningCount: 0, noSalesCount: 0, safeCount: 0, fbaDiscrepancyCount: 0 });
  summary.totalNaturalSales = Math.max(0, summary.totalSales - summary.totalAdSales);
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

export function loadModelMapping() {
  const readJson = (filePath) => {
    try {
      if (!fs.existsSync(filePath)) return null;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const mappings = parsed?.mappings && typeof parsed.mappings === 'object' ? parsed.mappings : {};
      return {
        fileName: String(parsed?.fileName || path.basename(filePath)),
        updatedAt: String(parsed?.updatedAt || ''),
        count: Object.keys(mappings).length,
        mappings,
      };
    } catch {
      return null;
    }
  };
  const storeMapping = readJson(MODEL_MAPPING_PATH);
  if (storeMapping && storeMapping.count > 0) return storeMapping;
  if (/suanpot/i.test(STORE_ID)) {
    const preset = readJson(SUANPOT_PRESET_PATH);
    if (preset && preset.count > 0) return preset;
  }
  return { fileName: '', updatedAt: '', count: 0, mappings: {} };
}

export async function importModelMappingFile(filePath) {
  const parsed = await readSpreadsheetRows(filePath, 0);
  const rawRows = Array.isArray(parsed) ? parsed : (parsed?.rows || []);
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error('机型映射文件为空，请检查文件内容');
  }
  const mappings = {};
  const firstRow = rawRows[0];
  if (Array.isArray(firstRow)) {
    const headers = firstRow.map((h) => String(h ?? '').trim());
    let keyIdx = headers.findIndex((h) => /原始\s*msku|^msku$|^sku$|编码|货号/i.test(h));
    let modelIdx = headers.findIndex((h) => /映射机型|目标机型|^机型$|^model$/i.test(h));
    if (keyIdx < 0) keyIdx = 0;
    if (modelIdx < 0 || modelIdx === keyIdx) modelIdx = keyIdx === 0 ? 1 : 0;
    if (headers.length < 2 || keyIdx === modelIdx) {
      throw new Error('未识别到「原始MSKU」和「映射机型」两列，请确认表头格式');
    }
    const startIdx = /^(?:原始\s*msku|msku|sku|编码|货号)$/i.test(headers[keyIdx]) ? 1 : 0;
    for (let i = startIdx; i < rawRows.length; i += 1) {
      const row = rawRows[i];
      const rawKey = String(row?.[keyIdx] ?? '').trim();
      const rawModel = String(row?.[modelIdx] ?? '').trim();
      if (!rawKey || !rawModel) continue;
      mappings[rawKey] = rawModel;
    }
  } else {
    const firstRowKeys = Object.keys(firstRow || {});
    const keyCol = firstRowKeys.find((k) => /原始\s*msku|^msku$|^sku$|编码|货号/i.test(k.trim())) || firstRowKeys[0];
    const modelCol = firstRowKeys.find((k) => /映射机型|目标机型|^机型$|^model$/i.test(k.trim())) || firstRowKeys[1];
    if (!keyCol || !modelCol || keyCol === modelCol) {
      throw new Error('未识别到「原始MSKU」和「映射机型」两列，请确认表头格式');
    }
    for (const row of rawRows) {
      const rawKey = String(row?.[keyCol] ?? '').trim();
      const rawModel = String(row?.[modelCol] ?? '').trim();
      if (!rawKey || !rawModel) continue;
      if (/^(?:原始\s*msku|msku|sku)$/i.test(rawKey) && /^(?:映射机型|机型|model)$/i.test(rawModel)) continue;
      mappings[rawKey] = rawModel;
    }
  }
  const count = Object.keys(mappings).length;
  if (!count) {
    throw new Error('未解析到有效的 MSKU -> 机型映射记录');
  }
  const displayName = path.basename(filePath).replace(/^\d+_(?:[a-f\d]{8}_)?/i, '');
  const payload = {
    fileName: displayName,
    updatedAt: new Date().toISOString(),
    count,
    mappings,
  };
  fs.mkdirSync(path.dirname(MODEL_MAPPING_PATH), { recursive: true });
  fs.writeFileSync(MODEL_MAPPING_PATH, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

export function clearModelMapping() {
  try { if (fs.existsSync(MODEL_MAPPING_PATH)) fs.unlinkSync(MODEL_MAPPING_PATH); } catch { /* best effort */ }
  return { fileName: '', updatedAt: '', count: 0, mappings: {} };
}

export async function writeInventoryWorkbook(result) {
  const outDir = ensureExportDir();
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const shanghaiNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));
  const dateTag = `${shanghaiNow.getMonth() + 1}.${shanghaiNow.getDate()}`;

  // Ads reports expand one product into multiple campaign rows. Aggregate ad
  // metrics across those rows, while counting ERP sales and stock once per SKU.
  const colorAliases = [
    ['Blue Green', '蓝绿色'], ['Green Blue', '蓝绿色'], ['Blue-Green', '蓝绿色'], ['lue Green', '蓝绿色'],
    ['Light Brown', '橙色'], ['Light Coffee', '梦幻橙'], ['Sea Green', '浅绿色'], ['SeaGreen', '浅绿色'],
    ['Sky Blue', '浅蓝色'], ['SkyBlue', '浅蓝色'], ['Navy Blue', '蓝色'], ['Dark Blue', '蓝色'],
    ['Rose Gold', '玫瑰金'], ['Wine Red', '酒红'], ['Wine-Red', '酒红'], ['Win Red', '酒红'], ['Red Wine', '酒红'], ['Dark Wine', '酒红'], ['Burgundy', '酒红'],
    ['Deep Purple', '深紫'], ['Deep Black', '黑色'], ['Dark Black', '黑色'], ['Black', '黑色'], ['Purple', '紫色'], ['Purplu', '紫色'],
    ['Red', '红色'], ['Blue', '蓝色'], ['Orange', '橙色'], ['Golden', '金色'], ['Green', '绿色'], ['Brown', '棕色'], ['Gray', '灰色'], ['Grey', '灰色'], ['White', '白色'], ['Pink', '粉色'],
  ].sort((a, b) => b[0].length - a[0].length);
  const normalizedColor = (value) => String(value || '').toLowerCase().replace(/[\s_-]+/g, '');
  const chineseColorLabels = new Set(['黑色', '橙色', '紫色', '深紫', '蓝色', '玫瑰金', '蓝绿色', '红色', '酒红', '浅蓝色', '梦幻橙', '浅绿色', '绿色', '棕色', '金色', '灰色', '白色', '粉色']);
  const stripColorSuffix = (value) => {
    const text = String(value || '').trim();
    for (const [alias, label] of colorAliases) {
      const aliasPattern = alias.split(/[\s-]+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]+');
      const match = new RegExp(`(?:^|[-\\s])(${aliasPattern})$`, 'i').exec(text);
      if (match) return { raw: match[1], label, model: text.slice(0, match.index).replace(/[-\\s]+$/g, '').replace(/^PU-/i, '').trim() };
    }
    return { raw: '', label: '', model: '' };
  };
  const getProductColor = (row) => {
    const nameTail = String(row.productName || '').trim().split(/[-–—]/).pop()?.trim() || '';
    const skuColor = stripColorSuffix(row.sku);
    const mskuColor = stripColorSuffix(row.msku);
    if (chineseColorLabels.has(nameTail)) return { label: nameTail, raw: skuColor.raw || mskuColor.raw || nameTail, recognized: true };
    const sourceColor = skuColor.raw ? skuColor : mskuColor;
    if (sourceColor.raw) return { label: sourceColor.label, raw: sourceColor.raw, recognized: true };
    const mappedName = colorAliases.find(([alias]) => normalizedColor(alias) === normalizedColor(nameTail));
    return mappedName ? { label: mappedName[1], raw: nameTail, recognized: true } : { label: '未识别/其他', raw: '', recognized: false };
  };
  const loadedMapping = loadModelMapping();
  const modelMappingExact = new Map();
  const modelMappingLower = new Map();
  for (const [k, v] of Object.entries(loadedMapping.mappings || {})) {
    const key = String(k || '').trim();
    const val = String(v || '').trim();
    if (key && val) {
      modelMappingExact.set(key, val);
      modelMappingLower.set(key.toLowerCase(), val);
    }
  }
  const getProductModel = (row) => {
    const msku = String(row.msku || '').trim();
    const sku = String(row.sku || '').trim();
    const mapped = modelMappingExact.get(msku) || modelMappingLower.get(msku.toLowerCase()) || modelMappingExact.get(sku) || modelMappingLower.get(sku.toLowerCase());
    if (mapped) return mapped;
    const plausibleModel = (value) => value && value.length <= 32 && !/^[A-Z0-9]{2}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(value) && !/wallet case|protective cover/i.test(value);
    const mskuMatch = /^(.*?)-(?:PU-CK|CK-PU|KC-PU|R64-CX|R69-CK-SPT|MH-CK|MH|BC|HF|LL|FM|WW-CK|GJ41)(?:-|$)/i.exec(msku);
    if (plausibleModel(mskuMatch?.[1]?.trim())) return mskuMatch[1].trim();
    const skuPrefixMatch = /^R64\/CX-(.+)$/i.exec(stripColorSuffix(sku).model);
    if (plausibleModel(skuPrefixMatch?.[1]?.trim())) return skuPrefixMatch[1].trim();
    const skuModel = stripColorSuffix(sku).model;
    if (plausibleModel(skuModel)) return skuModel;
    const mskuModel = stripColorSuffix(msku).model;
    if (plausibleModel(mskuModel)) return mskuModel;
    return '未识别机型';
  };
  const productMap = new Map();
  const adMetricFields = ['adSales', 'adOrders', 'adRevenue', 'adSpend', 'adImpressions', 'adClicks'];
  for (const row of result.rows || []) {
    const parts = [row.site, row.shop, row.asin, row.msku, row.sku].map((value) => String(value || '').trim());
    const identity = parts.some(Boolean) ? parts.join('\u001f') : `record:${row.key || productMap.size}`;
    let product = productMap.get(identity);
    if (!product) {
      product = { ...row, identity, sourceRows: 0, campaigns: new Set(), adGroups: new Set(), portfolioDetails: [], ...Object.fromEntries(adMetricFields.map((field) => [field, 0])) };
      productMap.set(identity, product);
    }
    product.sourceRows += 1;
    for (const field of adMetricFields) product[field] += numberValue(row[field]);
    if (row.campaignName && row.campaignName !== '-') product.campaigns.add(row.campaignName);
    if (row.adGroupName) product.adGroups.add(row.adGroupName);
    for (const name of row.campaignNames || []) if (name) product.campaigns.add(name);
    if (Array.isArray(row.portfolioDetails)) product.portfolioDetails.push(...row.portfolioDetails);
  }
  const uniqueProducts = [...productMap.values()].map((product) => {
    product.naturalSales = Math.max(0, numberValue(product.totalSales) - product.adSales);
    product.naturalRevenue = Math.max(0, numberValue(product.totalRevenue) - product.adRevenue);
    product.adACOS = product.adRevenue > 0 ? product.adSpend / product.adRevenue : 0;
    product.adROAS = product.adSpend > 0 ? product.adRevenue / product.adSpend : 0;
    product.adCTR = product.adImpressions > 0 ? product.adClicks / product.adImpressions : 0;
    product.adCPC = product.adClicks > 0 ? product.adSpend / product.adClicks : 0;
    product.campaignNames = [...product.campaigns];
    product.adGroupNames = [...product.adGroups];
    product.adGroupName = product.adGroupNames.join(' | ');
    product.colorInfo = getProductColor(product);
    product.modelLabel = getProductModel(product);
    return product;
  });
  const uniqueTotals = uniqueProducts.reduce((total, row) => {
    total.totalSales += numberValue(row.totalSales);
    total.totalRevenue += numberValue(row.totalRevenue);
    total.totalAdSales += numberValue(row.adSales);
    total.totalAdRevenue += numberValue(row.adRevenue);
    total.totalAdSpend += numberValue(row.adSpend);
    total.totalNaturalSales += numberValue(row.naturalSales);
    total.totalNaturalRevenue += numberValue(row.naturalRevenue);
    total.fbaAvailable += numberValue(row.fbaAvailable);
    total.fbaTotal += numberValue(row.fbaTotal);
    total.fbaInTransit += numberValue(row.fbaInTransit);
    total.procurementInTransit += numberValue(row.procurementInTransit);
    total.avgDailySales += numberValue(row.avgDailySales);
    total.dangerCount += row.alertLevel === 'danger' ? 1 : 0;
    total.warningCount += row.alertLevel === 'warning' ? 1 : 0;
    total.noSalesCount += row.alertLevel === 'noSales' ? 1 : 0;
    total.fbaDiscrepancyCount += row.fbaActualTotal >= 0 && !row.fbaVerified ? 1 : 0;
    total.restockMatched += row.restockMatchStatus === 'matched' ? 1 : 0;
    total.colorRecognized += row.colorInfo.recognized ? 1 : 0;
    return total;
  }, { totalSales: 0, totalRevenue: 0, totalAdSales: 0, totalAdRevenue: 0, totalAdSpend: 0, totalNaturalSales: 0, totalNaturalRevenue: 0, fbaAvailable: 0, fbaTotal: 0, fbaInTransit: 0, procurementInTransit: 0, avgDailySales: 0, dangerCount: 0, warningCount: 0, noSalesCount: 0, fbaDiscrepancyCount: 0, restockMatched: 0, colorRecognized: 0 });
  uniqueTotals.totalNaturalSales = Math.max(0, uniqueTotals.totalSales - uniqueTotals.totalAdSales);
  uniqueTotals.totalNaturalRevenue = Math.max(0, uniqueTotals.totalRevenue - uniqueTotals.totalAdRevenue);
  const uniqueAsinCount = new Set(uniqueProducts.map((row) => row.asin).filter(Boolean)).size;
  const uniqueSkuCount = new Set(uniqueProducts.map((row) => row.sku || row.msku).filter(Boolean)).size;
  const shopName = String(uniqueProducts.find((row) => row.shop)?.shop || result.shop || '').trim();
  const safeFileShop = shopName.replace(/[\\/:*?"<>|]/g, '');
  const exportPath = path.join(outDir, `${safeFileShop ? `${safeFileShop}_` : ''}自动精确库存_${dateTag}_美化版_${ts}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const tolSheet = wb.addWorksheet('TOL');
  const visualSheet = wb.addWorksheet('可视化分析');
  const exportTime = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  const workbookSubtitle = `导出时间：${exportTime}  ·  销售周期：${result.dataDays || 0} 天  ·  唯一商品：${uniqueProducts.length.toLocaleString('zh-CN')}`;

  const periodSalesHeaders = ['昨日销量', '3天销量', '7天销量', '14天销量', '30天销量', '60天销量', '90天销量'];
  const headers = ['ASIN', 'MSKU', 'SKU', '品名', '广告组合/Portfolio', '广告活动/Campaign', '广告组/Ad Group', 'FBA可售（产品级）', '转运途中数量（产品级）', 'FBA总库存（产品级）', 'FBA在途（产品级）', '采购在途（产品级）', '日均销量（产品级）', ...periodSalesHeaders, 'ERP总销量（产品级）', '该活动广告销量', '自然销量估算（产品级）', 'ERP总销售额（产品级）', '该活动广告销售额', '该活动广告花费', '该活动ACOS%', '该活动ROAS', '该活动展示量', '该活动点击量', '该活动CTR%', '可售天数（产品级）', '预计可售至', '货件名称', '货运方式', '最先发货时间', '预计到货', '到货前断货天数', 'FBA核对', '库存差异', '预警状态'];
  const uniqueProductByIdentity = new Map(uniqueProducts.map((product) => [product.identity, product]));
  const buildDetailRowValues = (row, product) => [
    row.asin, row.msku, row.sku, row.productName, (row.portfolioNames || []).join(' | '), row.campaignName, row.adGroupName,
    product.fbaAvailable, product.reservedTransit, product.fbaTotal, product.fbaInTransit, product.procurementInTransit, product.avgDailySales,
    row.yesterdaySales, row.sales3d, row.sales7d, row.sales14d, row.sales30d, row.sales60d, row.sales90d,
    product.totalSales, row.adSales, product.naturalSales,
    product.totalRevenue, row.adRevenue, row.adSpend, row.adACOS * 100, row.adROAS, row.adImpressions, row.adClicks,
    row.adCTR * 100, product.fbaDays, formatSellableUntilDate(product.fbaDays, product.avgDailySales),
    row.shipmentId ? `${row.shipmentId} ${row.shippingMethod}` : '', formatShippingMethod(row.shippingMethod),
    row.shipDate || '', row.estimatedArrivalDate, row.stockoutBeforeArrivalDays,
    row.fbaActualTotal < 0 ? '未提供 FBA 快照' : row.fbaVerified ? '一致' : '有差异', row.fbaDiscrepancy, row.alertLevel,
  ];
  const focusEntries = [];
  // Keep each advertised product row attached to its source campaign. Product-level
  // worksheets below use uniqueProducts so inventory/sales are not double-counted.
  for (const row of (result.rows || [])) {
    const parts = [row.site, row.shop, row.asin, row.msku, row.sku].map((value) => String(value || '').trim());
    const identity = parts.some(Boolean) ? parts.join('\u001f') : `record:${row.key || ''}`;
    const product = uniqueProductByIdentity.get(identity) || row;
    focusEntries.push({ row, product, values: buildDetailRowValues(row, product) });
  }

  const colorGroups = new Map();
  for (const row of uniqueProducts) {
    const color = row.colorInfo.label;
    const group = colorGroups.get(color) || { color, products: 0, skus: new Set(), asins: new Set(), sales: 0, revenue: 0, adSales: 0, naturalSales: 0, adRevenue: 0, spend: 0, avgDailySales: 0, fbaAvailable: 0, fbaInTransit: 0, procurementInTransit: 0 };
    group.products += 1;
    const skuIdentity = row.sku || row.msku;
    if (skuIdentity) group.skus.add(skuIdentity);
    if (row.asin) group.asins.add(row.asin);
    group.sales += numberValue(row.totalSales); group.revenue += numberValue(row.totalRevenue);
    group.adSales += numberValue(row.adSales); group.naturalSales += numberValue(row.naturalSales);
    group.adRevenue += numberValue(row.adRevenue); group.spend += numberValue(row.adSpend);
    group.avgDailySales += numberValue(row.avgDailySales); group.fbaAvailable += numberValue(row.fbaAvailable);
    group.fbaInTransit += numberValue(row.fbaInTransit); group.procurementInTransit += numberValue(row.procurementInTransit);
    colorGroups.set(color, group);
  }
  const sortedColorGroups = [...colorGroups.values()].sort((a, b) => b.sales - a.sales);

  const modelGroups = new Map();
  for (const row of uniqueProducts) {
    const model = row.modelLabel;
    const group = modelGroups.get(model) || { model, products: 0, skus: new Set(), asins: new Set(), colors: new Set(), sales: 0, revenue: 0, adSales: 0, naturalSales: 0, adRevenue: 0, spend: 0, avgDailySales: 0, yesterdaySales: 0, sales7d: 0, sales30d: 0, sales90d: 0, fbaAvailable: 0, fbaTotal: 0, fbaInTransit: 0, procurementInTransit: 0, dangerCount: 0, warningCount: 0 };
    group.products += 1;
    const skuIdentity = row.sku || row.msku;
    if (skuIdentity) group.skus.add(skuIdentity);
    if (row.asin) group.asins.add(row.asin);
    if (row.colorInfo.recognized) group.colors.add(row.colorInfo.label);
    group.sales += numberValue(row.totalSales); group.revenue += numberValue(row.totalRevenue);
    group.adSales += numberValue(row.adSales); group.naturalSales += numberValue(row.naturalSales);
    group.adRevenue += numberValue(row.adRevenue); group.spend += numberValue(row.adSpend);
    group.avgDailySales += numberValue(row.avgDailySales); group.yesterdaySales += numberValue(row.yesterdaySales);
    group.sales7d += numberValue(row.sales7d); group.sales30d += numberValue(row.sales30d); group.sales90d += numberValue(row.sales90d);
    group.fbaAvailable += numberValue(row.fbaAvailable); group.fbaTotal += numberValue(row.fbaTotal);
    group.fbaInTransit += numberValue(row.fbaInTransit); group.procurementInTransit += numberValue(row.procurementInTransit);
    group.dangerCount += row.alertLevel === 'danger' ? 1 : 0; group.warningCount += row.alertLevel === 'warning' ? 1 : 0;
    modelGroups.set(model, group);
  }
  const sortedModelGroups = [...modelGroups.values()].sort((a, b) => b.sales - a.sales);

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
  const sheetNotes = {
    '库存销售明细': '广告报告行按 Portfolio、Campaign、Ad Group 与 ASIN/SKU 逐行保留；不同活动绝不因 ASIN/MSKU/SKU 相同而合并，未投放商品保留 ERP 独立行。带“产品级”的销售、库存和物流数据会在同商品的活动行重复，仅“该活动”广告指标属于本行活动；统计商品总量请看产品级分析表。',
    '广告活动明细': '按广告报告的 Portfolio、Campaign、Ad Group 与 ASIN/SKU 逐行展示，不因 ASIN/MSKU/SKU 相同而合并不同广告活动。',
    '广告效率分析': '每个广告报告产品行独立评分，并保留 Portfolio、Campaign 和 Ad Group；同一 ASIN/MSKU/SKU 在不同活动中的数据不合并。',
    '采购分析': '按唯一商品去重；可供货量=FBA可售+FBA在途+采购在途；30/60天采购缺口=目标覆盖销量−可供货量。',
    'SKU颜色销量分布': '按唯一ASIN/MSKU/SKU汇总，广告活动展开产生的重复商品只计一次；颜色优先取ERP品名，其次识别SKU/MSKU尾缀。',
    'SKU颜色销售明细': '每个ASIN/MSKU/SKU组合一行；颜色无法识别的商品保留在“未识别/其他”。',
    '机型销售统计': '从MSKU机型段或SKU机型段识别机型；销售和库存按唯一商品统计，广告指标按活动累计。',
    '大盘分析': '这是当前店铺已导入数据的经营大盘，不代表亚马逊类目全站市场规模。',
  };
  const statusStyles = [
    { pattern: /danger|断货风险|紧急补货|有差异/i, fill: 'FFFDE2E2', color: 'FF991B1B' },
    { pattern: /warning|补货预警|建议补货|可补货/i, fill: theme.amberFill, color: theme.amberText },
    { pattern: /有歧义|ambiguous/i, fill: theme.amberFill, color: theme.amberText },
    { pattern: /nosales|无销量|未提供/i, fill: theme.grayFill, color: theme.grayText },
    { pattern: /未匹配|未导入补货表|unmatched/i, fill: theme.grayFill, color: theme.grayText },
    { pattern: /已匹配|matched/i, fill: 'FFDCFCE7', color: 'FF166534' },
    { pattern: /^(?:safe|库存安全|一致|无需补货|优秀|良好)$/i, fill: 'FFDCFCE7', color: 'FF166534' },
  ];
  const riskLabels = { danger: '断货风险', warning: '补货预警', noSales: '无销量数据', safe: '库存安全' };
  const getColumnWidth = (header, sheetName) => {
    if (sheetName === '大盘分析') return ({ '分析项': 28, '计算口径': 38, '结果': 28, '说明': 56 }[header] || 20);
    if (sheetName === '分析汇总') return header === '指标' ? 32 : 24;
    if (/说明|计算口径|数据范围/.test(header)) return 46;
    if (/日均销量来源|补货表匹配|颜色原文/.test(header)) return 22;
    if (/^(机型|颜色)$/.test(header)) return 21;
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
    if (/占比|比例|占.*销量/.test(header)) return '0.0%';
    if (/销售额|广告花费|花费|利润|Revenue|Spend|^Sales$/i.test(header)) return '$#,##0.00;[Red]-$#,##0.00;"-"';
    if (/^(?:广告|该活动)ACOS%$|^CTR%$/.test(header)) return '0.00"%"';
    if (/^该活动(?:ACOS|CTR)$/.test(header)) return '0.00%';
    if (/^(ACOS|CTR)$/.test(header)) return header === 'ACOS' ? '0.0%' : '0.00%';
    if (/ROAS/i.test(header)) return '0.00"x"';
    if (/CPC/i.test(header)) return '$0.00';
    if (/日均销量|效率评分|评分|半年周转率/.test(header)) return '#,##0.00;[Red]-#,##0.00;"-"';
    if (/天数|在途天数/.test(header)) return '#,##0.0" 天";[Red]-#,##0.0" 天";"-"';
    if (/销量|数量|库存|点击量|展示量|商品数|SKU数|ASIN数|变体数|采购在途|订单|补货量|采购建议量|目标需求|缺口|可供货量/.test(header) && typeof value === 'number') return '#,##0.##;[Red]-#,##0.##;"-"';
    return null;
  };

  const populateGroupedDetailSection = (targetWs, startRow, entries, stockGroupTitle) => {
    const detailGroups = [
      { start: 1, end: 7, title: '商品与广告架构', fill: 'FF1B365D', subFill: 'FF2A4B7C' },
      { start: 8, end: 12, title: stockGroupTitle, fill: 'FF0F5257', subFill: 'FF1A6E75' },
      { start: 13, end: 24, title: '销量趋势与 ERP 销售（产品级）', fill: 'FF24528A', subFill: 'FF3568A6' },
      { start: 25, end: 31, title: '该活动广告表现', fill: 'FF334155', subFill: 'FF475569' },
      { start: 32, end: 41, title: '物流在途与断货预警', fill: 'FF9A3412', subFill: 'FFB45309' },
    ];
    const headerWhiteBorder = {
      top: { style: 'thin', color: { argb: theme.white } },
      bottom: { style: 'medium', color: { argb: theme.white } },
      left: { style: 'thin', color: { argb: theme.white } },
      right: { style: 'thin', color: { argb: theme.white } },
    };
    const row1 = targetWs.getRow(startRow);
    row1.height = 24.75;
    for (const grp of detailGroups) {
      targetWs.mergeCells(startRow, grp.start, startRow, grp.end);
      for (let c = grp.start; c <= grp.end; c += 1) {
        const cell = row1.getCell(c);
        if (c === grp.start) cell.value = grp.title;
        cell.font = { name: 'Microsoft YaHei UI', size: 10, bold: true, color: { argb: theme.white } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: grp.fill } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.border = headerWhiteBorder;
      }
    }
    const headerRowIdx = startRow + 1;
    const row2 = targetWs.getRow(headerRowIdx);
    row2.height = 31.5;
    row2.values = headers;
    row2.eachCell({ includeEmpty: true }, (cell) => {
      const grp = detailGroups.find((g) => cell.col >= g.start && cell.col <= g.end);
      cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: theme.white } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: grp ? grp.subFill : 'FF2A4B7C' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = headerWhiteBorder;
    });
    const gridBorder = {
      top: { style: 'thin', color: { argb: 'FFDCE3EC' } },
      bottom: { style: 'thin', color: { argb: 'FFDCE3EC' } },
      left: { style: 'thin', color: { argb: 'FFDCE3EC' } },
      right: { style: 'thin', color: { argb: 'FFDCE3EC' } },
    };
    const getDetailNumFmt = (colIdx, header) => {
      if (colIdx === 13 || colIdx === 28) return '0.00';
      if (colIdx >= 24 && colIdx <= 26) return '$#,##0.00';
      if (colIdx === 27 || colIdx === 31) return '0.00"%"';
      if ((colIdx >= 8 && colIdx <= 12) || (colIdx >= 14 && colIdx <= 23) || colIdx === 29 || colIdx === 30 || colIdx === 32 || colIdx === 38 || colIdx === 40) return '#,##0';
      return getNumberFormat(header, 0);
    };
    const dataStartRow = startRow + 2;
    for (let idx = 0; idx < entries.length; idx += 1) {
      const rNum = dataStartRow + idx;
      const row = targetWs.getRow(rNum);
      row.values = entries[idx].values;
      row.height = 19.5;
      const stripeColor = idx % 2 === 1 ? 'FFF8FAFC' : theme.white;
      row.eachCell({ includeEmpty: true }, (cell) => {
        const header = headers[cell.col - 1] || '';
        const isNumeric = typeof cell.value === 'number';
        cell.font = { name: 'Microsoft YaHei UI', size: 9.5, color: { argb: 'FF0F172A' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: stripeColor } };
        cell.border = gridBorder;
        const numberFormat = getDetailNumFmt(cell.col, header);
        if (numberFormat && isNumeric) cell.numFmt = numberFormat;
        if (cell.col === 8 && isNumeric) {
          if (cell.value <= 0) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
            cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: 'FF991B1B' } };
          } else if (cell.value <= 4) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
            cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: 'FF92400E' } };
          }
        }
        if (cell.col === 32 && isNumeric && cell.value > 0 && cell.value <= 15) {
          cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: 'FF991B1B' } };
        }
        if (cell.col === 38 && isNumeric && cell.value < 0) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: 'FF991B1B' } };
        }
        if (/(风险|预警|评级|等级|核对|建议|匹配)/.test(header) && typeof cell.value === 'string') {
          if (riskLabels[cell.value]) cell.value = riskLabels[cell.value];
          const statusStyle = statusStyles.find((style) => style.pattern.test(String(cell.value)));
          if (statusStyle) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: statusStyle.fill } };
            cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: statusStyle.color } };
          }
        }
      });
    }
    const lastRow = Math.max(dataStartRow, dataStartRow - 1 + entries.length);
    const sumRowIdx = lastRow + 1;
    const sumRow = targetWs.getRow(sumRowIdx);
    sumRow.height = 24;
    sumRow.getCell(1).value = '汇总 / 均值';
    sumRow.getCell(2).value = `共 ${entries.length.toLocaleString('en-US')} 条活动`;
    if (entries.length > 0) {
      const colOf = (name) => headers.indexOf(name) + 1;
      const setAgg = (name, fn) => {
        const idx = colOf(name);
        if (idx > 0) sumRow.getCell(idx).value = { formula: `${fn}(${excelColumnName(idx)}${dataStartRow}:${excelColumnName(idx)}${lastRow})` };
      };
      setAgg('FBA可售（产品级）', 'AVERAGE');
      setAgg('转运途中数量（产品级）', 'SUM');
      setAgg('日均销量（产品级）', 'AVERAGE');
      setAgg('该活动广告销量', 'SUM');
      setAgg('该活动广告销售额', 'SUM');
      setAgg('该活动广告花费', 'SUM');
      setAgg('该活动展示量', 'SUM');
      setAgg('该活动点击量', 'SUM');
      setAgg('可售天数（产品级）', 'AVERAGE');
      const acosIdx = colOf('该活动ACOS%');
      const roasIdx = colOf('该活动ROAS');
      const ctrIdx = colOf('该活动CTR%');
      const adSalesL = excelColumnName(colOf('该活动广告销售额'));
      const adSpendL = excelColumnName(colOf('该活动广告花费'));
      const imprL = excelColumnName(colOf('该活动展示量'));
      const clicksL = excelColumnName(colOf('该活动点击量'));
      if (acosIdx > 0) sumRow.getCell(acosIdx).value = { formula: `IFERROR(${adSpendL}${sumRowIdx}/${adSalesL}${sumRowIdx}*100,0)` };
      if (roasIdx > 0) sumRow.getCell(roasIdx).value = { formula: `IFERROR(${adSalesL}${sumRowIdx}/${adSpendL}${sumRowIdx},0)` };
      if (ctrIdx > 0) sumRow.getCell(ctrIdx).value = { formula: `IFERROR(${clicksL}${sumRowIdx}/${imprL}${sumRowIdx}*100,0)` };
    }
    for (let c = 1; c <= headers.length; c += 1) {
      const cell = sumRow.getCell(c);
      cell.font = { name: 'Microsoft YaHei UI', size: 10, bold: true, color: { argb: 'FF1B365D' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = { top: { style: 'thin', color: { argb: theme.navy } }, bottom: { style: 'medium', color: { argb: theme.navy } } };
      const header = headers[c - 1] || '';
      const nf = getDetailNumFmt(c, header);
      if (nf && c >= 8) cell.numFmt = nf;
    }
    return sumRowIdx + 1;
  };

  // Sheet 1: TOL (全量活动明细，按参考 Sheet1 样式与颜色生成，移除多余的原始 Sheet)
  const tolNextRow = populateGroupedDetailSection(tolSheet, 1, focusEntries, '库存状态（产品级）');
  const tolSumRow = tolNextRow - 1;
  const tolColWidths = [14, 29, 27, 28, 18, 31, 20, 14, 15, 15, 14, 13, 13, 10, 13, 13, 13, 13, 13, 13, 13, 13, 13, 14, 13, 13, 11, 10, 12, 10, 13, 12, 14, 23, 14, 13, 13, 12, 10, 13, 12];
  tolSheet.columns = headers.map((header, idx) => ({ width: tolColWidths[idx] || getColumnWidth(header, tolSheet.name) }));
  tolSheet.autoFilter = { from: 'A2', to: `${excelColumnName(headers.length)}2` };
  tolSheet.views = [{ state: 'frozen', xSplit: 7, ySplit: 2, zoomScale: 85, showGridLines: true }];
  tolSheet.properties.tabColor = { argb: 'FF475569' };

  // Sheet 2: 可视化分析 (Modern Executive BI Dashboard + native Excel charts populated via openpyxl)
  visualSheet.properties.tabColor = { argb: 'FF2563EB' };
  for (let r = 1; r <= 72; r += 1) {
    for (let c = 1; c <= 17; c += 1) {
      visualSheet.getRow(r).getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    }
  }
  visualSheet.getCell('A1').value = `${shopName ? `${shopName} · ` : ''}库存与销售可视化分析看板`;
  visualSheet.mergeCells('A1:Q1');
  visualSheet.getRow(1).height = 40;
  visualSheet.getRow(1).font = { name: 'Microsoft YaHei UI', size: 15, bold: true, color: { argb: theme.white } };
  visualSheet.getRow(1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  visualSheet.getCell('A2').value = `导出时间：${exportTime}   |   统计周期：${result.dataDays || 0} 天   |   唯一商品：${uniqueProducts.length.toLocaleString('zh-CN')}   |   广告活动行：${focusEntries.length.toLocaleString('zh-CN')}   |   覆盖机型：${sortedModelGroups.length}   |   覆盖颜色：${sortedColorGroups.length}`;
  visualSheet.mergeCells('A2:Q2');
  visualSheet.getRow(2).height = 24;
  visualSheet.getRow(2).font = { name: 'Microsoft YaHei UI', size: 9.5, color: { argb: 'FF475569' } };
  visualSheet.getRow(2).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  for (let c = 1; c <= 17; c += 1) {
    visualSheet.getRow(1).getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    visualSheet.getRow(2).getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.white } };
    visualSheet.getRow(2).getCell(c).border = { bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
  }
  visualSheet.getRow(3).height = 10;
  visualSheet.getRow(4).height = 23;
  visualSheet.getRow(5).height = 38;
  visualSheet.getRow(6).height = 20;
  visualSheet.getRow(7).height = 12;
  const mSumRow = Math.max(6, 5 + sortedModelGroups.length + (sortedModelGroups.length > 0 ? 1 : 0));
  const kpiCards = [
    { cols: ['A', 'B'], title: `${result.dataDays || 30}天总销量`, formula: `机型销量汇总!F${mSumRow}`, caption: '商品去重总销量', fill: 'FF1E3A8A', fmt: '#,##0' },
    { cols: ['D', 'E'], title: `${result.dataDays || 30}天总销售额`, formula: `机型销量汇总!M${mSumRow}`, caption: '商品去重总销售额', fill: 'FF2563EB', fmt: '$#,##0.00' },
    { cols: ['G', 'H'], title: '广告总花费', formula: `机型销量汇总!Q${mSumRow}`, caption: '全店活动累计花费', fill: 'FF0D9488', fmt: '$#,##0.00' },
    { cols: ['J', 'K'], title: '整体广告 ACOS', formula: `IFERROR(机型销量汇总!Q${mSumRow}/TOL!Y${tolSumRow},0)`, caption: '广告花费 ÷ 广告销售额', fill: 'FF334155', fmt: '0.0%' },
    { cols: ['M', 'N'], title: '含在途覆盖天数', formula: `IFERROR((机型销量汇总!T${mSumRow}+机型销量汇总!U${mSumRow}+机型销量汇总!V${mSumRow})/机型销量汇总!L${mSumRow},0)`, capFormula: `"总可供货 "&TEXT(机型销量汇总!T${mSumRow}+机型销量汇总!U${mSumRow}+机型销量汇总!V${mSumRow},"#,##0")`, fill: 'FF0284C7', fmt: '#,##0.0" 天"' },
    { cols: ['P', 'Q'], title: '断货风险 SKU', formula: `机型销量汇总!X${mSumRow}`, capFormula: `"补货预警 "&机型销量汇总!Y${mSumRow}&" · 总SKU "&机型销量汇总!B${mSumRow}`, fill: 'FFDC2626', fmt: '#,##0' },
  ];
  for (const card of kpiCards) {
    const [c1, c2] = card.cols;
    visualSheet.mergeCells(`${c1}4:${c2}4`);
    visualSheet.mergeCells(`${c1}5:${c2}5`);
    visualSheet.mergeCells(`${c1}6:${c2}6`);
    const titleCell = visualSheet.getCell(`${c1}4`);
    titleCell.value = card.title;
    titleCell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: theme.white } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: card.fill } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
    const valCell = visualSheet.getCell(`${c1}5`);
    valCell.value = { formula: card.formula };
    valCell.font = { name: 'Microsoft YaHei UI', size: 17, bold: true, color: { argb: card.fill } };
    valCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.white } };
    valCell.alignment = { vertical: 'middle', horizontal: 'center' };
    valCell.numFmt = card.fmt;
    valCell.border = { left: { style: 'thin', color: { argb: 'FFE2E8F0' } }, right: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
    const capCell = visualSheet.getCell(`${c1}6`);
    capCell.value = card.capFormula ? { formula: card.capFormula } : card.caption;
    capCell.font = { name: 'Microsoft YaHei UI', size: 8.5, color: { argb: 'FF64748B' } };
    capCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.white } };
    capCell.alignment = { vertical: 'middle', horizontal: 'center' };
    capCell.border = { left: { style: 'thin', color: { argb: 'FFE2E8F0' } }, right: { style: 'thin', color: { argb: 'FFE2E8F0' } }, bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
  }
  const addVisualSectionHeader = (rowIdx, titleText, accentColor = 'FF1E40AF') => {
    visualSheet.mergeCells(rowIdx, 1, rowIdx, 17);
    const row = visualSheet.getRow(rowIdx);
    row.height = 26;
    const cell = row.getCell(1);
    cell.value = titleText;
    cell.font = { name: 'Microsoft YaHei UI', size: 11, bold: true, color: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (let c = 1; c <= 17; c += 1) {
      row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: theme.white } };
      row.getCell(c).border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'medium', color: { argb: accentColor } },
      };
    }
  };
  addVisualSectionHeader(8, `一、Top 15 核心机型销量与销售额排行（按${result.dataDays || 30}天总销量排序）`, 'FF1E40AF');
  addVisualSectionHeader(29, '二、Top 15 机型流量结构与库存健康度', 'FF0D9488');
  addVisualSectionHeader(50, '三、全量颜色销量分布与占比分析', 'FF7C3AED');
  visualSheet.columns = Array.from({ length: 17 }, (_, idx) => ({ width: idx % 3 === 2 ? 2.5 : 13.5 }));
  visualSheet.views = [{ showGridLines: false, zoomScale: 85 }];

  const buildStyledSummarySheet = (sheetName, titleText, subtitleText, sheetHeaders, groupDefs, rowsData, sumHeaders, tabColor = 'FF0D9488') => {
    const ws = wb.addWorksheet(sheetName);
    ws.properties.tabColor = { argb: tabColor };
    const colCount = sheetHeaders.length;
    ws.getCell(1, 1).value = titleText;
    ws.mergeCells(1, 1, 1, colCount);
    const titleRow = ws.getRow(1);
    titleRow.height = 36;
    titleRow.font = { name: 'Microsoft YaHei UI', size: 14.5, bold: true, color: { argb: theme.white } };
    titleRow.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    ws.getCell(2, 1).value = subtitleText;
    ws.mergeCells(2, 1, 2, colCount);
    const subRow = ws.getRow(2);
    subRow.height = 22;
    subRow.font = { name: 'Microsoft YaHei UI', size: 9.5, color: { argb: 'FF475569' } };
    subRow.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    for (let col = 1; col <= colCount; col += 1) {
      titleRow.getCell(col).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      subRow.getCell(col).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      subRow.getCell(col).border = { bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
    }
    ws.getRow(3).height = 8;

    const headerWhiteBorder = {
      top: { style: 'thin', color: { argb: theme.white } },
      bottom: { style: 'medium', color: { argb: theme.white } },
      left: { style: 'thin', color: { argb: theme.white } },
      right: { style: 'thin', color: { argb: theme.white } },
    };
    const grpRow = ws.getRow(4);
    grpRow.height = 24;
    for (const grp of groupDefs) {
      ws.mergeCells(4, grp.start, 4, grp.end);
      for (let c = grp.start; c <= grp.end; c += 1) {
        const cell = grpRow.getCell(c);
        if (c === grp.start) cell.value = grp.title;
        cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: theme.white } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: grp.fill } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.border = headerWhiteBorder;
      }
    }

    const headerRow = ws.getRow(5);
    headerRow.height = 30;
    headerRow.values = sheetHeaders;
    headerRow.eachCell({ includeEmpty: true }, (cell) => {
      const grp = groupDefs.find((g) => cell.col >= g.start && cell.col <= g.end);
      cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: theme.white } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: grp ? grp.subFill : 'FF1E3A8A' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = headerWhiteBorder;
    });

    const gridBorder = {
      top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    };
    for (let idx = 0; idx < rowsData.length; idx += 1) {
      const rNum = 6 + idx;
      const row = ws.getRow(rNum);
      row.values = rowsData[idx];
      row.height = 22;
      const stripeColor = idx % 2 === 1 ? 'FFF8FAFC' : theme.white;
      row.eachCell({ includeEmpty: true }, (cell) => {
        const header = sheetHeaders[cell.col - 1] || '';
        const isNumeric = typeof cell.value === 'number';
        cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: cell.col === 1, color: { argb: 'FF0F172A' } };
        cell.alignment = { vertical: 'middle', horizontal: cell.col === 1 ? 'left' : isNumeric ? 'right' : 'center' };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: stripeColor } };
        cell.border = gridBorder;
        const nf = getNumberFormat(header, cell.value);
        if (nf && isNumeric) cell.numFmt = nf;
        else if (isNumeric && Number.isInteger(cell.value)) cell.numFmt = '#,##0;[Red]-#,##0;"-"';
        if (header === '断货风险SKU数' && isNumeric && cell.value > 0) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
          cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: 'FF991B1B' } };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        }
        if (header === '补货预警SKU数' && isNumeric && cell.value > 0) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
          cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: 'FF92400E' } };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        }
        if (header === '可供货覆盖天数' && isNumeric && cell.value > 0 && cell.value <= 15) {
          cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: 'FFB91C1C' } };
        }
        if (header === 'ACOS' && isNumeric && cell.value >= 0.6) {
          cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: 'FFB91C1C' } };
        }
        if (header === 'ROAS' && isNumeric && cell.value >= 2.5) {
          cell.font = { name: 'Microsoft YaHei UI', size: 9.5, bold: true, color: { argb: 'FF15803D' } };
        }
      });
    }

    if (rowsData.length > 0) {
      const dataEndRow = 5 + rowsData.length;
      const sumRowIdx = dataEndRow + 1;
      const sumRow = ws.getRow(sumRowIdx);
      sumRow.height = 25;
      sumRow.getCell(1).value = '汇总';
      for (const hName of sumHeaders) {
        const cIdx = sheetHeaders.indexOf(hName) + 1;
        if (cIdx > 0) {
          const colL = excelColumnName(cIdx);
          sumRow.getCell(cIdx).value = { formula: `SUM(${colL}6:${colL}${dataEndRow})` };
        }
      }
      for (let c = 1; c <= colCount; c += 1) {
        const cell = sumRow.getCell(c);
        cell.font = { name: 'Microsoft YaHei UI', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.alignment = { vertical: 'middle', horizontal: c === 1 ? 'center' : 'right' };
        cell.border = { top: { style: 'thin', color: { argb: 'FF1E3A8A' } }, bottom: { style: 'medium', color: { argb: 'FF1E3A8A' } }, left: { style: 'thin', color: { argb: 'FFCBD5E1' } }, right: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
        const hName = sheetHeaders[c - 1] || '';
        const nf = getNumberFormat(hName, 0);
        if (nf && c > 1) cell.numFmt = nf;
        else if (c > 1 && sumHeaders.includes(hName)) cell.numFmt = '#,##0;[Red]-#,##0;"-"';
      }

      let formattingPriority = 1;
      for (const headerName of ['销量占比', '销售额占比']) {
        const shareIndex = sheetHeaders.indexOf(headerName);
        if (shareIndex >= 0) {
          const column = excelColumnName(shareIndex + 1);
          ws.addConditionalFormatting({
            ref: `${column}6:${column}${dataEndRow}`,
            rules: [{ type: 'dataBar', priority: formattingPriority++, color: { argb: 'FF3B82F6' }, cfvo: [{ type: 'min' }, { type: 'max' }] }],
          });
        }
      }
    }

    ws.columns = sheetHeaders.map((header) => ({ width: getColumnWidth(header, sheetName) }));
    ws.autoFilter = { from: 'A5', to: `${excelColumnName(colCount)}5` };
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 5, zoomScale: 85, showGridLines: true }];
    return ws;
  };

  // Sheet 3: 机型销量汇总
  const modelHeaders = ['机型', '唯一SKU数', '商品组合数', 'ASIN数', '颜色数', '总销量', '销量占比', '昨日销量', '7天销量', '30天销量', '90天销量', '动态日均销量', '总销售额', '销售额占比', '自然销量估算', '广告销量', '广告花费', 'ACOS', 'ROAS', 'FBA可售', 'FBA在途', '采购在途', '可供货覆盖天数', '断货风险SKU数', '补货预警SKU数'];
  const modelGroupDefs = [
    { start: 1, end: 5, title: '机型与SKU覆盖', fill: 'FF0F172A', subFill: 'FF1E293B' },
    { start: 6, end: 14, title: '全周期销量与销售额', fill: 'FF1E3A8A', subFill: 'FF2563EB' },
    { start: 15, end: 19, title: '广告投放与效率', fill: 'FF0F766E', subFill: 'FF0D9488' },
    { start: 20, end: 25, title: '库存水位与断货预警', fill: 'FF9A3412', subFill: 'FFB45309' },
  ];
  const modelRowsData = sortedModelGroups.map((row) => {
    const cover = row.avgDailySales > 0 ? (row.fbaAvailable + row.fbaInTransit + row.procurementInTransit) / row.avgDailySales : 0;
    return [row.model, row.skus.size, row.products, row.asins.size, row.colors.size, row.sales, uniqueTotals.totalSales ? row.sales / uniqueTotals.totalSales : 0,
      row.yesterdaySales, row.sales7d, row.sales30d, row.sales90d, row.avgDailySales, row.revenue,
      uniqueTotals.totalRevenue ? row.revenue / uniqueTotals.totalRevenue : 0, row.naturalSales, row.adSales, row.spend,
      row.adRevenue ? row.spend / row.adRevenue : 0, row.spend ? row.adRevenue / row.spend : 0,
      row.fbaAvailable, row.fbaInTransit, row.procurementInTransit, cover, row.dangerCount, row.warningCount];
  });
  buildStyledSummarySheet(
    '机型销量汇总',
    `${shopName ? `${shopName} · ` : ''}库存销售分析 · 机型销量汇总`,
    `${workbookSubtitle}  ·  ${sheetNotes['机型销售统计']}`,
    modelHeaders,
    modelGroupDefs,
    modelRowsData,
    ['唯一SKU数', '商品组合数', 'ASIN数', '总销量', '销量占比', '昨日销量', '7天销量', '30天销量', '90天销量', '动态日均销量', '总销售额', '销售额占比', '自然销量估算', '广告销量', '广告花费', 'FBA可售', 'FBA在途', '采购在途', '断货风险SKU数', '补货预警SKU数'],
    'FF0D9488',
  );

  // Sheet 4: 颜色销量汇总
  const colorHeaders = ['颜色', '唯一SKU数', '商品组合数', 'ASIN数', '总销量', '销量占比', '总销售额', '销售额占比', '广告销量', '自然销量估算', '广告花费', 'ACOS', 'ROAS', '动态日均销量', 'FBA可售', 'FBA在途', '采购在途'];
  const colorGroupDefs = [
    { start: 1, end: 4, title: '颜色与SKU覆盖', fill: 'FF0F172A', subFill: 'FF1E293B' },
    { start: 5, end: 8, title: '销量与销售额表现', fill: 'FF1E3A8A', subFill: 'FF2563EB' },
    { start: 9, end: 13, title: '广告投放与效率', fill: 'FF0F766E', subFill: 'FF0D9488' },
    { start: 14, end: 17, title: '库存水位', fill: 'FF9A3412', subFill: 'FFB45309' },
  ];
  const colorRowsData = sortedColorGroups.map((row) => [
    row.color, row.skus.size, row.products, row.asins.size, row.sales, uniqueTotals.totalSales ? row.sales / uniqueTotals.totalSales : 0,
    row.revenue, uniqueTotals.totalRevenue ? row.revenue / uniqueTotals.totalRevenue : 0,
    row.adSales, row.naturalSales, row.spend, row.adRevenue ? row.spend / row.adRevenue : 0,
    row.spend ? row.adRevenue / row.spend : 0, row.avgDailySales, row.fbaAvailable, row.fbaInTransit, row.procurementInTransit,
  ]);
  buildStyledSummarySheet(
    '颜色销量汇总',
    `${shopName ? `${shopName} · ` : ''}库存销售分析 · 颜色销量汇总`,
    `${workbookSubtitle}  ·  ${sheetNotes['SKU颜色销量分布']}`,
    colorHeaders,
    colorGroupDefs,
    colorRowsData,
    ['唯一SKU数', '商品组合数', 'ASIN数', '总销量', '销量占比', '总销售额', '销售额占比', '广告销量', '自然销量估算', '广告花费', '动态日均销量', 'FBA可售', 'FBA在途', '采购在途'],
    'FF6366F1',
  );

  wb.creator = 'Discover amzn';
  wb.lastModifiedBy = 'Discover amzn';
  wb.subject = '库存、销量、补货与物流分析';
  wb.company = 'Discover amzn';
  await wb.xlsx.writeFile(exportPath);

  const pyScript = `
import sys, openpyxl
from openpyxl.chart import BarChart, DoughnutChart, Reference
from openpyxl.chart.label import DataLabelList
p = sys.argv[1]
wb = openpyxl.load_workbook(p)

def set_clean_labels(ch, show_val=True, show_cat=False, show_pct=False, leader_lines=False):
    dl = DataLabelList()
    dl.showVal = show_val
    dl.showCatName = show_cat
    dl.showPercent = show_pct
    dl.showSerName = False
    dl.showLegendKey = False
    dl.showLeaderLines = leader_lines
    ch.dataLabels = dl

def style_bar(ch, colors, legend_pos=None, horizontal=False):
    ch.type = 'bar' if horizontal else 'col'
    ch.style = 2
    ch.x_axis.delete = False
    ch.y_axis.delete = False
    ch.x_axis.tickLblPos = 'low'
    if horizontal:
        ch.y_axis.crosses = 'min'
        ch.x_axis.scaling.orientation = 'maxMin'
    if legend_pos:
        ch.legend.position = legend_pos
    else:
        ch.legend = None
    for idx, s in enumerate(ch.series):
        if idx < len(colors):
            s.graphicalProperties.solidFill = colors[idx]
            s.graphicalProperties.line.solidFill = colors[idx]

if '可视化分析' in wb.sheetnames:
    vws = wb['可视化分析']
    if '机型销量汇总' in wb.sheetnames:
        mws = wb['机型销量汇总']
        max_r = min(20, mws.max_row - 1)
        if max_r >= 6:
            ch1 = BarChart()
            ch1.title = 'Top 15 机型 · ${result.dataDays || 30}天总销量排行'
            ch1.add_data(Reference(mws, min_col=6, min_row=5, max_row=max_r), titles_from_data=True)
            ch1.set_categories(Reference(mws, min_col=1, min_row=6, max_row=max_r))
            style_bar(ch1, ['1E3A8A'], horizontal=True)
            set_clean_labels(ch1, show_val=True)
            ch1.width = 17.5
            ch1.height = 9.0
            vws.add_chart(ch1, 'A10')

            ch2 = BarChart()
            ch2.title = 'Top 15 机型 · ${result.dataDays || 30}天总销售额排行 (USD)'
            ch2.add_data(Reference(mws, min_col=13, min_row=5, max_row=max_r), titles_from_data=True)
            ch2.set_categories(Reference(mws, min_col=1, min_row=6, max_row=max_r))
            style_bar(ch2, ['2563EB'], horizontal=True)
            set_clean_labels(ch2, show_val=True)
            ch2.width = 17.5
            ch2.height = 9.0
            vws.add_chart(ch2, 'J10')

            ch3 = BarChart()
            ch3.grouping = 'stacked'
            ch3.overlap = 100
            ch3.title = 'Top 15 机型 · 自然销量 vs 广告销量结构'
            ch3.add_data(Reference(mws, min_col=15, min_row=5, max_row=max_r), titles_from_data=True)
            ch3.add_data(Reference(mws, min_col=16, min_row=5, max_row=max_r), titles_from_data=True)
            ch3.set_categories(Reference(mws, min_col=1, min_row=6, max_row=max_r))
            style_bar(ch3, ['0D9488', '3B82F6'], legend_pos='b', horizontal=True)
            set_clean_labels(ch3, show_val=True)
            ch3.width = 17.5
            ch3.height = 9.0
            vws.add_chart(ch3, 'A31')

            ch4 = BarChart()
            ch4.grouping = 'stacked'
            ch4.overlap = 100
            ch4.title = 'Top 15 机型 · 库存分布（FBA可售 / FBA在途 / 采购在途）'
            ch4.add_data(Reference(mws, min_col=20, min_row=5, max_row=max_r), titles_from_data=True)
            ch4.add_data(Reference(mws, min_col=21, min_row=5, max_row=max_r), titles_from_data=True)
            ch4.add_data(Reference(mws, min_col=22, min_row=5, max_row=max_r), titles_from_data=True)
            ch4.set_categories(Reference(mws, min_col=1, min_row=6, max_row=max_r))
            style_bar(ch4, ['1E3A8A', '0284C7', 'F59E0B'], legend_pos='b', horizontal=True)
            set_clean_labels(ch4, show_val=True)
            ch4.width = 17.5
            ch4.height = 9.0
            vws.add_chart(ch4, 'J31')
    if '颜色销量汇总' in wb.sheetnames:
        cws = wb['颜色销量汇总']
        max_r = cws.max_row - 1
        c_cnt = max(1, max_r - 5)
        if max_r >= 6:
            ch5 = BarChart()
            ch5.title = '各颜色 ${result.dataDays || 30}天总销量分布'
            ch5.add_data(Reference(cws, min_col=5, min_row=5, max_row=max_r), titles_from_data=True)
            ch5.set_categories(Reference(cws, min_col=1, min_row=6, max_row=max_r))
            style_bar(ch5, ['0D9488'], horizontal=False)
            set_clean_labels(ch5, show_val=True)
            ch5.width = 17.5
            ch5.height = 9.0
            vws.add_chart(ch5, 'A52')

            ch6 = DoughnutChart()
            ch6.style = 2
            ch6.holeSize = 55
            ch6.title = '各颜色销量占比分布'
            ch6.add_data(Reference(cws, min_col=5, min_row=5, max_row=max_r), titles_from_data=True)
            ch6.set_categories(Reference(cws, min_col=1, min_row=6, max_row=max_r))
            ch6.legend.position = 'r'
            set_clean_labels(ch6, show_val=False, show_cat=True, show_pct=True, leader_lines=True)
            ch6.width = 17.5
            ch6.height = 9.0
            vws.add_chart(ch6, 'J52')
wb.save(p)
`.trim();
  const pyCandidates = [
    process.env.PYTHON,
    'C:\\Users\\admin\\AppData\\Local\\Programs\\Python\\Python312\\python.exe',
    'python',
  ].filter(Boolean);
  for (const pyBin of pyCandidates) {
    try {
      execFileSync(pyBin, ['-c', pyScript, exportPath], { stdio: 'ignore', timeout: 15000 });
      break;
    } catch {
      // try next python executable or keep ExcelJS output
    }
  }
  return exportPath;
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
  const abcProducts = new Map();
  for (const row of records) {
    const parts = [row.site, row.shop, row.asin, row.msku, row.sku].map((value) => String(value || '').trim());
    const identity = parts.some(Boolean) ? parts.join('\u001f') : `record:${row.key}`;
    if (!abcProducts.has(identity)) abcProducts.set(identity, numberValue(row.totalSales));
  }
  const sortedAbcProducts = [...abcProducts.entries()].sort((a, b) => b[1] - a[1]);
  const cumulativeMetric = sortedAbcProducts.reduce((sum, [, salesValue]) => sum + salesValue, 0);
  const abcByProduct = new Map();
  let cumulative = 0;
  for (const [identity, salesValue] of sortedAbcProducts) {
    cumulative += salesValue;
    const share = cumulativeMetric > 0 ? cumulative / cumulativeMetric : 1;
    abcByProduct.set(identity, share <= 0.7 ? 'A' : share <= 0.9 ? 'B' : 'C');
  }
  for (const row of records) {
    const parts = [row.site, row.shop, row.asin, row.msku, row.sku].map((value) => String(value || '').trim());
    const identity = parts.some(Boolean) ? parts.join('\u001f') : `record:${row.key}`;
    row.abc = abcByProduct.get(identity) || 'C';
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
  const restockStatusByProduct = new Map();
  for (const row of records) {
    const parts = [row.site, row.shop, row.asin, row.msku, row.sku].map((value) => String(value || '').trim());
    const identity = parts.some(Boolean) ? parts.join('\u001f') : `record:${row.key || restockStatusByProduct.size}`;
    if (!restockStatusByProduct.has(identity)) restockStatusByProduct.set(identity, row.restockMatchStatus);
  }
  const uniqueRestockStatuses = [...restockStatusByProduct.values()];
  const restockMatchSummary = restockSource ? {
    sourceRows: restockSource.sourceRows,
    uniqueSkus: restockSource.uniqueSkuCount,
    duplicateSkus: restockSource.duplicateSkuCount,
    matchedRows: uniqueRestockStatuses.filter((status) => status === 'matched').length,
    unmatchedRows: uniqueRestockStatuses.filter((status) => status === 'unmatched').length,
    ambiguousRows: uniqueRestockStatuses.filter((status) => status === 'ambiguous').length,
    resultRows: summary.total,
  } : null;
  summary.restockMatch = restockMatchSummary;
  const result = {
    fileName: sourceNames.sales,
    sourceType: sales.type,
    sheetName: sales.type === 'saihu' ? '销量 / 销售额 / 订单量' : '通用报表',
    extraSources: [sourceNames.fba && 'FBA:' + sourceNames.fba, sourceNames.restock && '补货建议:' + sourceNames.restock, sourceNames.adYesterday && '广告昨天:' + sourceNames.adYesterday, sourceNames.ad30d && '广告30天:' + sourceNames.ad30d, sourceNames.shipments && '货件:' + sourceNames.shipments].filter(Boolean),
    totalSkus: summary.total,
    totalAvail: summary.totalFbaAvailable,
    totalTransit: summary.totalFbaInTransit,
    totalSales: summary.totalSales,
    totalAdSpend: Math.round(summary.totalAdSpend * 100) / 100,
    riskCounts: { 断货高危: summary.dangerCount, 补货预警: summary.warningCount, 健康: summary.safeCount, 库龄积压: 0, 无动销积压: summary.noSalesCount },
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
