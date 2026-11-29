import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = 'ui://xydc-asin-analyzer/app.html';
const APP_HTML_PATH = path.join(__dirname, 'dist', 'app.html');
const STORE_ID = process.env.DISCOVER_STORE_ID || 'default';
const SHARED_DATA_DIR = path.join(__dirname, 'data');
const CACHE_DIR = process.env.DISCOVER_STORE_DATA_DIR || SHARED_DATA_DIR;
const CACHE_FILE = path.join(CACHE_DIR, 'asin_cache.json');
const SUPPLEMENT_FILE = path.join(CACHE_DIR, 'asin_supplements.json');
const TOOLS_METADATA_FILE = path.join(SHARED_DATA_DIR, 'tools_metadata.json');

const XYDC_ENDPOINT = 'https://mcp.xydc.com/mcp';
const XYDC_TOKEN = process.env.XYDC_TOKEN || '';

if (!fs.existsSync(CACHE_DIR)) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function loadCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    }
  } catch (err) {
    console.error('Error loading cache:', err);
  }
  return { history: [], asins: {} };
}

function saveCache(cache) {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2), 'utf8');
  } catch (err) {
    console.error('Error saving cache:', err);
  }
}

let localCache = loadCache();

function loadSupplements() {
  try {
    if (fs.existsSync(SUPPLEMENT_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SUPPLEMENT_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.records && typeof parsed.records === 'object') return parsed;
    }
  } catch (err) {
    console.error('Error loading ASIN supplements:', err);
  }
  return { version: 1, records: {} };
}

function saveSupplements(supplements) {
  const tempFile = `${SUPPLEMENT_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(supplements, null, 2), 'utf8');
  fs.renameSync(tempFile, SUPPLEMENT_FILE);
}

const SUPPLEMENT_FIELD_LIMITS = {
  brand: 200,
  title: 500,
  price: 40,
  stars: 20,
  ratings: 30,
  bsr: 80,
  category: 300,
  productFacts: 5000,
  notes: 5000,
  sourceUrl: 2048,
};

function supplementKey(asin, country) {
  return `${String(country).toUpperCase()}_${String(asin).toUpperCase()}`;
}

function cleanSupplementFields(fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('补录字段格式无效。');
  const cleaned = {};
  for (const [field, limit] of Object.entries(SUPPLEMENT_FIELD_LIMITS)) {
    if (!Object.prototype.hasOwnProperty.call(fields, field)) continue;
    const value = String(fields[field] ?? '').trim();
    if (value.length > limit) throw new Error(`${field} 最多填写 ${limit} 个字符。`);
    if (field === 'sourceUrl' && value) {
      let parsed;
      try { parsed = new URL(value); } catch { throw new Error('来源链接格式无效，请填写 http 或 https 地址。'); }
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('来源链接只允许 http 或 https 地址。');
    }
    cleaned[field] = value;
  }
  return cleaned;
}

function getAsinSupplement(asin, country) {
  const supplements = loadSupplements();
  return supplements.records[supplementKey(asin, country)] || null;
}

function putAsinSupplement(asin, country, fields) {
  const supplements = loadSupplements();
  const key = supplementKey(asin, country);
  const existing = supplements.records[key] || {};
  const record = {
    asin: String(asin).toUpperCase(),
    country: String(country).toUpperCase(),
    createdAt: existing.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    source: 'manual',
    fields: { ...(existing.fields || {}), ...cleanSupplementFields(fields) },
  };
  supplements.records[key] = record;
  saveSupplements(supplements);
  return record;
}

let toolsCatalog = [];
try {
  if (fs.existsSync(TOOLS_METADATA_FILE)) {
    toolsCatalog = JSON.parse(fs.readFileSync(TOOLS_METADATA_FILE, 'utf8'));
  }
} catch (e) {
  console.error('Failed to load tools metadata:', e);
}

// Low-level call to external Xiyou MCP endpoint
async function callXiyouMcp(toolName, args = {}) {
  if (!XYDC_TOKEN) {
    throw new Error('西柚 MCP 凭证未配置。请在 Discover amzn 根目录 .env 设置 XYDC_TOKEN；由于旧凭证曾出现在公开仓库，请先在西柚后台轮换凭证。');
  }
  const start = Date.now();
  const requestArgs = {
    ...args,
    user_task: args.user_task || `Discover amzn 西柚洞察工具调用: ${toolName}`,
    intent_summary: args.intent_summary || `通过 ${toolName} 查询西柚洞察数据。`,
  };
  const payload = {
    jsonrpc: '2.0',
    id: Date.now() + Math.floor(Math.random() * 1000),
    method: 'tools/call',
    params: {
      name: toolName,
      arguments: requestArgs,
    },
  };

  const resp = await fetch(XYDC_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${XYDC_TOKEN}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45000),
  });

  const duration = Date.now() - start;
  const responseText = await resp.text();
  let json;
  try {
    if (resp.headers.get('content-type')?.includes('text/event-stream')) {
      const dataLines = responseText.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim());
      json = JSON.parse(dataLines[dataLines.length - 1] || 'null');
    } else {
      json = JSON.parse(responseText);
    }
  } catch {
    if (!resp.ok) throw new Error(`Xiyou API HTTP ${resp.status}: ${resp.statusText}`);
    throw new Error(`西柚 MCP 返回了无法解析的响应 (${resp.headers.get('content-type') || 'unknown content type'})`);
  }
  if (!resp.ok) {
    const detail = json?.error?.message || json?.message || json?.detail || resp.statusText;
    throw new Error(`Xiyou API HTTP ${resp.status}: ${detail}`);
  }
  if (!json || typeof json !== 'object') {
    throw new Error('西柚 MCP 未返回 JSON-RPC 结果');
  }
  if (json.error) {
    throw new Error(`Xiyou RPC Error: ${json.error.message || JSON.stringify(json.error)}`);
  }
  if (!json.result) {
    throw new Error('西柚 MCP 响应缺少 result 字段');
  }

  const result = json?.result || {};
  const rawText = (result?.content || []).filter((item) => item.type === 'text').map((item) => item.text).join('\n');
  if (result.isError) {
    throw new Error(rawText || `Xiyou MCP 工具 ${toolName} 执行失败`);
  }
  const costCreditsFromResult = result.cost_credits;
  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }
  if (parsed === null && result.structuredContent !== undefined) parsed = result.structuredContent;
  if (parsed === null && rawText) parsed = rawText;
  if (parsed === null) parsed = result;

  if (parsed && typeof parsed === 'object') {
    const statusCode = Number(parsed.status ?? parsed.statusCode);
    const detail = parsed.data?.message || parsed.data?.errorMessage || parsed.message || parsed.error?.message || parsed.data?.error;
    if ((Number.isFinite(statusCode) && statusCode >= 400) || parsed.success === false || parsed.data?.error === true) {
      throw new Error(typeof detail === 'string' ? detail : `西柚 MCP 工具 ${toolName} 返回错误状态 ${statusCode || '失败'}`);
    }
  }

  return {
    toolName,
    duration,
    costCredits: Number(costCreditsFromResult ?? parsed?.cost_credits ?? 0),
    data: parsed,
  };
}

function unwrapToolPayload(payload) {
  let result = payload;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!result || typeof result !== 'object' || Array.isArray(result) || !Object.prototype.hasOwnProperty.call(result, 'data')) break;
    const wrapperKeys = ['status', 'success', 'cost_credits', 'message', 'code'];
    if (wrapperKeys.some((key) => Object.prototype.hasOwnProperty.call(result, key)) || Object.keys(result).length === 1) {
      result = result.data;
    } else {
      break;
    }
  }
  return result;
}

  const getTrendRows = (value) => {
    if (Array.isArray(value)) return value.flatMap(getTrendRows);
    if (!value || typeof value !== 'object') return [];
    for (const key of ['trends', 'trendData', 'trendList', 'dailyTrends', 'trafficTrends', 'history', 'series', 'items', 'records', 'rows', 'days', 'daily', 'months', 'points', 'periods', 'keywordCounts', 'asins', 'list', 'entities', 'data', 'result']) {
      if (value[key] && typeof value[key] === 'object') {
        const rows = getTrendRows(value[key]);
        if (rows.length) return rows;
      }
    }
    return value.cycleDate?.startDate || value.dateRange?.startDate
      || ['date', 'day', 'month', 'timestamp', 'snapshotDate', 'week', 'startDate', 'weekStartDate', 'startWeek', 'period'].some((key) => value[key] != null) ? [value] : [];
  };
function restoreSnapshot(cached) {
  const restored = { ...cached, fromCache: true };
  const manifest = new Map((cached.toolsExecutionManifest || []).map(item => [item.name, item]));
  for (const [group, field, tool] of [
    ['traffic','weeklyTrends','get_asin_traffic_trends_weekly'],
    ['traffic','monthlyTrends','get_asin_traffic_trends_monthly'],
    ['traffic','dailyTrends','get_asin_traffic_trends'],
    ['keywords','keywordCountTrends','get_asin_keyword_count_trends'],
    ['bsr','bsrTrends','get_asin_bsr_trends'],
    ['sales','orderTrends','get_asin_order_trends'],
    ['product','infoTrends','get_asin_info_trends']
  ]) {
    if (restored[group]?.[field]?.length) continue;
    const raw = manifest.get(tool)?.data;
    if (raw) restored[group] = { ...restored[group], [field]: getTrendRows(unwrapToolPayload(raw)) };
  }
  return restored;
}
// Full 62-Tool Holographic ASIN Penetration Engine
async function aggregateFull62AsinDeepDive(asin, country = 'US', options = {}) {
  const cleanAsin = String(asin || '').trim().toUpperCase();
  const cleanCountry = String(country || 'US').trim().toUpperCase();
  const startTime = Date.now();

  if (!/^[A-Z0-9]{10}$/.test(cleanAsin)) {
    throw new Error('请输入 10 位标准亚马逊 ASIN。');
  }
  if (!/^[A-Z]{2}$/.test(cleanCountry)) {
    throw new Error('站点代码无效，请选择国家站点后重试。');
  }

  const cacheKey = cleanCountry + '_' + cleanAsin + '_full62';
  if (options.forceRefresh === false) {
    const cached = localCache.asins[cacheKey];
    if (cached?.product?.title) return restoreSnapshot(cached);
  }

  const dateString = (offsetDays) => {
    const date = new Date();
    date.setDate(date.getDate() + offsetDays);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const monthString = (offsetMonths) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() + offsetMonths);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  };
  const userTask = options.userTask || ('查询 ASIN ' + cleanAsin + ' 在 ' + cleanCountry + ' 站点的西柚竞品信息');
  const manifestMap = new Map();
  for (const tool of toolsCatalog) {
    const inputArgs = { ...(tool.sampleArgs || {}) };
    const properties = tool.properties || {};
    if (properties.asin || Object.prototype.hasOwnProperty.call(inputArgs, 'asin')) inputArgs.asin = cleanAsin;
    if (properties.asins || Array.isArray(inputArgs.asins)) inputArgs.asins = [cleanAsin];
    if (properties.primaryAsin || Object.prototype.hasOwnProperty.call(inputArgs, 'primaryAsin')) inputArgs.primaryAsin = cleanAsin;
    if (properties.country || Object.prototype.hasOwnProperty.call(inputArgs, 'country')) inputArgs.country = cleanCountry;
    if (properties.start_date && !inputArgs.start_date) inputArgs.start_date = dateString(-14);
    if (properties.end_date && !inputArgs.end_date) inputArgs.end_date = dateString(0);
    if (properties.start_week && !inputArgs.start_week) inputArgs.start_week = dateString(-84);
    if (properties.end_week && !inputArgs.end_week) inputArgs.end_week = dateString(0);
    if (properties.start_month && !inputArgs.start_month) inputArgs.start_month = monthString(-5);
    if (properties.end_month && !inputArgs.end_month) inputArgs.end_month = monthString(0);
    manifestMap.set(tool.name, {
      name: tool.name,
      category: tool.category,
      categoryName: tool.categoryName,
      summary: tool.summary,
      fullDesc: tool.fullDesc,
      status: 'AVAILABLE',
      latency: null,
      costCredits: 0,
      inputArgs,
      data: null,
      error: null,
    });
  }

  const resultMap = {};
  const failures = [];
  const runTool = async (toolName, args, intentSummary) => {
    const item = manifestMap.get(toolName);
    if (item) {
      item.status = 'RUNNING';
      item.inputArgs = { ...args };
    }
    try {
      const response = await callXiyouMcp(toolName, {
        ...args,
        user_task: userTask,
        intent_summary: intentSummary,
      });
      const envelope = response.data;
      const payload = unwrapToolPayload(envelope);
      resultMap[toolName] = payload;
      if (item) {
        const priorCostCredits = item.status === 'SUCCESS' ? Number(item.costCredits) || 0 : 0;
        item.status = 'SUCCESS';
        item.latency = response.duration;
        item.costCredits = priorCostCredits + Number(response.costCredits || envelope?.cost_credits || 0);
        item.data = envelope;
      }
      return payload;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ toolName, message });
      if (item) {
        item.status = 'ERROR';
        item.error = message;
      }
      return null;
    }
  };

  // Quota is free. Confirm access before issuing billable product calls.
  const quotaData = await runTool(
    'get_account_credit_quota',
    {},
    '确认 ASIN 竞品分析开始前的西柚 MCP 可调用状态与额度。',
  );
  if (!quotaData) {
    throw new Error(failures[failures.length - 1]?.message || '西柚 MCP 额度检查失败，未发起商品数据查询。');
  }
  if (quotaData.callable === false || quotaData.accountStatus === 'DISABLED') {
    const reason = Array.isArray(quotaData.restrictions) ? quotaData.restrictions.join('、') : quotaData.accountStatus;
    throw new Error('西柚 MCP 当前不可用：' + (reason || '账户当前不可调用') + '。未发起商品数据查询。');
  }

  const keywordPageSize = 1000;
  const trendEndDate = dateString(0);
  const jobs = [
    {
      name: 'get_asin_bsr',
      args: { asin: cleanAsin, country: cleanCountry },
      intent: '获取该 ASIN 当前 BSR 排名和 Amazon 类目路径。',
    },
    {
      name: 'get_asin_keywords',
      args: { asin: cleanAsin, country: cleanCountry, page: 1, page_size: keywordPageSize },
      intent: '获取该 ASIN 近 7 天流量关键词和自然/广告排名，单页最多返回 ' + keywordPageSize + ' 条，后续按总数补齐。',
    },
    {
      name: 'get_asin_traffic_trends_weekly',
      args: { asin: cleanAsin, country: cleanCountry, start_week: dateString(-84), end_week: trendEndDate },
      intent: '获取最近 12 周的自然与广告流量走势，填充 ASIN 历史流量图。',
    },
    {
      name: 'get_asin_traffic_trends_monthly',
      args: { asin: cleanAsin, country: cleanCountry, start_month: monthString(-11), end_month: monthString(0) },
      intent: '获取最近 12 个月自然与广告流量和展示位置拆分，为长期流量趋势图提供数据。',
    },
    {
      name: 'get_asin_traffic_trends',
      args: { asin: cleanAsin, country: cleanCountry, start_date: dateString(-29), end_date: trendEndDate },
      intent: '获取该 ASIN 最近 30 天每日自然与广告流量，用于生成趋势可视化。',
    },
    {
      name: 'get_asin_bsr_trends',
      args: { asin: cleanAsin, country: cleanCountry, start_date: dateString(-89), end_date: trendEndDate },
      intent: '获取该 ASIN 最近 90 天每日 BSR 排名，用于生成更长周期的类目排名趋势图。',
    },
    {
      name: 'get_asin_order_trends',
      args: { asin: cleanAsin, country: cleanCountry, start_month: monthString(-11), end_month: monthString(0) },
      intent: '获取该 ASIN 最近 12 个月的月订单估算，用于生成销量历史图。',
    },
    {
      name: 'get_asin_info_trends',
      args: { asin: cleanAsin, country: cleanCountry, start_date: dateString(-29), end_date: trendEndDate },
      intent: '获取该 ASIN 最近 30 天价格、评分和促销日趋势，用于生成商品变化图。',
    },
    {
      name: 'get_asin_keyword_count_trends',
      args: { asins: [cleanAsin], country: cleanCountry, start_date: dateString(-29), end_date: trendEndDate },
      intent: '获取最近 30 天关键词收录数量变化，填充 ASIN 关键词覆盖趋势图。',
    },
    {
      name: 'get_asin_info_change_trends',
      args: { asin: cleanAsin, country: cleanCountry, start_date: dateString(-89), end_date: trendEndDate },
      intent: '读取最近 90 天已观测到的标题与主图变化，用于商品历史记录。',
    },
    {
      name: 'get_asin_ad_change_trends',
      args: { asin: cleanAsin, country: cleanCountry, start_date: dateString(-89), end_date: trendEndDate },
      intent: '读取最近 90 天已观测到的新广告活动，用于广告历史记录与覆盖说明。',
    },
    {
      name: 'get_asin_variations',
      args: { asin: cleanAsin, country: cleanCountry },
      intent: '获取该 ASIN 的父体、子体和变体属性。',
    },
    {
      name: 'get_parent_asin_keywords',
      args: { asin: cleanAsin, country: cleanCountry, page: 1, page_size: 100, sort_field: 'traffic', sort_order: 'desc' },
      intent: '获取父体前 100 个流量关键词及其子体排名、流量和搜索需求，用于构建父体关键词报告。',
    },
    {
      name: 'get_parent_asin_ad_overview',
      args: { asin: cleanAsin, country: cleanCountry },
      intent: '获取该 ASIN 所属父体近 7 天广告规模、投放变体和关键词概况。',
    },
    {
      name: 'get_parent_asin_traffic_trends',
      args: { asin: cleanAsin, country: cleanCountry, breakdowns: ['variation', 'campaign', 'keyword_tier'], cycleFilter: { period: 'last30days' } },
      intent: '获取父体最近 30 天的自然与广告流量趋势及变体拆分，用于报告趋势图。',
    },
    {
      name: 'get_parent_asin_ad_campaigns',
      args: { asin: cleanAsin, country: cleanCountry, page: 1, page_size: 20, cycleFilter: { period: 'last30days' } },
      intent: '获取该 ASIN 所属父体近 30 天广告活动清单，为活动与展示类型可视化提供范围数据。',
    },
  ];

  let nextJob = 0;
  const workerCount = Math.min(4, jobs.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextJob < jobs.length) {
      const job = jobs[nextJob++];
      await runTool(job.name, job.args, job.intent);
    }
  }));

  const firstKeywordPayload = resultMap.get_asin_keywords || {};
  const firstKeywordList = Array.isArray(firstKeywordPayload.list) ? firstKeywordPayload.list : [];
  const keywordTotalFromResponse = Number(firstKeywordPayload.total ?? firstKeywordPayload.searchTermCount ?? firstKeywordList.length);
  const keywordPageCount = Number.isFinite(keywordTotalFromResponse)
    ? Math.min(10, Math.max(1, Math.ceil(keywordTotalFromResponse / keywordPageSize)))
    : 1;
  const completeKeywordList = [...firstKeywordList];
  for (let page = 2; page <= keywordPageCount; page += 1) {
    const pageData = await runTool(
      'get_asin_keywords',
      { asin: cleanAsin, country: cleanCountry, page, page_size: keywordPageSize, sort_field: 'traffic', sort_order: 'desc' },
      `补齐该 ASIN 近 7 天关键词第 ${page} 页，用于呈现完整关键词覆盖与排名分布。`,
    );
    const pageList = Array.isArray(pageData?.list) ? pageData.list : [];
    if (!pageList.length) break;
    completeKeywordList.push(...pageList);
  }
  if (completeKeywordList.length > firstKeywordList.length) {
    const uniqueKeywords = [...new Map(completeKeywordList.map((item) => [String(item.searchTerm || item.keyword || '').trim().toLowerCase(), item])).values()];
    resultMap.get_asin_keywords = { ...firstKeywordPayload, list: uniqueKeywords };
  }

  const campaignSnapshot = Array.isArray(resultMap.get_parent_asin_ad_campaigns?.campaigns)
    ? resultMap.get_parent_asin_ad_campaigns.campaigns : [];
  const chartCampaigns = campaignSnapshot.slice(0, 3)
    .map((campaign) => ({ id: campaign.id, type: campaign.type }))
    .filter((campaign) => campaign.id && ['sp', 'sb', 'sbv'].includes(String(campaign.type || '').toLowerCase()));
  if (chartCampaigns.length) {
    await runTool(
      'get_parent_asin_ad_campaign_trends',
      { asin: cleanAsin, country: cleanCountry, campaigns: chartCampaigns, cycleFilter: { period: 'last30days' } },
      '获取父体流量贡献最高的前三个广告活动近 30 天日趋势，用于展示活动级流量变化。',
    );
  }

  const getList = (value) => {
    const queue = [value];
    const visited = new Set();
    while (queue.length) {
      const current = queue.shift();
      if (!current || typeof current !== 'object' || visited.has(current)) continue;
      visited.add(current);
      if (Array.isArray(current)) return current;
      for (const key of ['entities', 'list', 'items', 'records', 'campaigns', 'keywords']) {
        if (Array.isArray(current[key])) return current[key];
      }
      for (const key of ['data', 'result', 'payload']) {
        if (current[key] && typeof current[key] === 'object') queue.push(current[key]);
      }
    }
    return [];
  };
  const variationsData = resultMap.get_asin_variations || {};
  const rawChildren = variationsData.childAsins || variationsData.children || [];
  const childAsins = [...new Set(getList(rawChildren)
    .map((child) => typeof child === 'string' ? child : child?.asin)
    .filter((childAsin) => /^[A-Z0-9]{10}$/i.test(String(childAsin || '')))
    .map((childAsin) => String(childAsin).toUpperCase()))];
  if (!childAsins.includes(cleanAsin)) childAsins.unshift(cleanAsin);
  const variantDetailLimit = 100;
  const queriedChildAsins = childAsins.slice(0, variantDetailLimit);
  const unqueriedChildAsins = childAsins.slice(variantDetailLimit);
  const childBatchJobs = [
    {
      name: 'get_asin_info',
      args: { asins: queriedChildAsins, country: cleanCountry },
      intent: '批量获取父体子 ASIN 的商品标题、价格和详情，补全子体明细表。',
    },
    {
      name: 'get_asin_orders_last_30_days',
      args: { asins: queriedChildAsins, country: cleanCountry },
      intent: '批量获取父体各子 ASIN 近 30 天订单量，补全子体销量列。',
    },
    {
      name: 'get_asin_traffic',
      args: { asins: queriedChildAsins, country: cleanCountry },
      intent: '批量获取父体各子 ASIN 近 7 天自然与广告流量，计算父体贡献和子体占比。',
    },
  ];
  await Promise.all(childBatchJobs.map((job) => runTool(job.name, job.args, job.intent)));

  const infoPayload = resultMap.get_asin_info;
  const infoList = getList(infoPayload);
  const productInfo = infoList.find((item) => String(item.asin || '').toUpperCase() === cleanAsin) || infoPayload?.product || {};
  const ordersPayload = resultMap.get_asin_orders_last_30_days;
  const orderList = getList(ordersPayload);
  const ordersData = orderList.find((item) => String(item.asin || '').toUpperCase() === cleanAsin) || ordersPayload?.product || {};
  const trafficPayload = resultMap.get_asin_traffic;
  const trafficList = getList(trafficPayload);
  const trafficData = trafficList.find((item) => String(item.asin || '').toUpperCase() === cleanAsin) || trafficPayload?.product || {};
  const bsrData = resultMap.get_asin_bsr || {};
  const keywordsPayload = resultMap.get_asin_keywords || {};
  const keywordsList = getList(keywordsPayload);
  const weeklyTrafficTrends = getTrendRows(resultMap.get_asin_traffic_trends_weekly);
  const monthlyTrafficTrends = getTrendRows(resultMap.get_asin_traffic_trends_monthly);
  const dailyTrafficTrends = getTrendRows(resultMap.get_asin_traffic_trends);
  const bsrTrends = getTrendRows(resultMap.get_asin_bsr_trends);
  const orderTrends = getTrendRows(resultMap.get_asin_order_trends);
  const infoTrends = getTrendRows(resultMap.get_asin_info_trends);
  const keywordCountTrends = getTrendRows(resultMap.get_asin_keyword_count_trends);
  const infoChangeData = resultMap.get_asin_info_change_trends || {};
  const adChangeData = resultMap.get_asin_ad_change_trends || {};
  const infoChanges = Array.isArray(infoChangeData.trends) ? infoChangeData.trends : [];
  const adChanges = Array.isArray(adChangeData.trends) ? adChangeData.trends : [];
  const parentKeywordsPayload = resultMap.get_parent_asin_keywords;
  const parentKeywordList = getList(parentKeywordsPayload);
  const parentKeywordTerms = [...new Set(parentKeywordList.map((item) => String(item.searchTerm || item.keyword || '').trim()).filter(Boolean))].slice(0, 100);
  if (parentKeywordTerms.length) {
    await runTool(
      'get_keyword_info',
      { keywords: parentKeywordTerms, country: cleanCountry },
      '补充父体核心词的 ABA 周搜索量与关键词市场指标，完成核心词表的搜索需求列。',
    );
  }
  const keywordInfoList = getList(resultMap.get_keyword_info);
  const keywordInfoByTerm = new Map(keywordInfoList.map((item) => [String(item.searchTerm || item.keyword || '').trim().toLowerCase(), item]));
  const adOverviewData = resultMap.get_parent_asin_ad_overview || {};
  const adCampaignsData = resultMap.get_parent_asin_ad_campaigns || {};
  const adCampaignsList = getList(adCampaignsData);
  const adCampaignTrendsData = resultMap.get_parent_asin_ad_campaign_trends || {};
  const parentTrafficTrends = getTrendRows(resultMap.get_parent_asin_traffic_trends);

  const numberOrNull = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };
  const infoByAsin = new Map(infoList.map((item) => [String(item.asin || '').toUpperCase(), item]));
  const ordersByAsin = new Map(orderList.map((item) => [String(item.asin || '').toUpperCase(), item]));
  const trafficByAsin = new Map(trafficList.map((item) => [String(item.asin || '').toUpperCase(), item]));
  const variationRows = getList(variationsData.variationDistribution || variationsData.variationAttributes);
  const variationByAsin = new Map(variationRows
    .filter((item) => item?.asin)
    .map((item) => [String(item.asin).toUpperCase(), item]));
  const variantRows = queriedChildAsins.map((childAsin) => {
    const info = infoByAsin.get(childAsin) || null;
    const order = ordersByAsin.get(childAsin) || null;
    const traffic = trafficByAsin.get(childAsin) || null;
    const listedChild = getList(rawChildren).find((item) => String(typeof item === 'string' ? item : item?.asin || '').toUpperCase() === childAsin);
    const distribution = variationByAsin.get(childAsin) || {};
    const attributes = Array.isArray(distribution.attributes)
      ? Object.fromEntries(distribution.attributes.filter((item) => item?.dimension).map((item) => [item.dimension, item.value]))
      : {};
    const dimensions = (typeof listedChild === 'object' && listedChild?.dimensions)
      || (typeof listedChild === 'object' && listedChild?.variationAttributes)
      || distribution.dimensions
      || attributes;
    const organic = numberOrNull(traffic?.organicTraffic ?? traffic?.organic ?? traffic?.naturalTraffic);
    const advertising = numberOrNull(traffic?.advertisingTraffic ?? traffic?.adTraffic ?? traffic?.advertising);
    const total = numberOrNull(traffic?.totalTraffic ?? traffic?.total)
      ?? (organic !== null && advertising !== null ? organic + advertising : null);
    const rawOrders = order?.orders ?? order?.last30daysOrders ?? order?.ordersLast30d ?? null;
    const dataGaps = [];
    if (!info || (!info.title && info.price == null && !info.brand)) dataGaps.push('商品信息');
    if (!traffic || total === null) dataGaps.push('7天流量');
    if (!order || rawOrders === null || rawOrders === '') dataGaps.push('30天订单');
    return {
      asin: childAsin,
      title: info?.title || '',
      dimensions,
      color: dimensions.color || dimensions.Color || dimensions.颜色 || Object.values(dimensions).filter(Boolean).join(' / ') || '',
      price: numberOrNull(info?.price ?? (typeof listedChild === 'object' ? listedChild?.price : null)),
      totalTraffic: total,
      organicTraffic: organic,
      adTraffic: advertising,
      last30dOrders: rawOrders,
      hasInfo: Boolean(info && (info.title || info.price != null || info.brand)),
      hasTraffic: Boolean(traffic && total !== null),
      hasOrders: Boolean(order && rawOrders !== null),
      dataGaps,
    };
  });
  const variantTrafficTotals = {
    total: variantRows.reduce((sum, row) => sum + (row.totalTraffic ?? 0), 0),
    organic: variantRows.reduce((sum, row) => sum + (row.organicTraffic ?? 0), 0),
    advertising: variantRows.reduce((sum, row) => sum + (row.adTraffic ?? 0), 0),
  };
  const parentTrafficDistribution = (Array.isArray(adOverviewData.trafficDistribution) ? adOverviewData.trafficDistribution : [])
    .filter((row) => row?.source && !['total', 'all'].includes(String(row.source).toLowerCase()) && numberOrNull(row.traffic) !== null);
  const parentOrganicRows = parentTrafficDistribution.filter((row) => ['organic', 'natural', 'or'].includes(String(row.source).toLowerCase()));
  const parentAdRows = parentTrafficDistribution.filter((row) => !['organic', 'natural', 'or'].includes(String(row.source).toLowerCase()));
  const parentOverviewTotal = parentTrafficDistribution.length
    ? parentTrafficDistribution.reduce((sum, row) => sum + (numberOrNull(row.traffic) || 0), 0)
    : null;
  const parentOverviewOrganic = parentTrafficDistribution.length
    ? parentOrganicRows.reduce((sum, row) => sum + (numberOrNull(row.traffic) || 0), 0)
    : null;
  const parentOverviewAd = parentTrafficDistribution.length
    ? parentAdRows.reduce((sum, row) => sum + (numberOrNull(row.traffic) || 0), 0)
    : null;
  const parentTotalTraffic = parentOverviewTotal ?? (variantRows.some((row) => row.totalTraffic !== null) ? variantTrafficTotals.total : null);
  const parentOrganicTraffic = parentOverviewOrganic ?? (variantRows.some((row) => row.organicTraffic !== null) ? variantTrafficTotals.organic : null);
  const parentAdTraffic = parentOverviewAd ?? (variantRows.some((row) => row.adTraffic !== null) ? variantTrafficTotals.advertising : null);
  const parentOrganicRatio = parentTotalTraffic > 0 && parentOrganicTraffic !== null ? parentOrganicTraffic / parentTotalTraffic : null;
  const parentAdRatio = parentTotalTraffic > 0 && parentAdTraffic !== null ? parentAdTraffic / parentTotalTraffic : null;
  const searchTermCounts = Array.isArray(parentKeywordsPayload?.searchTermCount) ? parentKeywordsPayload.searchTermCount : [];
  const naturalKeywordCount = numberOrNull(searchTermCounts.find((item) => ['organic', 'natural', 'or'].includes(String(item.type).toLowerCase()))?.count);
  const advertisingKeywordCount = numberOrNull(searchTermCounts.find((item) => ['advertising', 'ad', 'paid'].includes(String(item.type).toLowerCase()))?.count)
    ?? numberOrNull(adOverviewData.keywordCount);
  const parentKeywordTotal = numberOrNull(parentKeywordsPayload?.total ?? parentKeywordsPayload?.searchTermCount?.find?.((item) => item.type === 'all')?.count)
    ?? parentKeywordList.length;
  const parentDeepDiveKeywords = parentKeywordList.map((keyword) => {
    const keywordAsins = Array.isArray(keyword.asins) ? keyword.asins : [];
    const traffic = keyword.trafficSummary?.traffic || keyword.traffic || {};
    const childOrganic = keywordAsins.reduce((sum, item) => sum + (numberOrNull(item.trafficSummary?.traffic?.organic) || 0), 0);
    const childAd = keywordAsins.reduce((sum, item) => sum + (numberOrNull(item.trafficSummary?.traffic?.advertising) || 0), 0);
    const childTotal = keywordAsins.reduce((sum, item) => sum + (numberOrNull(item.trafficSummary?.traffic?.total) || 0), 0);
    const total = numberOrNull(traffic.total ?? keyword.totalTraffic) ?? childTotal;
    const organic = numberOrNull(traffic.organic ?? traffic.organicTraffic) ?? childOrganic;
    const advertising = numberOrNull(traffic.advertising ?? traffic.advertisingTraffic) ?? childAd;
    const rankObservations = keywordAsins.flatMap((item) => (Array.isArray(item.ranks) ? item.ranks : []).map((rank) => ({
      asin: item.asin,
      position: String(rank.position || '').toUpperCase(),
      page: numberOrNull(rank.page),
      pageRank: numberOrNull(rank.pageRank),
      totalRank: numberOrNull(rank.totalRank),
      rankTime: rank.rankTime || '',
    })));
    const searchInfo = keyword.searchTermInfo || {};
    const keywordInfo = keywordInfoByTerm.get(String(keyword.searchTerm || keyword.keyword || '').trim().toLowerCase()) || {};
    return {
      searchTerm: keyword.searchTerm || keyword.keyword || '',
      searchTermZh: keyword.searchTermZh || null,
      totalTraffic: total,
      organicTraffic: organic,
      adTraffic: advertising,
      trafficRatio: numberOrNull(traffic.trafficRatio?.total ?? keyword.trafficRatio?.total)
        ?? (parentTotalTraffic > 0 && total !== null ? total / parentTotalTraffic : null),
      asinCount: numberOrNull(keyword.asinCount) ?? keywordAsins.length,
      weeklySearchVolume: numberOrNull(keyword.weeklySearchVolume ?? keyword.searchVolume ?? searchInfo.weeklySearchVolume ?? searchInfo.searchVolume ?? searchInfo.searchVolumeWeekly ?? keywordInfo.weeklySearchVolume ?? keywordInfo.abaReport?.weeklySearchVolume),
      searchFrequencyRank: numberOrNull(keyword.searchFrequencyRank ?? keywordInfo.abaReport?.searchFrequencyRank),
      competitiveDifficulty: numberOrNull(keywordInfo.competitiveDifficulty),
      rankObservations,
      topAsin: [...keywordAsins].sort((left, right) => (numberOrNull(right.trafficSummary?.traffic?.total) || 0) - (numberOrNull(left.trafficSummary?.traffic?.total) || 0))[0]?.asin || '',
    };
  }).sort((left, right) => (right.totalTraffic || 0) - (left.totalTraffic || 0));
  const moduleChecks = [
    ['商品信息', 'get_asin_info'],
    ['30天订单', 'get_asin_orders_last_30_days'],
    ['7天流量', 'get_asin_traffic'],
    ['BSR排名', 'get_asin_bsr'],
    ['商品信息变化', 'get_asin_info_change_trends'],
    ['广告活动变化', 'get_asin_ad_change_trends'],
    ['父体关键词', 'get_parent_asin_keywords'],
    ['ABA 周搜索量', 'get_keyword_info'],
    ['父体广告', 'get_parent_asin_ad_overview'],
  ].map(([label, name]) => ({ label, name, status: manifestMap.get(name)?.status || 'AVAILABLE' }));
  const parentDiagnostics = [];
  const topVariant = [...variantRows].sort((left, right) => (right.totalTraffic || 0) - (left.totalTraffic || 0))[0] || null;
  if (parentAdRatio !== null && parentAdRatio >= 0.8) parentDiagnostics.push(`父体广告流量占比 ${Math.round(parentAdRatio * 100)}%，流量对广告依赖较高。`);
  if (topVariant?.totalTraffic > 0 && variantTrafficTotals.total > 0 && topVariant.totalTraffic / variantTrafficTotals.total >= 0.5) {
    parentDiagnostics.push(`流量集中在 ${topVariant.asin}${topVariant.color ? `（${topVariant.color}）` : ''}，约占子体流量 ${Math.round(topVariant.totalTraffic / (variantTrafficTotals.total || 1) * 100)}%。`);
  }
  if (parentOrganicTraffic === 0 && naturalKeywordCount === 0) parentDiagnostics.push('当前父体返回的自然流量和自然关键词均为 0；请结合统计周期和商品状态复核。');
  if (unqueriedChildAsins.length) parentDiagnostics.push(`该父体共有 ${unqueriedChildAsins.length} 个子体超过单次批量上限，未纳入本次子体明细。`);
  const pendingChildRows = variantRows.filter((row) => row.dataGaps.length).map((row) => ({ asin: row.asin, missing: row.dataGaps }));
  const totalKeywordsCount = numberOrNull(keywordsPayload.total ?? keywordsPayload.searchTermCount) ?? keywordsList.length;
  const price = numberOrNull(productInfo.price);
  const stars = numberOrNull(productInfo.stars);
  const ratings = numberOrNull(productInfo.ratings);
  const orders = numberOrNull(ordersData.orders ?? ordersData.last30daysOrders ?? ordersData.ordersLast30d);
  const organicTraffic = numberOrNull(trafficData.organicTraffic ?? trafficData.organic ?? trafficData.naturalTraffic);
  const adTraffic = numberOrNull(trafficData.advertisingTraffic ?? trafficData.adTraffic ?? trafficData.advertising);
  const totalTraffic = numberOrNull(trafficData.totalTraffic ?? trafficData.total)
    ?? (organicTraffic !== null && adTraffic !== null ? organicTraffic + adTraffic : null);
  const organicRatio = numberOrNull(trafficData.organicTrafficRatio ?? trafficData.organicRatio)
    ?? (totalTraffic > 0 && organicTraffic !== null ? organicTraffic / totalTraffic : null);
  const adRatio = numberOrNull(trafficData.advertisingTrafficRatio ?? trafficData.adRatio)
    ?? (totalTraffic > 0 && adTraffic !== null ? adTraffic / totalTraffic : null);
  const classificationRanks = Array.isArray(bsrData.classificationRanks) ? bsrData.classificationRanks : [];
  const mainRank = classificationRanks[0] || null;
  const categoryTree = bsrData.amzCategoryTree || {};
  const internalCategory = productInfo.internalCategoryTree || {};
  const internalCategoryName = internalCategory.categoryName?.translated || internalCategory.categoryName?.original;
  const rawBsrPath = bsrData.amzCategoryPath;
  const bsrCategory = (Array.isArray(rawBsrPath) ? rawBsrPath.join(' › ') : rawBsrPath) || categoryTree.browseName?.translated
    || categoryTree.browseName?.original || internalCategoryName || '—';
  const parentDeepDive = {
    parentAsin: variationsData.parentAsin || adOverviewData.scope?.parentAsin || cleanAsin,
    inputAsin: cleanAsin,
    childCount: numberOrNull(variationsData.childCount) ?? childAsins.length,
    childRows: variantRows.map((row) => ({
      ...row,
      parentTrafficShare: variantTrafficTotals.total > 0 && row.totalTraffic !== null ? row.totalTraffic / variantTrafficTotals.total : null,
      parentAdTrafficShare: numberOrNull(adOverviewData.topVariations?.find?.((item) => String(item.asin).toUpperCase() === row.asin)?.shareOfAdTraffic),
    })),
    traffic: {
      totalTraffic: parentTotalTraffic,
      organicTraffic: parentOrganicTraffic,
      adTraffic: parentAdTraffic,
      organicRatio: parentOrganicRatio,
      adRatio: parentAdRatio,
      childTrafficTotal: variantTrafficTotals.total,
      source: parentTrafficDistribution.length ? 'get_parent_asin_ad_overview' : 'get_asin_traffic 子体合计',
      period: adOverviewData.period || null,
      distribution: parentTrafficDistribution,
    },
    trafficTrends: parentTrafficTrends,
    keywords: parentDeepDiveKeywords,
    keywordCount: parentKeywordTotal,
    naturalKeywordCount,
    advertisingKeywordCount,
    bsr: { rank: numberOrNull(mainRank?.rank ?? mainRank?.bsr), category: bsrCategory, asin: cleanAsin },
    topVariant: topVariant?.asin || '',
    completeness: {
      modules: moduleChecks,
      completeModules: moduleChecks.filter((item) => item.status === 'SUCCESS').length,
      totalModules: moduleChecks.length,
      childCount: childAsins.length,
      queriedChildCount: queriedChildAsins.length,
      infoCount: variantRows.filter((row) => row.hasInfo).length,
      trafficCount: variantRows.filter((row) => row.hasTraffic).length,
      orderCount: variantRows.filter((row) => row.hasOrders).length,
      pendingChildren: pendingChildRows,
      unqueriedAsins: unqueriedChildAsins,
    },
    diagnostics: parentDiagnostics,
    warnings: [
      ...(Array.isArray(adOverviewData.warnings) ? adOverviewData.warnings : []),
      ...(Array.isArray(adCampaignsData.warnings) ? adCampaignsData.warnings : []),
    ],
  };

  const formattedKeywords = keywordsList.map((keyword) => {
    const traffic = keyword.trafficSummary?.traffic || keyword.traffic || {};
    const organic = numberOrNull(traffic.organic ?? traffic.organicTraffic);
    const advertising = numberOrNull(traffic.advertising ?? traffic.advertisingTraffic);
    const total = numberOrNull(traffic.total ?? keyword.totalTraffic)
      ?? (organic !== null && advertising !== null ? organic + advertising : null);
    const ranks = Array.isArray(keyword.ranks) ? keyword.ranks : [];
    const organicRank = ranks.find((rank) => rank.position === 'or')?.totalRank
      || ranks.find((rank) => rank.position === 'or')?.pageRank || null;
    const adRank = ranks.find((rank) => ['sp', 'sor', 'sb', 'sbv'].includes(rank.position))?.totalRank
      || ranks.find((rank) => ['sp', 'sor', 'sb', 'sbv'].includes(rank.position))?.pageRank || null;
    return {
      searchTerm: keyword.searchTerm || keyword.keyword || '',
      searchTermZh: keyword.searchTermZh || null,
      totalTraffic: total,
      organicTraffic: organic,
      adTraffic: advertising,
      organicRank,
      adRank,
      trafficRatio: totalTraffic > 0 && total !== null ? total / totalTraffic : null,
      raw: keyword,
    };
  });

  const title = productInfo.title || '';
  const brand = productInfo.brand || '';
  const fulfillmentType = productInfo.fulfillmentType || '';
  const fbaFee = numberOrNull(productInfo.fbaFee);
  const last30dOrders = orders;
  const estimatedRevenue = orders !== null && price !== null ? Math.round(orders * price * 100) / 100 : null;
  const campaignsCount = numberOrNull(adOverviewData.campaignCount ?? adOverviewData.campaignsCount)
    ?? numberOrNull(adCampaignsData.totalCount ?? adCampaignsData.total)
    ?? (Array.isArray(adCampaignsData.campaigns) ? adCampaignsData.campaigns.length : null);
  const keywordsCount = numberOrNull(adOverviewData.keywordCount ?? adOverviewData.keywordsCount);
  const trafficScore = totalTraffic > 0 ? Math.min(100, Math.round(Math.log10(Math.max(10, totalTraffic)) * 16)) : null;
  const organicScore = organicRatio !== null ? Math.min(100, Math.round(organicRatio * 100)) : null;
  const salesScore = orders > 0 ? Math.min(100, Math.round(Math.log10(Math.max(10, orders)) * 20)) : null;
  const reputationScore = stars !== null ? (stars >= 4 ? Math.min(100, Math.round((stars - 3.5) * 50 + Math.min(25, Math.log10(Math.max(10, ratings || 0)) * 6))) : 40) : null;
  const variationScore = childAsins.length ? Math.min(100, childAsins.length * 8) : null;
  const adStrengthScore = campaignsCount ? Math.min(100, Math.round(campaignsCount * 12 + (keywordsCount || 0) * 2)) : null;
  const radar = {
    traffic: trafficScore,
    organic: organicScore,
    sales: salesScore,
    reputation: reputationScore,
    variation: variationScore,
    adStrength: adStrengthScore,
  };
  const scoreParts = [
    [trafficScore, 0.25], [organicScore, 0.20], [salesScore, 0.25],
    [reputationScore, 0.15], [variationScore, 0.10], [adStrengthScore, 0.05],
  ].filter(([score]) => score !== null);
  const overallScore = scoreParts.length >= 3
    ? Math.round(scoreParts.reduce((sum, [score, weight]) => sum + score * weight, 0) / scoreParts.reduce((sum, [, weight]) => sum + weight, 0))
    : null;

  const manifestList = Array.from(manifestMap.values());
  const executedCount = manifestList.filter((item) => item.status === 'SUCCESS').length;
  const failedCount = manifestList.filter((item) => item.status === 'ERROR').length;
  const totalCostCredits = manifestList.reduce((sum, item) => sum + (Number(item.costCredits) || 0), 0);
  const resultPayload = {
    asin: cleanAsin,
    country: cleanCountry,
    analyzedAt: new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
    dataStatus: title ? (failures.length ? 'PARTIAL' : 'SUCCESS') : 'NO_PRODUCT',
    errors: failures,
    overallScore,
    radar,
    pipelineStats: {
      totalTools: toolsCatalog.length,
      autoRunCount: executedCount + failedCount,
      executedCount,
      failedCount,
      standbyCount: manifestList.filter((item) => item.status === 'AVAILABLE').length,
      totalCostCredits,
      totalPipelineDuration: Date.now() - startTime,
    },
    toolsExecutionManifest: manifestList,
    product: {
      ...productInfo,
      title,
      brand,
      price,
      currency: productInfo.currency || '',
      stars,
      ratings,
      streetDate: productInfo.streetDate || '',
      fulfillmentType,
      fbaFee,
      referralFeeRatio: numberOrNull(productInfo.referralFeeRatio),
      mainImage: productInfo.bigPicUrl || productInfo.smallPicUrl || productInfo.mainImage || '',
      amazonUrl: productInfo.amazonUrl || ('https://www.amazon.com/dp/' + cleanAsin),
      bulletPoints: Array.isArray(productInfo.bulletPoints)
        ? productInfo.bulletPoints
        : Array.isArray(productInfo.bulletPoint) ? productInfo.bulletPoint : productInfo.bulletPoint ? [productInfo.bulletPoint] : [],
      size: productInfo.size || productInfo.dimensions?.productSize || null,
      weight: productInfo.weight || productInfo.dimensions?.productWeight || null,
      dimensions: productInfo.dimensions || null,
      internalCategoryTree: internalCategory,
      categoryName: bsrCategory,
      infoTrends,
      infoChanges,
      infoChangeNotice: infoChangeData.dateRangeNotice || '',
    },
    traffic: {
      totalTraffic,
      organicTraffic,
      adTraffic,
      organicRatio,
      adRatio,
      weeklyTrends: weeklyTrafficTrends,
      monthlyTrends: monthlyTrafficTrends,
      monthlyDateRangeNotice: resultMap.get_asin_traffic_trends_monthly?.dateRangeNotice || '',
      dailyTrends: dailyTrafficTrends,
    },
    sales: {
      last30dOrders,
      estMonthlyRevenue: estimatedRevenue,
      orderTrends,
    },
    bsr: {
      classificationRanks,
      mainRank,
      subRank: classificationRanks[1] || null,
      amzCategoryPath: bsrCategory,
      bsrTrends,
    },
    keywords: {
      list: formattedKeywords,
      totalCount: totalKeywordsCount,
      keywordCountTrends,
      topTerm: formattedKeywords[0]?.searchTerm || '',
      relatedKeywords: [],
      abaTrends: [],
    },
    variations: {
      parentAsin: variationsData.parentAsin || cleanAsin,
      childCount: parentDeepDive.childCount,
      childAsins: parentDeepDive.childRows,
    },
    adOverview: {
      active: campaignsCount == null ? null : campaignsCount > 0,
      campaignsCount,
      keywordsCount,
      parentKeywordCount: parentKeywordsPayload == null ? null : parentKeywordTotal,
      parentKeywords: parentKeywordList.map((keyword) => ({
        searchTerm: keyword.searchTerm || keyword.keyword || '',
        searchTermZh: keyword.searchTermZh || null,
        asinCount: numberOrNull(keyword.asinCount) ?? (Array.isArray(keyword.asins) ? keyword.asins.length : 0),
        totalTraffic: (Array.isArray(keyword.asins) ? keyword.asins : []).reduce((sum, item) => sum + (numberOrNull(item.trafficSummary?.traffic?.total) || 0), 0),
        asins: Array.isArray(keyword.asins) ? keyword.asins : [],
      })),
      campaigns: adCampaignsList.slice(0, 20),
      campaignTrends: Array.isArray(adCampaignTrendsData.campaigns) ? adCampaignTrendsData.campaigns : [],
      campaignTrendPeriod: adCampaignTrendsData.period || null,
      campaignsPeriod: adCampaignsData.period || null,
      trafficDistribution: parentTrafficDistribution,
      topVariations: Array.isArray(adOverviewData.topVariations) ? adOverviewData.topVariations : [],
      keywordTiers: Array.isArray(adOverviewData.keywordTiers) ? adOverviewData.keywordTiers : [],
      period: adOverviewData.period || null,
      scope: adOverviewData.scope || null,
      warnings: parentDeepDive.warnings,
      adChanges,
      adChangeNotice: adChangeData.dataCoverageNotice || adChangeData.dateRangeNotice || '',
    },
    parentDeepDive,
    quota: {
      totalAvailable: numberOrNull(quotaData?.totalAvailable),
      weeklyRemaining: numberOrNull(quotaData?.weekly?.remaining),
      monthlyRemaining: numberOrNull(quotaData?.monthly?.remaining),
    },
  };

  if (title) {
    localCache.asins[cacheKey] = resultPayload;
    localCache.history = [
      {
        asin: cleanAsin,
        country: cleanCountry,
        title: title.slice(0, 80),
        brand: brand || '—',
        price: price ?? 0,
        score: overallScore,
        image: resultPayload.product.mainImage,
        analyzedAt: resultPayload.analyzedAt,
      },
      ...localCache.history.filter((item) => !(item.asin === cleanAsin && item.country === cleanCountry)),
    ].slice(0, 20);
    saveCache(localCache);
  }

  return resultPayload;
}

async function aggregateMonthlyAsinKeywords(asin, country = 'US', options = {}) {
  const cleanAsin = String(asin || '').trim().toUpperCase();
  const cleanCountry = String(country || 'US').trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(cleanAsin)) throw new Error('请输入 10 位标准亚马逊 ASIN。');
  if (!/^[A-Z]{2}$/.test(cleanCountry)) throw new Error('站点代码无效。');

  const asMonth = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  const end = new Date();
  end.setDate(1);
  const start = new Date(end);
  start.setMonth(start.getMonth() - 2);
  const startMonth = options.startMonth || asMonth(start);
  const endMonth = options.endMonth || asMonth(end);
  const userTask = options.userTask || `查询 ASIN ${cleanAsin} 的西柚月度关键词历史`;
  const quotaResponse = await callXiyouMcp('get_account_credit_quota', {
    user_task: userTask,
    intent_summary: '读取西柚账户额度，确认可执行月度关键词补充查询。',
  });
  const quota = unwrapToolPayload(quotaResponse.data) || {};
  if (quota.callable === false || quota.accountStatus === 'DISABLED') {
    throw new Error('西柚 MCP 当前不可调用，未发起月度关键词查询。');
  }

  const pageSize = 1000;
  const allRows = [];
  let total = 0;
  let searchTermCount = [];
  let queryPeriod = null;
  let totalCostCredits = 0;
  let pagesLoaded = 0;
  for (let page = 1; page <= 10; page += 1) {
    const response = await callXiyouMcp('get_asin_keywords_monthly', {
      asin: cleanAsin,
      country: cleanCountry,
      start_month: startMonth,
      end_month: endMonth,
      page,
      page_size: pageSize,
      sort_field: 'traffic',
      sort_order: 'desc',
      user_task: userTask,
      intent_summary: `获取 ${startMonth} 至 ${endMonth} 的 ASIN 月度关键词第 ${page} 页，用于历史词库和流量结构图。`,
    });
    const payload = unwrapToolPayload(response.data) || {};
    const rows = Array.isArray(payload.list) ? payload.list : [];
    totalCostCredits += Number(response.costCredits) || 0;
    pagesLoaded += 1;
    total = Number(payload.total ?? payload.searchTermCount?.find?.((item) => item.type === 'all')?.count ?? total);
    searchTermCount = Array.isArray(payload.searchTermCount) ? payload.searchTermCount : searchTermCount;
    queryPeriod = payload.queryPeriod || queryPeriod;
    allRows.push(...rows);
    if (!rows.length || rows.length < pageSize || allRows.length >= total) break;
  }

  const uniqueRows = [...new Map(allRows.map((item) => [String(item.searchTerm || item.keyword || '').trim().toLowerCase(), item])).values()];
  return {
    asin: cleanAsin,
    country: cleanCountry,
    queryPeriod,
    total,
    loadedCount: uniqueRows.length,
    pagesLoaded,
    costCredits: totalCostCredits,
    searchTermCount,
    list: uniqueRows.map((item) => {
      const traffic = item.trafficSummary?.traffic || item.traffic || {};
      const ranks = Array.isArray(item.ranks) ? item.ranks : [];
      return {
        searchTerm: item.searchTerm || item.keyword || '',
        searchTermZh: item.searchTermZh || null,
        totalTraffic: Number(traffic.total ?? item.totalTraffic) || 0,
        organicTraffic: Number(traffic.organic ?? item.organicTraffic) || 0,
        adTraffic: Number(traffic.advertising ?? item.advertisingTraffic) || 0,
        organicRank: ranks.find((rank) => rank.position === 'or')?.totalRank ?? ranks.find((rank) => rank.position === 'or')?.pageRank ?? null,
        adRank: ranks.find((rank) => ['sp','sb','sbv','sor','ac'].includes(String(rank.position || '').toLowerCase()))?.totalRank
          ?? ranks.find((rank) => ['sp','sb','sbv','sor','ac'].includes(String(rank.position || '').toLowerCase()))?.pageRank ?? null,
        raw: item,
      };
    }),
  };
}

// 2. Multi-ASIN Comparison Engine
async function aggregateMultiAsinComparison(asins = [], country = 'US') {
  const cleanAsins = asins.map(a => String(a).trim().toUpperCase()).filter(a => /^[A-Z0-9]{10}$/.test(a));
  if (cleanAsins.length < 2) throw new Error('对比分析至少需要 2 个有效的亚马逊 ASIN');

  const [multiKwRes, infoRes, ordersRes] = await Promise.allSettled([
    callXiyouMcp('get_multi_asin_keyword_comparison', { asins: cleanAsins, country, page_size: 40 }),
    callXiyouMcp('get_asin_info', { asins: cleanAsins, country }),
    callXiyouMcp('get_asin_orders_last_30_days', { asins: cleanAsins, country }),
  ]);

  const rawMultiKw = multiKwRes.status === 'fulfilled' ? multiKwRes.value?.data : null;
  const rawInfo = infoRes.status === 'fulfilled' ? infoRes.value?.data : null;
  const rawOrders = ordersRes.status === 'fulfilled' ? ordersRes.value?.data : null;

  const kwList = rawMultiKw?.data?.list || [];
  const infoMap = {};
  (rawInfo?.data?.entities || rawInfo?.data?.list || []).forEach(p => { infoMap[p.asin] = p; });
  const ordersMap = {};
  (rawOrders?.data?.entities || rawOrders?.data?.list || []).forEach(o => { ordersMap[o.asin] = o.orders ?? o.last30daysOrders; });

  const productsSummary = cleanAsins.map(asin => {
    const p = infoMap[asin] || {};
    return {
      asin,
      title: p.title || 'Amazon Item',
      brand: p.brand || '—',
      price: p.price ? Number(p.price) : null,
      stars: p.stars ? Number(p.stars) : null,
      ratings: p.ratings ? Number(p.ratings) : null,
      image: p.bigPicUrl || p.smallPicUrl || p.mainImage || '',
      ordersLast30d: ordersMap[asin] ?? null,
    };
  });

  const sharedKeywords = [];
  const exclusiveKeywords = {};
  cleanAsins.forEach(a => { exclusiveKeywords[a] = []; });

  kwList.forEach(item => {
    const coveredAsins = (item.asins || []).map(x => x.asin);
    const kwRow = {
      searchTerm: item.searchTerm,
      searchTermZh: item.searchTermZh || null,
      asinCount: item.asinCount || coveredAsins.length,
      asinsDetail: (item.asins || []).map(a => ({
        asin: a.asin,
        organicRank: a.ranks?.find(r => r.position === 'or')?.totalRank || a.ranks?.find(r => r.position === 'or')?.pageRank || null,
        adRank: a.ranks?.find(r => r.position === 'sp' || r.position === 'sor')?.totalRank || a.ranks?.find(r => r.position === 'sp' || r.position === 'sor')?.pageRank || null,
        traffic: a.trafficSummary?.traffic?.total || 0,
      })),
    };
    if (kwRow.asinCount >= 2) sharedKeywords.push(kwRow);
    else if (kwRow.asinCount === 1 && coveredAsins[0] && exclusiveKeywords[coveredAsins[0]]) exclusiveKeywords[coveredAsins[0]].push(kwRow);
  });

  return {
    asins: cleanAsins,
    country,
    products: productsSummary,
    totalKeywordsCount: kwList.length,
    sharedCount: sharedKeywords.length,
    sharedKeywords: sharedKeywords.slice(0, 30),
    exclusiveKeywords,
  };
}

// 3. Keyword Intelligence Engine
async function aggregateKeywordAnalysis(keyword, country = 'US') {
  const cleanKeyword = String(keyword || '').trim();
  if (!cleanKeyword) throw new Error('请输入有效的亚马逊关键词');

  const [infoRes, relatedRes, asinAnalysisRes, abaTrendsRes] = await Promise.allSettled([
    callXiyouMcp('get_keyword_info', { keywords: [cleanKeyword], country }),
    callXiyouMcp('find_related_keywords', { keyword: cleanKeyword, country }),
    callXiyouMcp('get_keyword_asin_analysis', { keyword: cleanKeyword, country }),
    callXiyouMcp('get_keyword_aba_trends', { keywords: [cleanKeyword], country }),
  ]);

  const rawInfo = infoRes.status === 'fulfilled' ? infoRes.value?.data : null;
  const rawRelated = relatedRes.status === 'fulfilled' ? relatedRes.value?.data : null;
  const rawAsinAnalysis = asinAnalysisRes.status === 'fulfilled' ? asinAnalysisRes.value?.data : null;
  const rawAba = abaTrendsRes.status === 'fulfilled' ? abaTrendsRes.value?.data : null;

  const mainInfo = rawInfo?.data?.list?.[0] || {};
  const relatedList = (rawRelated?.data?.list || []).slice(0, 30);
  const asinList = (rawAsinAnalysis?.data?.list || []).slice(0, 15);
  const abaTrends = rawAba?.data?.list?.[0]?.trends || [];

  return {
    keyword: cleanKeyword,
    country,
    searchVolume: mainInfo.weeklySearchVolume || mainInfo.abaReport?.weeklySearchVolume || null,
    searchFrequencyRank: mainInfo.searchFrequencyRank || mainInfo.abaReport?.searchFrequencyRank || null,
    clickConversionRate: mainInfo.clickConversionRate ? Number(mainInfo.clickConversionRate) : null,
    competitiveDifficulty: mainInfo.competitiveDifficulty || null,
    competitiveDifficultyTier: mainInfo.competitiveDifficultyTier || 'medium',
    costPerClick: mainInfo.costPerClick || null,
    topAsins: mainInfo.topAsins || mainInfo.abaReport?.topAsins || [],
    relatedKeywords: relatedList.map(r => ({
      searchTerm: r.searchTerm,
      searchTermZh: r.searchTermZh || null,
      searchVolume: r.searchTermInfo?.abaReport?.weeklySearchVolume || null,
      abaRank: r.searchTermInfo?.abaReport?.searchFrequencyRank || null,
      clickShare: r.searchTermInfo?.abaReport?.clickShare || null,
      conversionShare: r.searchTermInfo?.abaReport?.conversionShare || null,
    })),
    topTrafficAsins: asinList.map(a => ({
      asin: a.asin,
      title: a.title || 'Amazon Item',
      brand: a.brand || '—',
      image: a.bigPicUrl || a.mainImage || '',
      price: a.price || null,
      totalTraffic: a.traffic?.total || 0,
      organicRank: a.ranks?.organic?.totalRank || null,
      adRank: a.ranks?.advertising?.totalRank || null,
    })),
    abaTrends: abaTrends.slice(-12),
  };
}

// 4. Category Market Engine
async function aggregateCategorySearch(query = '', country = 'US', cycleDate = '2026-10-01') {
  const resp = await callXiyouMcp('search_market_insight_categories', {
    country,
    query: query || '',
    cycleFilter: { startDate: cycleDate || '2026-10-01' },
    pageSize: 15,
  });
  const rawList = resp?.data?.data?.list || [];
  return {
    query,
    country,
    cycleDate,
    categories: rawList.map(c => ({
      categoryId: c.categoryId,
      name: c.categoryName?.translated || c.categoryName?.original || 'Category',
      nameEn: c.categoryName?.original || '',
      level: c.level,
      parentCount: c.primaryAsinCount || c.activePrimaryAsinCount || 0,
      monthlySales: c.sales?.value || 0,
      monthlyRevenue: c.salesRevenue?.value || 0,
      salesMom: c.sales?.mom || null,
      newProductSalesRatio: c.newProductSalesRatio || null,
      newProductCount: c.newProductPrimaryAsinCount || 0,
      childrenCount: c.childrenCount || 0,
    })),
  };
}

// 5. Breakout Products Engine
async function aggregateBreakoutProducts(country = 'US') {
  const resp = await callXiyouMcp('discover_breakout_products', { country });
  const list = resp?.data?.data?.list || [];
  return {
    country,
    timestamp: new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
    products: list.map(item => {
      const p = item.product || {};
      const sales = item.asinsTrends?.periods?.find(x => x.period === 'last30days')?.sales || {};
      const rev = item.asinsTrends?.periods?.find(x => x.period === 'last30days')?.salesRevenue || {};
      return {
        asin: item.asin || p.asin,
        title: p.title || 'Potential Breakout Item',
        brand: p.brand || '—',
        price: p.price ? Number(p.price) : null,
        stars: p.stars ? Number(p.stars) : null,
        ratings: p.ratings ? Number(p.ratings) : null,
        image: p.bigPicUrl || p.mainImage || '',
        salesLast30d: sales.value || null,
        salesMomRate: sales.mom?.rate ? Number(sales.mom.rate) : null,
        revenueLast30d: rev.value ? Number(rev.value) : null,
      };
    }),
  };
}

// Server Setup
const server = new Server(
  { name: 'xydc-asin-analyzer', version: '3.1.0' },
  { capabilities: { tools: {}, resources: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'open_asin_analyzer',
      title: '打开西柚洞察·全维亚马逊跨境情报总台',
      description: '打开西柚竞品分析工作台。输入 ASIN 后查询完整流量关键词库、月度/周度趋势、变体和父体广告活动；可打开西柚官网并将人工补录字段保存到插件服务器。',
      inputSchema: {
        type: 'object',
        properties: {
          asin: { type: 'string', description: '亚马逊 ASIN' },
          country: { type: 'string', enum: ['US', 'UK', 'DE', 'JP', 'CA', 'FR', 'IT', 'ES'], default: 'US' },
          tab: { type: 'string', enum: ['asin', 'official', 'compare', 'keyword', 'category', 'breakout', 'tools', 'quota'], default: 'asin' },
        },
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: '西柚全维跨境情报' },
            { type: 'global', title: '西柚全维跨境情报' },
          ],
        },
      },
    },
    {
      name: 'analyze_asin',
      title: '查询 ASIN 商品详情与竞品指标',
      description: '输入 ASIN 后先检查西柚 MCP 额度，再查询商品详情、近30天订单、近7天流量、90天 BSR 与信息变化、完整近7天关键词库、日/周/月流量、月订单、变体、父体关键词、父体广告活动及头部活动日趋势。三个月月度关键词库可在关键词页按需分页加载。',
      inputSchema: {
        type: 'object',
        properties: {
          asin: { type: 'string', description: '亚马逊 10 位 ASIN' },
          country: { type: 'string', default: 'US' },
          user_task: { type: 'string', description: '当前 ASIN 查询任务的简短原始描述' },
        },
        required: ['asin'],
      },
      _meta: { ui: { visibility: ['app', 'model'] } },
    },
    {
      name: 'execute_mcp_tool',
      title: '执行任意西柚 MCP 原生工具',
      description: '直接调用西柚官方 62 项任意原生 MCP 工具，返回标准 JSON-RPC 结果。',
      inputSchema: {
        type: 'object',
        properties: {
          tool_name: { type: 'string', description: '原生工具名称' },
          arguments: { type: 'object', description: '入参字典' },
          user_task: { type: 'string', description: '发起当前查询的原始用户任务' },
          intent_summary: { type: 'string', description: '本次 MCP 调用的目的' },
        },
        required: ['tool_name', 'arguments'],
      },
      _meta: { ui: { visibility: ['app', 'model'] } },
    },
    {
      name: 'load_monthly_asin_keywords',
      title: '加载 ASIN 月度关键词库',
      description: '额度检查后分页读取当前 ASIN 最近三个月完整的月度关键词库；由用户按需触发，避免每次分析都额外消耗点数。',
      inputSchema: {
        type: 'object',
        properties: {
          asin: { type: 'string', description: '亚马逊 10 位 ASIN' },
          country: { type: 'string', default: 'US' },
          start_month: { type: 'string', description: '开始月份 YYYY-MM；省略时为当前月往前两个月' },
          end_month: { type: 'string', description: '结束月份 YYYY-MM；省略时为当前月' },
          user_task: { type: 'string', description: '发起当前查询的原始用户任务' },
        },
        required: ['asin'],
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'compare_asins',
      title: '多 ASIN 攻防矩阵横向对比',
      description: '对比 2~5 个 ASIN 的关键词重合交集、独占词分布与规格 PK。',
      inputSchema: {
        type: 'object',
        properties: {
          asins: { type: 'array', items: { type: 'string' } },
          country: { type: 'string', default: 'US' },
        },
        required: ['asins'],
      },
      _meta: { ui: { visibility: ['app', 'model'] } },
    },
    {
      name: 'analyze_keyword',
      title: '关键词全维情报挖掘',
      description: '深度分析关键词搜索量、ABA排位、建议CPC与衍生相关词。',
      inputSchema: {
        type: 'object',
        properties: {
          keyword: { type: 'string' },
          country: { type: 'string', default: 'US' },
        },
        required: ['keyword'],
      },
      _meta: { ui: { visibility: ['app', 'model'] } },
    },
    {
      name: 'search_categories',
      title: '类目市场大盘与机会发现',
      description: '检索品类关键词对应类目的市场体量、销售额与新品份额。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          country: { type: 'string', default: 'US' },
          cycleDate: { type: 'string', default: '2026-10-01' },
        },
      },
      _meta: { ui: { visibility: ['app', 'model'] } },
    },
    {
      name: 'discover_breakouts',
      title: '发现黑马爆发潜力新品',
      description: '扫描最新高爆发潜力单品与月销量增长倍率。',
      inputSchema: {
        type: 'object',
        properties: { country: { type: 'string', default: 'US' } },
      },
      _meta: { ui: { visibility: ['app', 'model'] } },
    },
    {
      name: 'get_quota',
      title: '查询西柚账户调用点数额度',
      description: '查询本月剩余额度、已消耗点数与重置日期。',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app', 'model'] } },
    },
    {
      name: 'get_analyzer_state',
      title: '获取中控台缓存与状态',
      description: '获取中控台已收录历史、最近分析 ASIN 及工具目录。',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app', 'model'] } },
    },
    {
      name: 'manage_asin_supplement',
      title: '读取或保存 ASIN 手工补录',
      description: '按当前店铺在插件服务器数据目录中读取或保存 ASIN 人工补录字段，单独标记来源并与西柚 MCP 原始数据分开。',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['get', 'save'] },
          asin: { type: 'string', description: '亚马逊 10 位 ASIN' },
          country: { type: 'string', description: '站点代码，如 US' },
          fields: { type: 'object', additionalProperties: { type: 'string' } },
        },
        required: ['action', 'asin', 'country'],
      },
      _meta: { ui: { visibility: ['app', 'model'] } },
    },
  ],
}));

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: '西柚全维跨境情报总台 UI',
      description: 'All-in-one Xiyou Insight Amazon Intelligence Suite (62 MCP Tools)',
      mimeType: 'text/html;profile=mcp-app',
      _meta: { ui: { prefersBorder: false } },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
  if (req.params.uri !== APP_URI) throw new Error(`Unknown resource URI: ${req.params.uri}`);
  if (!fs.existsSync(APP_HTML_PATH)) {
    throw new Error(`Built UI file missing at ${APP_HTML_PATH}. Run build script first.`);
  }
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: fs.readFileSync(APP_HTML_PATH, 'utf8'),
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;

  try {
    if (name === 'manage_asin_supplement') {
      const asin = String(args.asin || '').trim().toUpperCase();
      const country = String(args.country || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{10}$/.test(asin)) throw new Error('请输入 10 位标准亚马逊 ASIN。');
      if (!/^[A-Z]{2}$/.test(country)) throw new Error('站点代码无效。');
      if (args.action === 'get') {
        const record = getAsinSupplement(asin, country);
        return {
          content: [{ type: 'text', text: record ? '已读取该 ASIN 的人工补录记录。' : '该 ASIN 暂无人工补录记录。' }],
          structuredContent: { asin, country, record },
        };
      }
      if (args.action === 'save') {
        const record = putAsinSupplement(asin, country, args.fields || {});
        return {
          content: [{ type: 'text', text: `已保存 ${asin} 的人工补录字段。` }],
          structuredContent: { asin, country, record },
        };
      }
      throw new Error('action 只支持 get 或 save。');
    }

    if (name === 'open_asin_analyzer') {
      let activeData = null;
      let targetAsin = args.asin ? String(args.asin).trim().toUpperCase() : '';
      let targetCountry = args.country || 'US';

      if (targetAsin) {
        activeData = await aggregateFull62AsinDeepDive(targetAsin, targetCountry, {
          forceRefresh: true,
          userTask: args.user_task,
        });
      } else if (localCache.history && localCache.history.length > 0) {
        const latest = localCache.history[0];
        const cacheKey = `${latest.country}_${latest.asin}_full62`;
        const cached = localCache.asins[cacheKey];
        const age = cached?.analyzedAt ? Date.now() - new Date(cached.analyzedAt).getTime() : Infinity;
        if (cached?.product?.title && age >= 0 && age < 1800000) activeData = restoreSnapshot(cached);
      }

      const payload = {
        initialTab: args.tab || 'asin',
        activeAsin: activeData?.asin || targetAsin,
        country: activeData?.country || targetCountry,
        data: activeData,
        supplement: targetAsin ? getAsinSupplement(targetAsin, targetCountry) : activeData?.asin ? getAsinSupplement(activeData.asin, activeData.country) : null,
        history: localCache.history || [],
        toolsCatalog,
      };

      return {
        content: [{ type: 'text', text: activeData?.fromCache
          ? '西柚竞品分析已打开，展示最近一次缓存结果；输入 ASIN 可重新查询实时数据。'
          : '西柚竞品分析已就绪，请输入 ASIN 后查询实时商品数据。' }],
        structuredContent: payload,
      };
    }

    if (name === 'analyze_asin') {
      const data = await aggregateFull62AsinDeepDive(args.asin, args.country || 'US', {
        forceRefresh: true,
        userTask: args.user_task,
      });
      const summary = data.dataStatus === 'NO_PRODUCT'
        ? `西柚 MCP 未返回 ASIN ${data.asin} 的商品基础信息；成功 ${data.pipelineStats.executedCount} 项，失败 ${data.pipelineStats.failedCount} 项。`
        : `ASIN ${data.asin} 查询完成：核心数据成功 ${data.pipelineStats.executedCount} 项，失败 ${data.pipelineStats.failedCount} 项，耗时 ${(data.pipelineStats.totalPipelineDuration / 1000).toFixed(1)} 秒。`;
      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: { activeAsin: data.asin, country: data.country, data, supplement: getAsinSupplement(data.asin, data.country), history: localCache.history || [] },
      };
    }

    if (name === 'load_monthly_asin_keywords') {
      const monthlyKeywordData = await aggregateMonthlyAsinKeywords(args.asin, args.country || 'US', {
        startMonth: args.start_month,
        endMonth: args.end_month,
        userTask: args.user_task,
      });
      return {
        content: [{ type: 'text', text: `已加载 ${monthlyKeywordData.loadedCount} / ${monthlyKeywordData.total} 个近三个月月度关键词。` }],
        structuredContent: { monthlyKeywordData },
      };
    }

    if (name === 'execute_mcp_tool') {
      const toolName = args.tool_name;
      const toolArgs = args.arguments || {};
      const currentAsin = toolArgs.asin || toolArgs.asins?.[0] || toolArgs.primaryAsin || '';
      const userTask = args.user_task || (currentAsin
        ? `在 Discover amzn 查询 ASIN ${currentAsin} 的西柚竞品数据`
        : `在 Discover amzn 手动执行西柚 MCP 工具 ${toolName}`);
      const intentSummary = args.intent_summary || toolsCatalog.find((tool) => tool.name === toolName)?.summary || `执行西柚 MCP 工具 ${toolName}。`;
      const result = await callXiyouMcp(toolName, { ...toolArgs, user_task: userTask, intent_summary: intentSummary });
      return {
        content: [{ type: 'text', text: `MCP 工具 ${toolName} 执行成功。` }],
        structuredContent: {
          mcpExecution: {
            toolName,
            executedAt: new Date().toLocaleTimeString(),
            result: result.data,
            duration: result.duration,
            costCredits: result.costCredits,
          },
        },
      };
    }

    if (name === 'compare_asins') {
      const compareData = await aggregateMultiAsinComparison(args.asins, args.country || 'US');
      return {
        content: [{ type: 'text', text: `已完成 ${compareData.asins.join(', ')} 对比，共有词 ${compareData.sharedCount} 个。` }],
        structuredContent: { compareData },
      };
    }

    if (name === 'analyze_keyword') {
      const keywordData = await aggregateKeywordAnalysis(args.keyword, args.country || 'US');
      return {
        content: [{ type: 'text', text: `关键词 "${keywordData.keyword}" 挖掘完成。` }],
        structuredContent: { keywordData },
      };
    }

    if (name === 'search_categories') {
      const categoryData = await aggregateCategorySearch(args.query || '', args.country || 'US', args.cycleDate || '2026-10-01');
      return {
        content: [{ type: 'text', text: `类目检索完成，共 ${categoryData.categories.length} 个类目。` }],
        structuredContent: { categoryData },
      };
    }

    if (name === 'discover_breakouts') {
      const breakoutData = await aggregateBreakoutProducts(args.country || 'US');
      return {
        content: [{ type: 'text', text: `黑马扫描完成，共 ${breakoutData.products.length} 款潜力单品。` }],
        structuredContent: { breakoutData },
      };
    }

    if (name === 'get_quota') {
      const res = await callXiyouMcp('get_account_credit_quota', {});
      const quota = res?.data?.data || res?.data?.quota || res?.data || {};
      return {
        content: [{ type: 'text', text: `本月剩余点数: ${quota.monthly?.remaining ?? '—'}` }],
        structuredContent: { quota },
      };
    }

    if (name === 'get_analyzer_state') {
      const latest = localCache.history[0];
      const cacheKey = latest ? `${latest.country}_${latest.asin}_full62` : '';
      const activeData = cacheKey ? (localCache.asins[cacheKey] || null) : null;
      return {
        content: [{ type: 'text', text: `已获取中控台状态。` }],
        structuredContent: {
          activeAsin: activeData?.asin || '',
          country: activeData?.country || 'US',
          data: activeData ? restoreSnapshot(activeData) : null,
          supplement: activeData?.asin ? getAsinSupplement(activeData.asin, activeData.country) : null,
          history: localCache.history || [],
          toolsCatalog,
        },
      };
    }

    throw new Error(`未知工具: ${name}`);
  } catch (err) {
    console.error(`Tool execution error [${name}]:`, err);
    return {
      content: [{ type: 'text', text: `执行失败: ${err.message}` }],
      isError: true,
      structuredContent: { error: err.message },
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
