import { App } from '@modelcontextprotocol/ext-apps';
import { TOOLS_METADATA } from './default_data.js';

const app = new App({ name: '西柚洞察·全维亚马逊跨境情报总台', version: '3.1.0' }, {});

// Formatters
const fmtNum = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString());
const CURRENCY_BY_COUNTRY = { US: 'USD', CA: 'CAD', UK: 'GBP', DE: 'EUR', FR: 'EUR', IT: 'EUR', ES: 'EUR', JP: 'JPY' };
const fmtPrice = (p, currency = CURRENCY_BY_COUNTRY[state?.country] || 'USD') => {
  if (p == null || !Number.isFinite(Number(p))) return '—';
  try { return new Intl.NumberFormat('zh-CN', { style: 'currency', currency }).format(Number(p)); }
  catch { return `${currency} ${Number(p).toFixed(2)}`; }
};
const fmtPct = (p) => (p == null ? '—' : `${(Number(p) * 100).toFixed(1)}%`);

function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  const safeMessage = String(msg ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  t.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f97316" stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg><span>${safeMessage}</span>`;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3000);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function contextualToolArgs(tool) {
  const args = { ...(tool?.sampleArgs || {}) };
  const properties = tool?.properties || {};
  const asin = state.activeAsin || '';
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
  if ('asin' in properties || 'asin' in args) args.asin = asin;
  if ('asins' in properties || 'asins' in args) args.asins = asin ? [asin] : [];
  if ('primaryAsin' in properties || 'primaryAsin' in args) args.primaryAsin = asin;
  if ('country' in properties || 'country' in args) args.country = state.country;
  if (properties.start_date && !args.start_date) args.start_date = dateString(-14);
  if (properties.end_date && !args.end_date) args.end_date = dateString(0);
  if (properties.start_week && !args.start_week) args.start_week = dateString(-84);
  if (properties.end_week && !args.end_week) args.end_week = dateString(0);
  if (properties.start_month && !args.start_month) args.start_month = monthString(-5);
  if (properties.end_month && !args.end_month) args.end_month = monthString(0);
  const topKeyword = state.data?.keywords?.topTerm;
  if (topKeyword && ('keyword' in properties || 'keyword' in args) && !args.keyword) args.keyword = topKeyword;
  if (topKeyword && ('keywords' in properties || 'keywords' in args) && (!Array.isArray(args.keywords) || args.keywords.length === 0)) args.keywords = [topKeyword];
  return args;
}

// Master State
let state = {
  mainTab: 'asin', // 'asin' | 'compare' | 'keyword' | 'category' | 'breakout' | 'tools' | 'quota'
  country: 'US',
  loading: false,
  loadingMsg: '',

  // Tab 1: Single ASIN 360 & 62 Pipeline
  activeAsin: '',
  data: null,
  asinQueryError: null,
  asinSupplement: null,
  monthlyKeywordData: null,
  officialSupplementAsin: '',
  officialSupplementRecord: null,
  supplementLoading: false,
  supplementSaving: false,
  supplementError: '',
  asinSubTab: 'parent', // 'parent' | 'research' | 'overview' | 'matrix62' | 'traffic' | 'trends' | 'keywords' | 'variations' | 'ads'
  parentKeywordTrend: null,
  parentKeywordTrendTerm: '',
  parentKeywordTrendError: '',
  manifestFilterCategory: 'ALL',
  inspectingToolName: null,
  kwSearchQuery: '',
  keywordPage: 1,
  keywordPageSize: 100,
  cogs: 0,
  shippingCost: 0,

  // Tab 2: Compare
  compareInput: '',
  compareData: null,

  // Tab 3: Keyword Explorer
  keywordInput: '',
  keywordData: null,

  // Tab 4: Category Market
  categoryQuery: '',
  categoryCycleDate: (() => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`; })(),
  categoryData: null,

  // Tab 5: Breakout
  breakoutData: null,

  // Tab 6: 62 Tools Playground
  toolsCatalog: TOOLS_METADATA || [],
  selectedToolName: 'get_asin_info',
  toolFilterCategory: 'ALL',
  toolSearchQuery: '',
  toolArgsText: JSON.stringify({ asins: [], country: 'US' }, null, 2),
  toolExecutionResult: null,
  toolExecuting: false,

  // Tab 7: Quota & History
  quota: null,
  history: [],
};

function ensureExecutionManifest() {
  if (!state.data) return [];
  if (!Array.isArray(state.data.toolsExecutionManifest) || state.data.toolsExecutionManifest.length === 0) {
    state.data.toolsExecutionManifest = state.toolsCatalog.map((tool) => ({
      name: tool.name, category: tool.category, categoryName: tool.categoryName,
      summary: tool.summary, fullDesc: tool.fullDesc, status: 'AVAILABLE',
      latency: null, costCredits: 0, inputArgs: contextualToolArgs(tool), data: null, error: null,
    }));
    state.data.pipelineStats ||= {
      totalTools: state.toolsCatalog.length, autoRunCount: 0, executedCount: 0,
      failedCount: 0, standbyCount: state.toolsCatalog.length, totalCostCredits: 0, totalPipelineDuration: 0,
    };
  } else {
    state.data.toolsExecutionManifest.forEach((item) => {
      if (item.status === 'CASCADED') item.status = 'SUCCESS';
      if (item.status === 'STANDBY_READY') item.status = 'AVAILABLE';
      const responseStatus = Number(item.data?.status ?? item.data?.data?.status);
      const responseError = item.data?.data?.error ?? item.data?.error;
      if (item.status === 'SUCCESS' && ((Number.isFinite(responseStatus) && responseStatus >= 400) || responseError === true)) {
        item.status = 'ERROR';
        item.error = item.data?.data?.message || item.data?.message || (typeof responseError === 'string' ? responseError : '西柚 MCP 返回错误状态');
        state.data.errors = [...(state.data.errors || []).filter((entry) => entry.toolName !== item.name), { toolName: item.name, message: item.error }];
      }
    });
  }
  const manifest = state.data.toolsExecutionManifest;
  const stats = state.data.pipelineStats || (state.data.pipelineStats = {});
  stats.totalTools = manifest.length;
  stats.executedCount = manifest.filter((item) => item.status === 'SUCCESS').length;
  stats.failedCount = manifest.filter((item) => item.status === 'ERROR').length;
  stats.standbyCount = manifest.filter((item) => item.status === 'AVAILABLE').length;
  stats.totalCostCredits = manifest.reduce((sum, item) => sum + (Number(item.costCredits) || 0), 0);
  return manifest;
}

function refreshExecutionStats() {
  const manifest = ensureExecutionManifest();
  if (!state.data) return;
  const stats = state.data.pipelineStats || (state.data.pipelineStats = {});
  stats.totalTools = manifest.length;
  stats.executedCount = manifest.filter((item) => item.status === 'SUCCESS').length;
  stats.failedCount = manifest.filter((item) => item.status === 'ERROR').length;
  stats.standbyCount = manifest.filter((item) => item.status === 'AVAILABLE').length;
  stats.totalCostCredits = manifest.reduce((sum, item) => sum + (Number(item.costCredits) || 0), 0);
}

// =============================================================================
// Action Triggers
// =============================================================================
async function trigger62AsinDeepDive(asin, country = state.country) {
  const cleanAsin = (asin || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(cleanAsin)) {
    showToast('请输入有效的亚马逊 10 位 ASIN');
    return;
  }
  state.loading = true;
  state.loadingMsg = `正在调用西柚 MCP 查询 ASIN ${cleanAsin} 的商品详情和竞品指标...`;
  state.activeAsin = cleanAsin;
  state.country = country;
  state.asinSubTab = 'parent';
  state.data = null;
  state.monthlyKeywordData = null;
  state.asinQueryError = null;
  state.parentKeywordTrend = null;
  state.parentKeywordTrendTerm = '';
  state.parentKeywordTrendError = '';
  state.cogs = 0;
  state.shippingCost = 0;
  render();

  try {
    const res = await app.callServerTool({
      name: 'analyze_asin',
      arguments: {
        asin: cleanAsin,
        country,
        user_task: `查询 ASIN ${cleanAsin} 在 ${country} 站点的西柚竞品信息`,
      },
    });
    if (res?.isError || res?.structuredContent?.error) {
      throw new Error(res?.structuredContent?.error || res?.content?.[0]?.text || '西柚 MCP 查询失败');
    }
    if (res?.structuredContent?.data) {
      state.data = res.structuredContent.data;
      state.asinSupplement = res.structuredContent.supplement || null;
      state.officialSupplementAsin = cleanAsin;
      state.officialSupplementRecord = res.structuredContent.supplement || null;
      state.supplementError = '';
      state.keywordPage = 1;
      if (res.structuredContent.history) state.history = res.structuredContent.history;
      const stats = state.data.pipelineStats || {};
      if (state.data.dataStatus === 'NO_PRODUCT') {
        showToast(`没有获取到 ${cleanAsin} 的商品详情；请查看失败工具信息`);
      } else if (stats.failedCount > 0) {
        showToast(`ASIN ${cleanAsin} 已返回部分数据，${stats.failedCount} 项 MCP 查询失败`);
      } else {
        showToast(`ASIN ${cleanAsin} 的实时竞品数据已更新`);
      }
    } else {
      throw new Error('MCP 返回结果为空；请检查连接、额度和 ASIN 站点是否匹配');
    }
  } catch (err) {
    console.warn('ASIN analyze tool note:', err);
    state.asinQueryError = err.message || '西柚 MCP 查询失败，请稍后重试';
    showToast(`ASIN 查询失败: ${err.message || '请稍后重试'}`);
  } finally {
    state.loading = false;
    render();
  }
}

async function triggerMonthlyKeywordAnalysis() {
  if (!state.activeAsin) { showToast('请先查询 ASIN'); return; }
  const asin = state.activeAsin;
  const country = state.country;
  state.loading = true;
  state.loadingMsg = `正在读取 ${asin} 近三个月完整关键词库…此查询会消耗西柚点数`;
  render();
  try {
    const res = await app.callServerTool({
      name: 'load_monthly_asin_keywords',
      arguments: { asin, country, user_task: `查询 ASIN ${asin} 在 ${country} 站点的西柚竞品信息` },
    });
    if (res?.isError || res?.structuredContent?.error) throw new Error(res?.structuredContent?.error || res?.content?.[0]?.text || '月度关键词查询失败');
    const data = res?.structuredContent?.monthlyKeywordData;
    if (!data) throw new Error('西柚 MCP 未返回月度关键词数据');
    state.monthlyKeywordData = data;
    showToast(`已加载 ${fmtNum(data.loadedCount)} 个三个月关键词 · 消耗 ${fmtNum(data.costCredits)} 点`);
  } catch (err) {
    showToast(`月度关键词加载失败：${err.message || '查询失败'}`);
  } finally {
    state.loading = false;
    render();
  }
}

async function loadOfficialSupplement() {
  const asin = String(document.getElementById('officialSupplementAsin')?.value || '').trim().toUpperCase();
  const country = String(document.getElementById('officialSupplementCountry')?.value || state.country).trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(asin)) {
    state.supplementError = '请输入 10 位标准 ASIN。';
    const error = document.getElementById('supplementError');
    if (error) { error.textContent = state.supplementError; error.style.display = 'block'; }
    return;
  }
  state.officialSupplementAsin = asin;
  state.country = country;
  const globalCountrySelect = document.getElementById('countrySelect');
  if (globalCountrySelect) globalCountrySelect.value = country;
  state.supplementLoading = true;
  state.supplementError = '';
  const button = document.getElementById('btnLoadAsinSupplement');
  if (button) { button.disabled = true; button.textContent = '读取中…'; }
  try {
    const res = await app.callServerTool({ name: 'manage_asin_supplement', arguments: { action: 'get', asin, country } });
    if (res?.isError || res?.structuredContent?.error) throw new Error(res?.structuredContent?.error || res?.content?.[0]?.text || '读取补录记录失败');
    const record = res?.structuredContent?.record || null;
    state.officialSupplementRecord = record;
    if (state.activeAsin === asin && state.country === country) state.asinSupplement = record;
    document.querySelectorAll('.supplement-field').forEach((field) => { field.value = record?.fields?.[field.dataset.field] || ''; });
    const status = document.getElementById('supplementRecordStatus');
    if (status) {
      status.textContent = record ? `已保存 · ${record.updatedAt || ''}` : '尚无补录记录';
      status.style.color = record ? '#047857' : '#64748b';
    }
    const error = document.getElementById('supplementError');
    if (error) error.style.display = 'none';
    showToast(record ? `已读取 ${asin} 的补录记录` : `${asin} 暂无补录记录`);
  } catch (err) {
    state.supplementError = err.message || '读取补录记录失败';
    const error = document.getElementById('supplementError');
    if (error) { error.textContent = state.supplementError; error.style.display = 'block'; }
  } finally {
    state.supplementLoading = false;
    if (button) { button.disabled = false; button.textContent = '读取已存记录'; }
  }
}

async function saveOfficialSupplement() {
  const asin = String(document.getElementById('officialSupplementAsin')?.value || '').trim().toUpperCase();
  const country = String(document.getElementById('officialSupplementCountry')?.value || state.country).trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(asin)) {
    state.supplementError = '请输入 10 位标准 ASIN。';
    const error = document.getElementById('supplementError');
    if (error) { error.textContent = state.supplementError; error.style.display = 'block'; }
    return;
  }
  const fields = {};
  document.querySelectorAll('.supplement-field').forEach((field) => { fields[field.dataset.field] = field.value; });
  state.officialSupplementAsin = asin;
  state.country = country;
  const globalCountrySelect = document.getElementById('countrySelect');
  if (globalCountrySelect) globalCountrySelect.value = country;
  state.supplementSaving = true;
  const button = document.getElementById('btnSaveAsinSupplement');
  const status = document.getElementById('supplementRecordStatus');
  if (button) { button.disabled = true; button.textContent = '保存中…'; }
  if (status) status.textContent = '正在写入插件后端…';
  try {
    const res = await app.callServerTool({ name: 'manage_asin_supplement', arguments: { action: 'save', asin, country, fields } });
    if (res?.isError || res?.structuredContent?.error) throw new Error(res?.structuredContent?.error || res?.content?.[0]?.text || '保存补录记录失败');
    const record = res?.structuredContent?.record || null;
    state.officialSupplementRecord = record;
    if (state.activeAsin === asin && state.country === country) state.asinSupplement = record;
    state.supplementError = '';
    if (status) {
      status.textContent = record ? `已保存 · ${record.updatedAt || ''}` : '已保存';
      status.style.color = '#047857';
    }
    const error = document.getElementById('supplementError');
    if (error) error.style.display = 'none';
    showToast(`已将 ${asin} 补录保存到插件后端`);
  } catch (err) {
    state.supplementError = err.message || '保存补录记录失败';
    if (status) { status.textContent = '保存失败'; status.style.color = '#b91c1c'; }
    const error = document.getElementById('supplementError');
    if (error) { error.textContent = state.supplementError; error.style.display = 'block'; }
  } finally {
    state.supplementSaving = false;
    if (button) { button.disabled = false; button.textContent = '保存 ASIN 补录到插件后端'; }
  }
}

async function triggerCompareAnalysis(asinsStr, country = state.country) {
  const asins = (asinsStr || '')
    .split(/[,，\s]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^[A-Z0-9]{10}$/.test(s));

  if (asins.length < 2) {
    showToast('对比分析至少需要输入 2 个标准 10 位 ASIN');
    return;
  }

  state.loading = true;
  state.loadingMsg = `正在拉取 ${asins.join(' vs ')} 共有词库与竞争矩阵...`;
  render();

  try {
    const res = await app.callServerTool({
      name: 'compare_asins',
      arguments: { asins, country },
    });
    if (res?.structuredContent?.compareData) {
      state.compareData = res.structuredContent.compareData;
      showToast(`已完成 ${asins.length} 款竞品攻防矩阵对比`);
    }
  } catch (err) {
    showToast(`对比分析异常: ${err.message || '查询失败'}`);
  } finally {
    state.loading = false;
    render();
  }
}

async function triggerKeywordAnalysis(keyword, country = state.country) {
  const cleanKeyword = (keyword || '').trim();
  if (!cleanKeyword) {
    showToast('请输入有效的关键词');
    return;
  }

  state.loading = true;
  state.loadingMsg = `正在反查关键词 "${cleanKeyword}" ABA 排位与衍生词矩阵...`;
  render();

  try {
    const res = await app.callServerTool({
      name: 'analyze_keyword',
      arguments: { keyword: cleanKeyword, country },
    });
    if (res?.structuredContent?.keywordData) {
      state.keywordData = res.structuredContent.keywordData;
      showToast(`关键词 "${cleanKeyword}" 情报挖掘完成`);
    }
  } catch (err) {
    showToast(`关键词查询异常: ${err.message || '查询失败'}`);
  } finally {
    state.loading = false;
    render();
  }
}

async function triggerCategorySearch(query, country = state.country) {
  state.loading = true;
  state.loadingMsg = `正在检索 "${query || '大盘'}" 对应亚马逊类目市场体量...`;
  render();

  try {
    const res = await app.callServerTool({
      name: 'search_categories',
      arguments: { query: query || '', country, cycleDate: state.categoryCycleDate },
    });
    if (res?.structuredContent?.categoryData) {
      state.categoryData = res.structuredContent.categoryData;
      showToast(`类目检索完成，共 ${state.categoryData.categories.length} 个类目`);
    }
  } catch (err) {
    showToast(`类目检索异常: ${err.message || '查询失败'}`);
  } finally {
    state.loading = false;
    render();
  }
}

async function triggerBreakoutScan(country = state.country) {
  state.loading = true;
  state.loadingMsg = '正在扫描近期亚马逊黑马高爆发潜力爆款...';
  render();

  try {
    const res = await app.callServerTool({
      name: 'discover_breakouts',
      arguments: { country },
    });
    if (res?.structuredContent?.breakoutData) {
      state.breakoutData = res.structuredContent.breakoutData;
      showToast(`黑马雷达已捕获 ${state.breakoutData.products.length} 款爆发新品`);
    }
  } catch (err) {
    showToast(`黑马扫描异常: ${err.message || '查询失败'}`);
  } finally {
    state.loading = false;
    render();
  }
}

async function triggerDirectToolExecution(toolName, argsObj) {
  const directArgs = argsObj || {};
  if (toolName === 'get_parent_asin_keyword_traffic_trends') {
    state.parentKeywordTrend = null;
    state.parentKeywordTrendTerm = Array.isArray(directArgs.keywords) ? directArgs.keywords[0] || '' : '';
    state.parentKeywordTrendError = '';
    state.asinSubTab = 'parent';
  }
  state.toolExecuting = true;
  render();

  try {
    const tool = (state.toolsCatalog || []).find((item) => item.name === toolName);
    const toolArgs = { ...contextualToolArgs(tool), ...(argsObj || {}) };
    if (tool?.properties?.country || Object.prototype.hasOwnProperty.call(toolArgs, 'country')) toolArgs.country = state.country;
    if (state.activeAsin) {
      if ((tool?.properties?.asin || Object.prototype.hasOwnProperty.call(toolArgs, 'asin')) && !toolArgs.asin) toolArgs.asin = state.activeAsin;
      if ((tool?.properties?.asins || Object.prototype.hasOwnProperty.call(toolArgs, 'asins')) && (!Array.isArray(toolArgs.asins) || toolArgs.asins.length === 0)) toolArgs.asins = [state.activeAsin];
      if ((tool?.properties?.primaryAsin || Object.prototype.hasOwnProperty.call(toolArgs, 'primaryAsin')) && !toolArgs.primaryAsin) toolArgs.primaryAsin = state.activeAsin;
    }
    const res = await app.callServerTool({
      name: 'execute_mcp_tool',
      arguments: {
        tool_name: toolName,
        arguments: toolArgs,
        user_task: state.activeAsin ? `查询 ASIN ${state.activeAsin} 的西柚竞品数据` : `在西柚工具箱执行 ${toolName}`,
        intent_summary: tool?.summary || `执行西柚 MCP 工具 ${toolName}`,
      },
    });
    if (res?.isError || res?.structuredContent?.error) {
      throw new Error(res?.structuredContent?.error || res?.content?.[0]?.text || 'MCP 工具调用失败');
    }
    const resultData = res?.structuredContent?.mcpExecution?.result || res?.structuredContent || res;

    if (toolName === 'get_parent_asin_keyword_traffic_trends') {
      state.parentKeywordTrend = resultData;
      state.parentKeywordTrendError = '';
    }

    if (state.data) {
      const item = ensureExecutionManifest().find((m) => m.name === toolName);
      if (item) {
        item.status = 'SUCCESS';
        item.error = null;
        item.data = resultData;
        item.latency = res?.structuredContent?.mcpExecution?.duration ?? null;
        item.costCredits = res?.structuredContent?.mcpExecution?.costCredits ?? 0;
      }
      state.data.errors = (state.data.errors || []).filter((entry) => entry.toolName !== toolName);
    }
    refreshExecutionStats();

    state.toolExecutionResult = { success: true, data: resultData, time: new Date().toLocaleTimeString() };
    showToast(`MCP 原生工具 ${toolName} 执行成功`);
  } catch (err) {
    if (toolName === 'get_parent_asin_keyword_traffic_trends') state.parentKeywordTrendError = err.message || String(err);
    if (state.data) {
      const item = ensureExecutionManifest().find((m) => m.name === toolName);
      if (item) {
        item.status = 'ERROR';
        item.error = err.message || String(err);
      }
      state.data.errors = [...(state.data.errors || []).filter((entry) => entry.toolName !== toolName), { toolName, message: err.message || String(err) }];
      refreshExecutionStats();
    }
    state.toolExecutionResult = { success: false, error: err.message || String(err), time: new Date().toLocaleTimeString() };
    showToast(`MCP 执行报错: ${err.message || '未知异常'}`);
  } finally {
    state.toolExecuting = false;
    render();
  }
}

async function triggerRefreshQuota() {
  state.loading = true;
  state.loadingMsg = '正在同步西柚账户最新点数配额...';
  render();

  try {
    const res = await app.callServerTool({ name: 'get_quota', arguments: {} });
    if (res?.isError || res?.structuredContent?.error) throw new Error(res?.structuredContent?.error || res?.content?.[0]?.text || '额度查询失败');
    if (res?.structuredContent?.quota) {
      state.quota = res.structuredContent.quota;
      showToast('账户配额已同步');
    }
  } catch (err) {
    showToast(`配额刷新异常: ${err.message}`);
  } finally {
    state.loading = false;
    render();
  }
}

// =============================================================================
// UI Renderers (Crisp White Enterprise Theme)
// =============================================================================
function renderNavbar() {
  const remaining = state.quota?.monthly?.remaining != null ? fmtNum(state.quota.monthly.remaining) : (state.data?.quota?.monthlyRemaining != null ? fmtNum(state.data.quota.monthlyRemaining) : '—');
  return `
    <header style="background: #ffffff; border-bottom: 1px solid var(--border); padding: 12px 20px; display: flex; align-items: center; justify-content: space-between; position: sticky; top: 0; z-index: 50; box-shadow: var(--shadow-sm);">
      <div style="display: flex; align-items: center; gap: 12px;">
        <div style="width: 34px; height: 34px; border-radius: 9px; background: linear-gradient(135deg, #f97316 0%, #ea580c 100%); display: flex; align-items: center; justify-content: center; box-shadow: 0 3px 10px rgba(249, 115, 22, 0.25);">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.5"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
        </div>
        <div>
          <div style="font-size: 14.5px; font-weight: 800; color: #0f172a; letter-spacing: -0.3px; display: flex; align-items: center; gap: 8px;">
            西柚洞察 · 全维跨境情报总台
              <span class="badge badge-orange" style="font-size: 10px; padding: 2px 7px;">${state.toolsCatalog.length} 项工具可按需调用</span>
          </div>
          <div style="font-size: 11px; color: var(--text-muted); margin-top: 1px;">
            ASIN 商品详情 / 竞品指标 / 多 ASIN 对比 / 关键词与类目洞察
          </div>
        </div>
      </div>

      <div style="display: flex; align-items: center; gap: 10px;">
        <div style="background: #f8fafc; border: 1px solid var(--border); border-radius: 20px; padding: 4px 11px; display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--text-muted);">
          <span style="display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #10b981;"></span>
          <span>点数余额: <strong style="color: #0f172a; font-family: var(--font-mono);">${remaining}</strong></span>
        </div>

        <select id="countrySelect" style="background: #ffffff; border: 1px solid #cbd5e1; color: #0f172a; border-radius: var(--radius-sm); padding: 5px 10px; font-size: 12px; font-weight: 600; cursor: pointer; outline: none;">
          <option value="US" ${state.country === 'US' ? 'selected' : ''}>🇺🇸 美国 (US)</option>
          <option value="UK" ${state.country === 'UK' ? 'selected' : ''}>🇬🇧 英国 (UK)</option>
          <option value="DE" ${state.country === 'DE' ? 'selected' : ''}>🇩🇪 德国 (DE)</option>
          <option value="JP" ${state.country === 'JP' ? 'selected' : ''}>🇯🇵 日本 (JP)</option>
          <option value="CA" ${state.country === 'CA' ? 'selected' : ''}>🇨🇦 加拿大 (CA)</option>
          <option value="FR" ${state.country === 'FR' ? 'selected' : ''}>🇫🇷 法国 (FR)</option>
          <option value="IT" ${state.country === 'IT' ? 'selected' : ''}>🇮🇹 意大利 (IT)</option>
          <option value="ES" ${state.country === 'ES' ? 'selected' : ''}>🇪🇸 西班牙 (ES)</option>
        </select>
      </div>
    </header>
  `;
}

function renderMainTabs() {
  const tabs = [
    { id: 'asin', label: '🎯 ASIN 竞品分析', badge: 'MCP 实时查询' },
    { id: 'official', label: '🌐 西柚官网补录', badge: '在线操作' },
    { id: 'compare', label: '⚔️ 多竞品攻防PK', badge: '词库交集' },
    { id: 'keyword', label: '🔍 关键词与ABA', badge: '大盘拓词' },
    { id: 'category', label: '📈 类目大盘与竞争', badge: '市场体量' },
    { id: 'breakout', label: '🚀 黑马新品选品', badge: '高爆发' },
    { id: 'tools', label: '⚡ 62项全能工具箱', badge: '自由调用' },
    { id: 'quota', label: '💳 账户额度', badge: '监控' },
  ];

  return `
    <div style="background: #ffffff; border-bottom: 1px solid var(--border); padding: 8px 16px; overflow-x: auto; display: flex; gap: 6px; align-items: center;">
      ${tabs
        .map(
          (t) => `
        <button class="main-tab-btn" data-tab="${t.id}" style="
          background: ${state.mainTab === t.id ? '#fff7ed' : 'transparent'};
          border: 1px solid ${state.mainTab === t.id ? '#fdba74' : 'transparent'};
          color: ${state.mainTab === t.id ? '#c2410c' : '#475569'};
          padding: 6px 12px;
          border-radius: var(--radius-sm);
          font-weight: ${state.mainTab === t.id ? '700' : '500'};
          font-size: 12.5px;
          display: flex;
          align-items: center;
          gap: 6px;
          cursor: pointer;
          white-space: nowrap;
          transition: all 0.16s ease;
        ">
          <span>${t.label}</span>
          <span style="font-size: 10px; padding: 1px 6px; border-radius: 10px; background: ${state.mainTab === t.id ? '#f97316' : '#f1f5f9'}; color: ${state.mainTab === t.id ? '#ffffff' : '#64748b'};">${t.badge}</span>
        </button>
      `
        )
        .join('')}
    </div>
  `;
}

// -----------------------------------------------------------------------------
// Tab 1: ASIN 62-Tool Holographic Penetration Cockpit
// -----------------------------------------------------------------------------
function renderOfficialWorkspace() {
  const asin = state.officialSupplementAsin || state.activeAsin || '';
  const country = state.country || 'US';
  const record = state.officialSupplementRecord?.asin === asin && state.officialSupplementRecord?.country === country
    ? state.officialSupplementRecord
    : state.asinSupplement?.asin === asin && state.asinSupplement?.country === country ? state.asinSupplement : null;
  const fields = record?.fields || {};
  const input = (key, label, placeholder = '') => `<label style="display:grid; gap:5px; font-size:11px; color:#475569;">${escapeHtml(label)}<input class="supplement-field" data-field="${key}" type="text" value="${escapeHtml(fields[key] || '')}" placeholder="${escapeHtml(placeholder)}" style="width:100%; min-width:0; border:1px solid var(--border); border-radius:7px; padding:8px 9px; color:#0f172a; background:#fff;"></label>`;
  const textarea = (key, label, placeholder = '') => `<label style="display:grid; gap:5px; font-size:11px; color:#475569;">${escapeHtml(label)}<textarea class="supplement-field" data-field="${key}" rows="4" placeholder="${escapeHtml(placeholder)}" style="width:100%; min-width:0; resize:vertical; border:1px solid var(--border); border-radius:7px; padding:8px 9px; color:#0f172a; background:#fff; font:inherit;">${escapeHtml(fields[key] || '')}</textarea></label>`;
  const siteUrl = 'https://www.xydc.com/';

  return `<div style="padding:18px 20px; display:flex; flex-direction:column; gap:14px;">
    <section class="panel-card" style="padding:16px 18px; display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap;">
      <div><div style="font-size:17px; font-weight:850; color:#0f172a;">西柚官网 · ASIN 信息补录</div>
        <div style="font-size:11.5px; color:var(--text-muted); margin-top:4px;">在官网查询或核对商品信息，再把需要补充的字段保存到 Discover amzn 插件后端。手工数据与西柚 MCP 原始结果分开展示。</div></div>
      <a class="btn btn-primary btn-sm" href="${siteUrl}" target="_blank" rel="noopener noreferrer">在新标签打开西柚官网 ↗</a>
    </section>

    <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr)); gap:14px; align-items:start;">
      <section class="panel-card" style="overflow:hidden;">
        <div style="padding:12px 15px; border-bottom:1px solid var(--border); display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
          <div><strong style="font-size:13px; color:#0f172a;">西柚洞察官网</strong><div style="font-size:10.5px; color:var(--text-muted); margin-top:2px;">${siteUrl}</div></div>
          <button type="button" id="btnCopySupplementAsin" class="btn btn-secondary btn-sm">复制 ASIN</button>
        </div>
        <iframe title="西柚洞察官网" src="${siteUrl}" loading="lazy" referrerpolicy="no-referrer" style="width:100%; height:640px; display:block; border:0; background:#fff;"></iframe>
        <div style="padding:9px 12px; border-top:1px solid var(--border); background:#f8fafc; color:var(--text-muted); font-size:10.5px; line-height:1.5;">如果官网要求登录或此窗口没有显示，请使用上方按钮在新标签打开；登录状态由浏览器官网页面管理。</div>
      </section>

      <section class="panel-card" style="padding:15px; display:flex; flex-direction:column; gap:11px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div><strong style="font-size:13px; color:#0f172a;">人工补录商品字段</strong><div style="font-size:10.5px; color:var(--text-muted); margin-top:3px;">按 ASIN + 站点单独保存，重复保存会更新该记录。</div></div>
          <span id="supplementRecordStatus" style="font-size:10.5px; color:${record ? '#047857' : '#64748b'};">${record ? `已保存 · ${escapeHtml(record.updatedAt || '')}` : '尚无补录记录'}</span>
        </div>
        <div style="display:grid; grid-template-columns:minmax(0,1fr) 112px auto; gap:7px; align-items:end;">
          <label style="display:grid; gap:5px; font-size:11px; color:#475569;">ASIN<input id="officialSupplementAsin" type="text" value="${escapeHtml(asin)}" placeholder="输入 10 位 ASIN" style="width:100%; min-width:0; border:1px solid var(--border); border-radius:7px; padding:8px 9px; font-family:var(--font-mono); font-weight:700;"></label>
          <label style="display:grid; gap:5px; font-size:11px; color:#475569;">站点<select id="officialSupplementCountry" style="width:100%; border:1px solid var(--border); border-radius:7px; padding:8px 6px; background:#fff; color:#0f172a;">${['US','CA','UK','DE','FR','IT','ES','JP'].map(code=>`<option value="${code}" ${country===code?'selected':''}>${code}</option>`).join('')}</select></label>
          <button type="button" id="btnLoadAsinSupplement" class="btn btn-secondary btn-sm" ${state.supplementLoading ? 'disabled' : ''}>读取已存记录</button>
        </div>
        <div id="supplementError" role="alert" style="display:${state.supplementError ? 'block' : 'none'}; color:#991b1b; background:#fef2f2; border:1px solid #fecaca; border-radius:7px; padding:8px 10px; font-size:11px;">${escapeHtml(state.supplementError)}</div>
        <div style="display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px;">
          ${input('brand','品牌','官网品牌')}${input('title','商品标题','官网商品标题')}
          ${input('price','价格','如 42.00')}${input('stars','评分','如 4.8')}
          ${input('ratings','评价数','如 34484')}${input('bsr','BSR 排名','如 #1')}
        </div>
        ${input('category','类目路径','补录官网显示的类目')}
        ${textarea('productFacts','卖点 / 规格 / 变体补充','可记录规格、变体、商品要点或官网未被 MCP 返回的细节')}
        ${textarea('notes','补录备注','注明需复核的字段或数据口径')}
        ${input('sourceUrl','来源页面链接','粘贴西柚官网商品/报告页面 URL')}
        <button type="button" id="btnSaveAsinSupplement" class="btn btn-primary" ${state.supplementSaving ? 'disabled' : ''}>${state.supplementSaving ? '保存中…' : '保存 ASIN 补录到插件后端'}</button>
        <div style="font-size:10.5px; color:var(--text-dim); line-height:1.5;">保存位置为插件服务器当前店铺的数据目录；补录记录标记为“手工补录”，不会覆盖西柚 MCP 原始数据。</div>
      </section>
    </div>
  </div>`;
}

function renderResearch(data) {
  const keywords = data.keywords?.list || [];
  const organicRanks = keywords.map((kw) => Number(kw.organicRank)).filter((rank) => Number.isFinite(rank) && rank > 0);
  const rankBuckets = [
    { label: '自然 Top 3', count: organicRanks.filter((rank) => rank <= 3).length, color: '#059669' },
    { label: '自然 4–10', count: organicRanks.filter((rank) => rank >= 4 && rank <= 10).length, color: '#0284c7' },
    { label: '自然 11–20', count: organicRanks.filter((rank) => rank >= 11 && rank <= 20).length, color: '#7c3aed' },
    { label: '自然 21+', count: organicRanks.filter((rank) => rank > 20).length, color: '#94a3b8' },
    { label: '未返回自然位', count: Math.max(0, keywords.length - organicRanks.length), color: '#cbd5e1' },
  ];
  const maxRankBucket = Math.max(1, ...rankBuckets.map((item) => item.count));
  const topTrafficKeywords = [...keywords].filter((kw) => Number.isFinite(Number(kw.totalTraffic)))
    .sort((left, right) => Number(right.totalTraffic) - Number(left.totalTraffic)).slice(0, 10);
  const maxKeywordTraffic = Math.max(1, ...topTrafficKeywords.map((kw) => Number(kw.totalTraffic) || 0));
  const ranks = keywords.flatMap(kw => (kw.raw?.ranks || [])
    .filter(row => ['sp','sb','sbv','sor'].includes(String(row.position).toLowerCase()))
    .map(row => ({ ...row, term: kw.searchTerm, position: row.position.toUpperCase() })));
  const bars = ['SP','SB','SBV','SOR'].map(code => {
    const count = new Set(ranks.filter(row => row.position === code).map(row => row.term)).size;
    return `<div class="xy-bar"><b>${code}</b><meter min="0" max="${Math.max(1,keywords.length)}" value="${count}"></meter><span>${count} 词</span></div>`;
  });
  const rows = ranks.map(row => `<tr>${[row.term,row.position,row.totalRank,row.page,row.pageRank,row.rankTime].map(value => `<td>${escapeHtml(String(value ?? '—'))}</td>`).join('')}</tr>`);
  return `<div class="xy-research"><section><h3>子 ASIN 广告位覆盖</h3><p>本次返回 ${keywords.length} 个流量词，各位置按搜索词去重。</p>${bars.join('')}</section>
    <section><h3>自然排名区间分布</h3><p>基于当前已加载的 ${keywords.length} 个词；统计每个词返回的自然排名位置。</p>${rankBuckets.map((item)=>`<div class="xy-bar"><b>${escapeHtml(item.label)}</b><meter min="0" max="${maxRankBucket}" value="${item.count}" style="accent-color:${item.color};"></meter><span>${fmtNum(item.count)} 词</span></div>`).join('')}<p style="margin-top:8px;">这里统计排名词数量，不代表自然流量份额。</p></section>
    <section class="xy-observations"><h3>自然排名与搜索流量头部词</h3><p>展示西柚返回流量最高的 10 个搜索词。</p>${topTrafficKeywords.map((kw)=>`<div class="xy-bar"><b title="${escapeHtml(kw.searchTerm)}" style="max-width:210px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(kw.searchTerm)}</b><meter min="0" max="${maxKeywordTraffic}" value="${Number(kw.totalTraffic)||0}" style="accent-color:#0284c7;"></meter><span>${fmtNum(kw.totalTraffic)}${kw.organicRank==null?'':` · 自然 #${fmtNum(kw.organicRank)}`}</span></div>`).join('')}</section>
    ${renderTrendPanel('自然与广告流量走势','周度观测',data.traffic?.weeklyTrends || [],[
      { label:'自然流量', color:'#047857', value:r=>trendMetric(r,'organic') },
      { label:'广告流量', color:'#d97706', value:r=>trendMetric(r,'advertising') }])}
    <section class="xy-observations"><h3>广告位置观测明细</h3><p>${escapeHtml(data.asin)} · ${escapeHtml(data.country)} · ${rows.length} 条观测</p>
    ${rows.length ? `<div><table><thead><tr>${['搜索词','位置','总排名','页码','页内排名','采集时间'].map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '当前返回的关键词中没有广告排名观测。'}</section></div>`;
}

function renderMonthlyKeywordPanel(data) {
  if (!data || data.asin !== state.activeAsin) {
    return `<section class="panel-card" style="padding:14px 16px; display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
      <div><div style="font-size:12.5px; font-weight:750; color:#0f172a;">近三个月关键词历史库</div><div style="font-size:10.5px; color:var(--text-muted); margin-top:3px;">按需加载完整月度关键词和排名观测；会消耗西柚 MCP 点数。</div></div>
      <button type="button" id="btnLoadMonthlyKeywords" class="btn btn-secondary btn-sm">加载近三个月关键词</button>
    </section>`;
  }
  const countFor = (type) => Number(data.searchTermCount?.find((item) => item.type === type)?.count) || 0;
  const top = [...(data.list || [])].sort((left, right) => Number(right.totalTraffic) - Number(left.totalTraffic)).slice(0, 10);
  const maxTraffic = Math.max(1, ...top.map((item) => Number(item.totalTraffic) || 0));
  const organicRanks = (data.list || []).map((item) => Number(item.organicRank)).filter((rank) => Number.isFinite(rank) && rank > 0);
  const rankBands = [
    { label: '自然 Top 3', count: organicRanks.filter((rank) => rank <= 3).length, color: '#059669' },
    { label: '自然 4–10', count: organicRanks.filter((rank) => rank >= 4 && rank <= 10).length, color: '#0284c7' },
    { label: '自然 11+', count: organicRanks.filter((rank) => rank > 10).length, color: '#7c3aed' },
  ];
  const maxBand = Math.max(1, ...rankBands.map((item) => item.count));
  const period = data.queryPeriod ? `${data.queryPeriod.startMonth || ''} 至 ${data.queryPeriod.endMonth || ''}` : '西柚返回周期';
  return `<section class="panel-card" style="padding:14px 16px; display:flex; flex-direction:column; gap:12px;">
    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
      <div><div style="font-size:12.5px; font-weight:750; color:#0f172a;">近三个月关键词历史库 · ${escapeHtml(period)}</div><div style="font-size:10.5px; color:var(--text-muted); margin-top:3px;">已载入 ${fmtNum(data.loadedCount)} / ${fmtNum(data.total)} 词 · ${fmtNum(data.pagesLoaded)} 页 · ${fmtNum(data.costCredits)} credits</div></div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;"><button type="button" id="btnExportMonthlyKeywords" class="btn btn-secondary btn-sm">导出完整词库 CSV</button><button type="button" id="btnLoadMonthlyKeywords" class="btn btn-secondary btn-sm">重新加载</button></div>
    </div>
    <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(135px,1fr)); gap:8px;">
      ${[['月度关键词总数',countFor('all'),'#2563eb'],['自然排名词',countFor('organic'),'#059669'],['广告排名词',countFor('advertising'),'#ea580c']].map(([label,value,color])=>`<div style="background:#f8fafc; border:1px solid var(--border); border-radius:7px; padding:9px 10px;"><div style="font-size:10.5px; color:var(--text-muted);">${label}</div><div style="font-size:17px; font-weight:800; color:${color}; margin-top:3px;">${fmtNum(value)}</div></div>`).join('')}
    </div>
    <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr)); gap:14px;">
      <div><div style="font-size:11.5px; font-weight:700; color:#334155; margin-bottom:8px;">月度自然排名区间 · 当前已加载词</div><div style="display:flex; flex-direction:column; gap:8px;">${rankBands.map((item)=>`<div style="display:grid; grid-template-columns:85px 1fr 58px; gap:7px; align-items:center; font-size:10.5px;"><span>${item.label}</span><span style="height:8px; border-radius:99px; background:#f1f5f9; overflow:hidden;"><i style="display:block; width:${Math.max(item.count?2:0,item.count/maxBand*100)}%; height:100%; background:${item.color};"></i></span><strong style="text-align:right;">${fmtNum(item.count)}</strong></div>`).join('')}</div></div>
      <div><div style="font-size:11.5px; font-weight:700; color:#334155; margin-bottom:8px;">三个月总流量头部词</div><div style="display:flex; flex-direction:column; gap:7px;">${top.map((item)=>`<div style="display:grid; grid-template-columns:minmax(90px,1fr) minmax(50px,1.4fr) 72px; gap:7px; align-items:center; font-size:10.5px;"><span title="${escapeHtml(item.searchTerm)}" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(item.searchTerm)}</span><span style="height:7px; border-radius:99px; background:#f1f5f9; overflow:hidden;"><i style="display:block; width:${Math.max(Number(item.totalTraffic)?2:0,Number(item.totalTraffic||0)/maxTraffic*100)}%; height:100%; background:#0284c7;"></i></span><strong style="text-align:right; font-family:var(--font-mono);">${fmtNum(item.totalTraffic)}</strong></div>`).join('')}</div></div>
    </div>
    <div style="font-size:10px; color:var(--text-dim);">自然词数与广告词数可能有交集，不能相加当作独立关键词总数。流量为西柚估算指标，不等于 Amazon Ads 曝光或点击。</div>
  </section>`;
}

function extractTrendRows(value) {
  const queue = [value];
  const seen = new Set();
  const rowKeys = ['date', 'day', 'month', 'week', 'startDate', 'weekStartDate', 'startWeek', 'snapshotDate', 'timestamp', 'cycleDate', 'dateRange'];
  const childKeys = ['dailyTrends', 'trendData', 'trends', 'trendList', 'points', 'periods', 'days', 'daily', 'months', 'records', 'rows', 'list', 'items', 'series', 'data', 'result'];
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);
    if (Array.isArray(current)) {
      const rows = current.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
      if (rows.some((item) => rowKeys.some((key) => item[key] != null))) return rows;
      queue.push(...current);
      continue;
    }
    if (rowKeys.some((key) => current[key] != null)) return [current];
    childKeys.forEach((key) => { if (current[key] && typeof current[key] === 'object') queue.push(current[key]); });
  }
  return [];
}

function renderParentDeepDive(data) {
  const report = data.parentDeepDive;
  if (!report) {
    return `<section class="panel-card" style="padding: 24px; display: grid; gap: 10px; color: #475569;">
      <strong style="font-size: 15px; color: #0f172a;">这条缓存记录还没有父体深挖数据</strong>
      <span style="font-size: 12px; line-height: 1.7;">重新查询 ASIN 后，插件会读取变体、批量补齐子体价格/订单/流量，并生成父体关键词和趋势图。旧缓存不会用空值伪装成完整报告。</span>
      <div><button class="btn btn-primary btn-sm" id="btnRefreshParentDeepDive">重新查询并生成父体报告</button></div>
    </section>`;
  }

  const traffic = report.traffic || {};
  const completeness = report.completeness || {};
  const variants = Array.isArray(report.childRows) ? report.childRows : [];
  const keywords = Array.isArray(report.keywords) ? report.keywords : [];
  const trendRows = Array.isArray(report.trafficTrends) ? report.trafficTrends : [];
  const totalVariantsTraffic = variants.reduce((sum, row) => sum + (Number.isFinite(Number(row.totalTraffic)) ? Number(row.totalTraffic) : 0), 0);
  const topVariants = [...variants].filter((row) => row.totalTraffic != null && Number.isFinite(Number(row.totalTraffic)))
    .sort((a, b) => Number(b.totalTraffic) - Number(a.totalTraffic)).slice(0, 8);
  const topKeywords = keywords.filter((row) => row.totalTraffic != null && Number.isFinite(Number(row.totalTraffic))).slice(0, 8);
  const maxVariantTraffic = Math.max(1, ...topVariants.map((row) => Number(row.totalTraffic) || 0));
  const maxKeywordTraffic = Math.max(1, ...topKeywords.map((row) => Number(row.totalTraffic) || 0));
  const currency = CURRENCY_BY_COUNTRY[data.country] || 'USD';
  const orderText = (value) => value == null || value === '' ? '—' : Number.isFinite(Number(value)) ? fmtNum(value) : escapeHtml(value);
  const periodText = traffic.period?.startDate && traffic.period?.endDate
    ? `${traffic.period.startDate} 至 ${traffic.period.endDate}`
    : '西柚最近可用周期';
  const metricCard = (label, value, caption, color = '#0f172a') => `<div style="background:#fff; border:1px solid var(--border); border-radius:10px; padding:14px 16px; min-width:0; box-shadow:var(--shadow-sm);">
    <div style="font-size:11px; color:var(--text-muted);">${escapeHtml(label)}</div><div style="font-size:21px; font-weight:850; color:${color}; margin-top:4px; overflow-wrap:anywhere;">${value}</div><div style="font-size:10.5px; color:var(--text-dim); margin-top:4px;">${escapeHtml(caption || '')}</div>
  </div>`;
  const moduleStatuses = (completeness.modules || []).map((item) => `<span style="display:inline-flex; align-items:center; gap:5px; padding:4px 8px; border-radius:999px; background:${item.status === 'SUCCESS' ? '#ecfdf5' : item.status === 'ERROR' ? '#fef2f2' : '#f8fafc'}; color:${item.status === 'SUCCESS' ? '#047857' : item.status === 'ERROR' ? '#b91c1c' : '#64748b'}; border:1px solid ${item.status === 'SUCCESS' ? '#a7f3d0' : item.status === 'ERROR' ? '#fecaca' : '#e2e8f0'}; font-size:10.5px;"><b>${item.status === 'SUCCESS' ? '✓' : item.status === 'ERROR' ? '!' : '·'}</b>${escapeHtml(item.label)}</span>`).join('');
  const bars = (rows, getLabel, getValue, maxValue, color) => rows.length ? rows.map((row) => {
    const value = Number(getValue(row)) || 0;
    const width = Math.max(value > 0 ? 2 : 0, Math.min(100, value / maxValue * 100));
    return `<div style="display:grid; grid-template-columns:minmax(110px, 1.2fr) minmax(90px, 2fr) 60px; gap:9px; align-items:center; font-size:11px;">
      <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#334155;" title="${escapeHtml(getLabel(row))}">${escapeHtml(getLabel(row))}</span>
      <span style="height:9px; background:#f1f5f9; border-radius:999px; overflow:hidden;"><i style="display:block; width:${width}%; height:100%; border-radius:inherit; background:${color};"></i></span>
      <strong style="text-align:right; color:#0f172a; font-family:var(--font-mono);">${fmtNum(value)}</strong>
    </div>`;
  }).join('') : '<div style="padding:24px 12px; text-align:center; color:var(--text-muted); font-size:12px;">西柚 MCP 暂未返回可绘制数据</div>';
  const rankText = (row) => (row.rankObservations || []).slice(0, 3).map((rank) => {
    const place = rank.totalRank != null ? `#${fmtNum(rank.totalRank)}` : rank.page != null && rank.pageRank != null ? `P${rank.page}-${rank.pageRank}` : '有排名';
    const time = rank.rankTime ? ` · ${String(rank.rankTime).replace('T', ' ').slice(5, 16)}` : '';
    return `${rank.asin || ''} ${rank.position || ''} ${place}${time}`.trim();
  }).join('；');
  const pendingRows = completeness.pendingChildren || [];
  const trendPoints = extractTrendRows(state.parentKeywordTrend);

  return `<div style="display:flex; flex-direction:column; gap:14px;">
    <section class="panel-card" style="padding:16px 18px; display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap;">
      <div><div style="font-size:16px; font-weight:850; color:#0f172a;">父体深挖报告 <span class="badge badge-cyan">${escapeHtml(data.country || 'US')} 站</span></div>
      <div style="font-size:11px; color:var(--text-muted); margin-top:5px;">输入 ASIN ${escapeHtml(report.inputAsin || data.asin)} · 父体 ${escapeHtml(report.parentAsin || '—')} · 结果更新时间 ${escapeHtml(data.analyzedAt || '—')}</div></div>
      <button class="btn btn-secondary btn-sm" id="btnRefreshParentDeepDive">重新查询</button>
    </section>

    <section style="display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px;">
      ${metricCard('父体 7 天总流量', fmtNum(traffic.totalTraffic), periodText, '#0284c7')}
      ${metricCard('自然流量', `${fmtNum(traffic.organicTraffic)} · ${fmtPct(traffic.organicRatio)}`, '父体自然流量占比', '#059669')}
      ${metricCard('广告流量', `${fmtNum(traffic.adTraffic)} · ${fmtPct(traffic.adRatio)}`, '父体广告流量占比', '#ea580c')}
      ${metricCard('父体子体数', fmtNum(report.childCount), `本次明细 ${fmtNum(completeness.queriedChildCount)} 个`, '#7c3aed')}
      ${metricCard('关键词覆盖', fmtNum(report.keywordCount), `自然 ${fmtNum(report.naturalKeywordCount)} · 广告 ${fmtNum(report.advertisingKeywordCount)}`, '#2563eb')}
      ${metricCard('输入 ASIN 大类 BSR', report.bsr?.rank == null ? '—' : `#${fmtNum(report.bsr.rank)}`, report.bsr?.category || '西柚未返回类目', '#e11d48')}
    </section>

    <section class="panel-card" style="padding:14px 16px; display:flex; flex-direction:column; gap:10px;">
      <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; align-items:center;">
        <strong style="font-size:12px; color:#0f172a;">数据完整度 · 核心模块 ${fmtNum(completeness.completeModules)} / ${fmtNum(completeness.totalModules)}</strong>
        <span style="font-size:10.5px; color:var(--text-muted);">子体信息 ${fmtNum(completeness.infoCount)}/${fmtNum(completeness.childCount)} · 流量 ${fmtNum(completeness.trafficCount)}/${fmtNum(completeness.childCount)} · 订单 ${fmtNum(completeness.orderCount)}/${fmtNum(completeness.childCount)}</span>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:6px;">${moduleStatuses || '<span style="color:var(--text-muted);font-size:11px;">暂无模块状态</span>'}</div>
    </section>

    ${report.diagnostics?.length || report.warnings?.length ? `<section style="display:grid; gap:7px;">
      ${(report.diagnostics || []).map((item) => `<div style="border:1px solid #fed7aa; background:#fff7ed; color:#9a3412; border-radius:8px; padding:10px 13px; font-size:11.5px; line-height:1.55;">${escapeHtml(item)}</div>`).join('')}
      ${(report.warnings || []).map((item) => `<div style="border:1px solid #fde68a; background:#fffbeb; color:#92400e; border-radius:8px; padding:10px 13px; font-size:11.5px; line-height:1.55;">西柚返回提示：${escapeHtml(typeof item === 'string' ? item : JSON.stringify(item))}</div>`).join('')}
    </section>` : ''}

    <section style="display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr)); gap:12px;">
      ${renderTrendPanel('父体自然与广告流量走势', 'get_parent_asin_traffic_trends · 近 30 天', trendRows, [
        { label:'自然流量', color:'#059669', value:(row)=>trendMetric(row,'organic') },
        { label:'广告流量', color:'#f97316', value:(row)=>trendMetric(row,'advertising') },
      ], { height:230, emptyLabel:'西柚 MCP 暂未返回可绘制的父体历史点' })}
      <section class="panel-card" style="padding:16px; min-width:0;">
        <div style="font-size:13.5px; font-weight:750; color:#0f172a;">子体流量贡献 TOP 8</div>
        <div style="font-size:10.5px; color:var(--text-muted); margin:3px 0 12px;">按 get_asin_traffic 返回的近 7 天子体流量排序 · 子体合计 ${fmtNum(totalVariantsTraffic)}</div>
        <div style="display:flex; flex-direction:column; gap:10px;">${bars(topVariants, (row)=>`${row.asin}${row.color ? ` · ${row.color}` : ''}`, (row)=>row.totalTraffic, maxVariantTraffic, '#3b82f6')}</div>
      </section>
      <section class="panel-card" style="padding:16px; min-width:0;">
        <div style="font-size:13.5px; font-weight:750; color:#0f172a;">核心关键词流量 TOP 8</div>
        <div style="font-size:10.5px; color:var(--text-muted); margin:3px 0 12px;">父体反查词 · 搜索词流量不等同于广告花费或销量</div>
        <div style="display:flex; flex-direction:column; gap:10px;">${bars(topKeywords, (row)=>row.searchTerm, (row)=>row.totalTraffic, maxKeywordTraffic, '#8b5cf6')}</div>
      </section>
      <section class="panel-card" style="padding:16px; min-width:0; display:grid; grid-template-columns:190px 1fr; gap:12px; align-items:center;">
        <div style="text-align:center;">${traffic.organicRatio == null ? '<div style="padding:28px 8px; color:var(--text-muted); font-size:11px;">暂无流量结构</div>' : renderDonutSvg(traffic.organicRatio)}<div style="font-size:10.5px; color:var(--text-muted);">父体自然 / 广告流量比例</div></div>
        <div style="display:grid; gap:9px; font-size:11.5px;">
          ${(traffic.distribution || []).map((row)=>`<div style="display:flex; justify-content:space-between; gap:10px; border-bottom:1px solid var(--border-subtle); padding-bottom:6px;"><span>${escapeHtml(String(row.source).toUpperCase())}</span><strong>${fmtNum(row.traffic)} · ${fmtPct(row.shareOfTotalTraffic)}</strong></div>`).join('') || '<span style="color:var(--text-muted);">暂无位置拆分数据</span>'}
          <div style="font-size:10px; line-height:1.5; color:var(--text-dim);">流量结构来自西柚父体概览；不代表 Seller Central 广告展示、点击或花费数据。</div>
        </div>
      </section>
    </section>

    <section class="panel-card" style="padding:16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
        <div><div style="font-size:13.5px; font-weight:800; color:#0f172a;">全部子体明细 (${fmtNum(variants.length)} / ${fmtNum(report.childCount)})</div><div style="font-size:10.5px; color:var(--text-muted); margin-top:3px;">价格与颜色来自商品和变体数据；流量占比按本次已读取子体流量计算。</div></div>
      </div>
      <div style="overflow:auto; max-height:420px; border:1px solid var(--border); border-radius:8px;">
        <table style="width:100%; min-width:900px; border-collapse:collapse; font-size:11.5px;">
          <thead style="position:sticky; top:0; background:#f8fafc; z-index:1;"><tr style="text-align:left; color:var(--text-muted); border-bottom:1px solid var(--border);">${['子体 ASIN','颜色 / 变体','价格','近 7 天流量','子体占比','自然流量','广告流量','近 30 天订单','数据状态'].map((label)=>`<th style="padding:9px 10px; white-space:nowrap;">${label}</th>`).join('')}</tr></thead>
          <tbody>${variants.map((row)=>`<tr style="border-bottom:1px solid var(--border-subtle); background:${row.asin === report.inputAsin ? '#fffaf5' : '#fff'};">
            <td style="padding:9px 10px; font-family:var(--font-mono); font-weight:700;">${escapeHtml(row.asin)}${row.asin === report.inputAsin ? ' <span class="badge badge-orange">输入</span>' : ''}</td>
            <td style="padding:9px 10px;">${escapeHtml(row.color || '—')}</td><td style="padding:9px 10px;">${fmtPrice(row.price, currency)}</td>
            <td style="padding:9px 10px; font-weight:750; color:#0284c7;">${fmtNum(row.totalTraffic)}</td><td style="padding:9px 10px;">${fmtPct(row.parentTrafficShare)}</td>
            <td style="padding:9px 10px; color:#059669;">${fmtNum(row.organicTraffic)}</td><td style="padding:9px 10px; color:#ea580c;">${fmtNum(row.adTraffic)}</td>
            <td style="padding:9px 10px;">${orderText(row.last30dOrders)}</td><td style="padding:9px 10px;">${row.dataGaps?.length ? `<span style="color:#b45309;">缺 ${escapeHtml(row.dataGaps.join('、'))}</span>` : '<span style="color:#047857;">完整</span>'}</td>
          </tr>`).join('') || '<tr><td colspan="9" style="padding:20px; text-align:center; color:var(--text-muted);">西柚 MCP 未返回子体数据</td></tr>'}</tbody>
        </table>
      </div>
    </section>

    <section class="panel-card" style="padding:16px;">
      <div style="display:flex; justify-content:space-between; align-items:flex-end; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
        <div><div style="font-size:13.5px; font-weight:800; color:#0f172a;">父体核心词与排名观测 (${fmtNum(keywords.length)} / ${fmtNum(report.keywordCount)})</div><div style="font-size:10.5px; color:var(--text-muted); margin-top:3px;">含 ABA 周搜索量和频率排名；点击“查词位走势”可读取父体最近 30 天分时/逐日位置趋势。</div></div>
      </div>
      <div style="overflow:auto; max-height:520px; border:1px solid var(--border); border-radius:8px;">
        <table style="width:100%; min-width:1040px; border-collapse:collapse; font-size:11.5px;">
          <thead style="position:sticky; top:0; background:#f8fafc; z-index:1;"><tr style="text-align:left; color:var(--text-muted); border-bottom:1px solid var(--border);">${['搜索词','近 7 天流量','占父体流量','自然 / 广告','ABA 周搜索量','ABA 排名','覆盖子体','最新位置观测','走势'].map((label)=>`<th style="padding:9px 10px; white-space:nowrap;">${label}</th>`).join('')}</tr></thead>
          <tbody>${keywords.map((row)=>`<tr style="border-bottom:1px solid var(--border-subtle);">
            <td style="padding:9px 10px; font-weight:650;">${escapeHtml(row.searchTerm)}${row.searchTermZh ? `<div style="font-size:10px; color:var(--text-dim); margin-top:2px;">${escapeHtml(row.searchTermZh)}</div>` : ''}</td>
            <td style="padding:9px 10px; font-weight:750; color:#0284c7;">${fmtNum(row.totalTraffic)}</td><td style="padding:9px 10px;">${fmtPct(row.trafficRatio)}</td>
            <td style="padding:9px 10px; white-space:nowrap;"><span style="color:#059669;">${fmtNum(row.organicTraffic)}</span> / <span style="color:#ea580c;">${fmtNum(row.adTraffic)}</span></td>
            <td style="padding:9px 10px;">${fmtNum(row.weeklySearchVolume)}</td><td style="padding:9px 10px;">${fmtNum(row.searchFrequencyRank)}</td><td style="padding:9px 10px;">${fmtNum(row.asinCount)}</td>
            <td style="padding:9px 10px; max-width:360px; white-space:normal; color:#475569;">${escapeHtml(rankText(row) || '暂无排名记录')}</td>
            <td style="padding:9px 10px;"><button class="btn btn-secondary btn-sm parent-keyword-trend-btn" data-keyword="${escapeHtml(row.searchTerm)}">查词位走势</button></td>
          </tr>`).join('') || '<tr><td colspan="9" style="padding:20px; text-align:center; color:var(--text-muted);">西柚 MCP 未返回父体关键词</td></tr>'}</tbody>
        </table>
      </div>
    </section>

    ${state.parentKeywordTrendTerm ? `<section class="panel-card" style="padding:16px; display:flex; flex-direction:column; gap:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;"><div><div style="font-size:13.5px; font-weight:800; color:#0f172a;">“${escapeHtml(state.parentKeywordTrendTerm)}” 词位走势</div><div style="font-size:10.5px; color:var(--text-muted); margin-top:3px;">父体范围 · 西柚 MCP 最近 30 天查询</div></div><span class="badge ${state.parentKeywordTrendError ? 'badge-rose' : 'badge-cyan'}">${state.parentKeywordTrendError ? '查询失败' : state.toolExecuting ? '查询中' : '按需查询'}</span></div>
      ${state.parentKeywordTrendError ? `<div role="alert" style="padding:10px 12px; background:#fef2f2; border:1px solid #fecaca; color:#991b1b; border-radius:7px; font-size:11.5px;">${escapeHtml(state.parentKeywordTrendError)}</div>` : renderTrendPanel('自然与广告流量轨迹', 'get_parent_asin_keyword_traffic_trends', trendPoints, [
        { label:'自然流量', color:'#059669', value:(row)=>trendMetric(row,'organic') },
        { label:'广告流量', color:'#f97316', value:(row)=>trendMetric(row,'advertising') },
        { label:'总流量', color:'#2563eb', value:(row)=>trendMetric(row,'totalTraffic') },
      ], { height:220, emptyLabel:state.toolExecuting ? '正在查询关键词走势…' : '西柚 MCP 暂未返回该词的可绘制历史点' })}
    </section>` : ''}

    ${pendingRows.length || completeness.unqueriedAsins?.length ? `<section class="panel-card" style="padding:15px 16px; border-color:#fde68a;">
      <div style="font-size:13px; font-weight:800; color:#92400e;">待补查 ASIN (${fmtNum(pendingRows.length + (completeness.unqueriedAsins || []).length)})</div>
      <div style="font-size:10.5px; color:#a16207; margin:4px 0 9px;">只列出本次 ASIN 所属父体中缺失的指标；不会将缺失值当成 0。</div>
      <div style="display:flex; flex-wrap:wrap; gap:6px;">${pendingRows.map((row)=>`<span style="padding:5px 8px; border-radius:6px; background:#fffbeb; border:1px solid #fde68a; font-size:10.5px; color:#92400e;"><b>${escapeHtml(row.asin)}</b> · ${escapeHtml(row.missing.join('、'))}</span>`).join('')}${(completeness.unqueriedAsins || []).map((asin)=>`<span style="padding:5px 8px; border-radius:6px; background:#fef2f2; border:1px solid #fecaca; font-size:10.5px; color:#991b1b;"><b>${escapeHtml(asin)}</b> · 超出批量上限</span>`).join('')}</div>
    </section>` : ''}
  </div>`;
}

function renderTabAsin() {
  const d = state.data || {};
  const p = d.product || {};
  const t = d.traffic || {};
  const s = d.sales || {};
  const b = d.bsr || {};
  const k = d.keywords || { list: [] };
  const v = d.variations || { childAsins: [] };
  const ad = d.adOverview || {};
  const parentTrafficMix = Array.isArray(ad.trafficDistribution) ? ad.trafficDistribution : [];
  const parentTrafficMixTotal = parentTrafficMix.reduce((sum, row) => sum + (Number(row.traffic) || 0), 0);
  const infoChanges = Array.isArray(p.infoChanges) ? p.infoChanges : [];
  const adChanges = Array.isArray(ad.adChanges) ? ad.adChanges : [];
  const supplement = state.asinSupplement?.asin === d.asin && state.asinSupplement?.country === d.country ? state.asinSupplement : null;
  const supplementFields = supplement?.fields || {};
  const supplementLabels = { brand:'品牌', title:'商品标题', price:'价格', stars:'评分', ratings:'评价数', bsr:'BSR', category:'类目路径', productFacts:'卖点 / 规格 / 变体', notes:'备注', sourceUrl:'来源链接' };
  const supplementEntries = Object.entries(supplementFields).filter(([, value]) => String(value || '').trim());
  const parentKeywords = Array.isArray(ad.parentKeywords) ? ad.parentKeywords : [];
  const dailyTraffic = Array.isArray(t.dailyTrends) ? t.dailyTrends : [];
  const orderTrends = Array.isArray(s.orderTrends) ? s.orderTrends : [];
  const bsrTrends = Array.isArray(b.bsrTrends) ? b.bsrTrends : [];
  const infoTrends = Array.isArray(p.infoTrends) ? p.infoTrends : [];
  const keywordTrends = Array.isArray(k.keywordCountTrends) ? k.keywordCountTrends : [];
  const placementCodes = ['or', 'ac', 'oor', 'sp', 'sb', 'sbv', 'sor'];
  const placementLabels = { or: 'OR', ac: 'AC', oor: 'OOR', sp: 'SP', sb: 'SB', sbv: 'SBV', sor: 'SOR' };
  const placementKeywords = placementCodes.map((code) => {
    const matched = (k.list || []).filter((keyword) => (keyword.raw?.ranks || []).some((rank) => String(rank.position || '').toLowerCase() === code));
    const rankValues = matched.flatMap((keyword) => keyword.raw?.ranks || [])
      .filter((rank) => String(rank.position || '').toLowerCase() === code)
      .map((rank) => trendNumber(rank, ['totalRank', 'pageRank', 'rank', 'positionRank'])).filter((rank) => rank != null);
    return { code, count: matched.length, bestRank: rankValues.length ? Math.min(...rankValues) : null };
  });
  const campaignRows = (Array.isArray(ad.campaigns) ? ad.campaigns : []).map((campaign) => {
    const variation = (Array.isArray(campaign.variations) ? campaign.variations : []).find((item) => String(item.asin || '').toUpperCase() === String(d.asin || '').toUpperCase());
    return {
      id: campaign.id || campaign.campaignId || '',
      name: campaign.name || campaign.campaignName || campaign.id || '未命名活动',
      type: String(campaign.type || campaign.campaignType || '').toLowerCase(),
      traffic: Number(campaign.traffic ?? campaign.totalTraffic) || 0,
      parentShare: Number(campaign.shareOfParentAdTraffic ?? campaign.trafficShare) || 0,
      currentAsinTraffic: Number(variation?.traffic) || 0,
      currentAsinShare: Number(variation?.shareOfCampaignTraffic) || 0,
    };
  }).sort((left, right) => right.traffic - left.traffic);
  const campaignTypeTotals = ['sp','sb','sbv'].map((type) => ({
    type,
    label: type.toUpperCase(),
    count: campaignRows.filter((row) => row.type === type).length,
    traffic: campaignRows.filter((row) => row.type === type).reduce((sum, row) => sum + row.traffic, 0),
    color: type === 'sp' ? '#2563eb' : type === 'sb' ? '#7c3aed' : '#db2777',
  }));
  const campaignPeriodText = ad.campaignsPeriod?.startDate && ad.campaignsPeriod?.endDate
    ? `${ad.campaignsPeriod.startDate} 至 ${ad.campaignsPeriod.endDate}` : '西柚近 30 天活动周期';
  const maxCampaignTypeTraffic = Math.max(1, ...campaignTypeTotals.map((item) => item.traffic));
  const maxCampaignTraffic = Math.max(1, ...campaignRows.map((row) => row.traffic));
  const campaignTrendData = Array.isArray(ad.campaignTrends) ? ad.campaignTrends : [];
  const campaignTrendDates = [...new Set(campaignTrendData.flatMap((campaign) => (campaign.trends || []).map((row) => row.date).filter(Boolean)))].sort();
  const campaignTrendRows = campaignTrendDates.map((date) => {
    const row = { date };
    campaignTrendData.forEach((campaign) => {
      row[campaign.id] = (campaign.trends || []).find((item) => item.date === date)?.traffic ?? null;
    });
    return row;
  });
  const campaignTrendSeries = campaignTrendData.map((campaign) => ({
    label: campaignRows.find((row) => row.id === campaign.id)?.name || `${String(campaign.type || '').toUpperCase()} ${campaign.id}`,
    color: campaign.type === 'sp' ? '#2563eb' : campaign.type === 'sb' ? '#7c3aed' : '#db2777',
    value: (row) => trendNumber({ value: row[campaign.id] }, ['value']),
  }));
  const stats = d.pipelineStats || {};
  const manifest = ensureExecutionManifest();
  const successCount = manifest.filter((item) => item.status === 'SUCCESS').length;
  const failureCount = manifest.filter((item) => item.status === 'ERROR').length;
  const availableCount = manifest.filter((item) => item.status === 'AVAILABLE').length;
  const toolCount = manifest.length;

  const filteredKw = (k.list || []).filter((kw) => {
    if (!state.kwSearchQuery) return true;
    const q = state.kwSearchQuery.toLowerCase();
    return (kw.searchTerm || '').toLowerCase().includes(q) || (kw.searchTermZh || '').toLowerCase().includes(q);
  });
  const keywordPageCount = Math.max(1, Math.ceil(filteredKw.length / state.keywordPageSize));
  state.keywordPage = Math.min(Math.max(1, state.keywordPage), keywordPageCount);
  const visibleKeywords = filteredKw.slice((state.keywordPage - 1) * state.keywordPageSize, state.keywordPage * state.keywordPageSize);

  // Profit Calculator math
  const price = p.price == null ? 0 : Number(p.price);
  const fba = Number(p.fbaFee) || 0;
  const referralRatioValue = Number(p.referralFeeRatio);
  const referralRatio = Number.isFinite(referralRatioValue) ? (referralRatioValue > 1 ? referralRatioValue / 100 : referralRatioValue) : null;
  const referral = price * (referralRatio ?? 0);
  const canCalculateMargin = price > 0 && p.fbaFee != null && referralRatio != null;
  const netMarginBeforeAd = canCalculateMargin ? price - fba - referral - state.cogs - state.shippingCost : null;
  const breakEvenAcos = price > 0 && netMarginBeforeAd != null ? Math.max(0, netMarginBeforeAd / price) : null;
  const formatDetail = (value) => value == null || value === '' ? '—' : escapeHtml(typeof value === 'object' ? JSON.stringify(value) : value);
  const categoryPath = Array.isArray(p.internalCategoryTree?.path)
    ? p.internalCategoryTree.path.map((item) => item.categoryName?.translated || item.categoryName?.original).filter(Boolean)
    : [];
  const productDetailRows = [
    ['ASIN', d.asin], ['品牌', p.brand], ['价格', p.price == null ? null : fmtPrice(p.price, p.currency || CURRENCY_BY_COUNTRY[state.country])],
    ['评分 / 评价数', p.stars == null ? null : `${p.stars} / ${fmtNum(p.ratings)}`], ['上架日期', p.streetDate],
    ['配送方式', p.fulfillmentType], ['FBA 费用', p.fbaFee == null ? null : fmtPrice(p.fbaFee, p.currency || CURRENCY_BY_COUNTRY[state.country])],
    ['推荐费率', p.referralFeeRatio == null ? null : fmtPct(Number(p.referralFeeRatio) > 1 ? Number(p.referralFeeRatio) / 100 : p.referralFeeRatio)],
    ['尺寸', p.size || p.dimensions?.productSize || p.dimensions?.packageSize], ['重量', p.weight || p.dimensions?.productWeight || p.dimensions?.packageWeight], ['父 ASIN', v.parentAsin],
  ];
  const bulletPoints = Array.isArray(p.bulletPoints) ? p.bulletPoints : [];
  const productUrl = /^https?:\/\//i.test(p.amazonUrl || '') ? p.amazonUrl : '';

  const searchPanel = `
      <div class="panel-card" style="padding: 16px; display: flex; flex-direction: column; gap: 12px;">
        <div style="display: flex; gap: 10px;">
          <input id="asinInput" type="text" value="${escapeHtml(state.activeAsin)}" placeholder="输入 10 位亚马逊 ASIN，按 Enter 或点击查询" style="flex: 1; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: var(--radius-sm); padding: 9px 14px; font-size: 13.5px; color: #0f172a; outline: none; font-family: var(--font-mono); font-weight: 700;">
          <button id="btnStart62Analysis" class="btn btn-primary" style="padding: 0 22px; font-size: 13px;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            <span>查询竞品信息</span>
          </button>
        </div>
        <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 11.5px; color: var(--text-muted);">
          <span>先检查免费额度，再从西柚 MCP 获取商品详情、销量、流量、BSR、关键词与趋势、变体、父体关键词及广告；成功数、失败原因和实际点数会显示在查询状态中。</span>
          <div style="display: flex; gap: 6px; flex-wrap: wrap;">${(state.history || []).slice(0, 5).map((item) => `<button class="sample-tag btn btn-secondary btn-sm" data-asin="${escapeHtml(item.asin)}" data-country="${escapeHtml(item.country || 'US')}" title="${escapeHtml(item.title || item.asin)}">最近：${escapeHtml(item.asin)}</button>`).join('')}</div>
        </div>
      </div>`;

  if (!d.asin) {
    return `<div style="padding: 18px 20px; display: flex; flex-direction: column; gap: 16px;">
      ${searchPanel}
      ${state.asinQueryError ? `<div role="alert" style="background: #fef2f2; border: 1px solid #fecaca; border-radius: var(--radius-md); padding: 12px 16px; color: #991b1b; font-size: 12px;"><strong>ASIN 查询失败：</strong>${escapeHtml(state.asinQueryError)}</div>` : ''}
      <div class="panel-card" style="padding: 42px 24px; text-align: center;">
        <div style="font-size: 18px; font-weight: 800; color: #0f172a;">输入 ASIN，开始获取真实竞品数据</div>
        <div style="max-width: 680px; margin: 10px auto 0; color: var(--text-muted); font-size: 13px; line-height: 1.8;">查询会先检查西柚 MCP 的账户额度，然后获取商品基础信息以及可用的销量、流量、BSR、关键词、变体和父体广告数据。未查询前不展示示例商品数据。</div>
      </div>
    </div>`;
  }

  return `
    <div style="padding: 18px 20px; display: flex; flex-direction: column; gap: 16px;">
      ${searchPanel}

      <details class="xy-audit" ${failureCount ? "open" : ""}><summary>查询日志 · 成功 ${successCount} 项 · 失败 ${failureCount} 项</summary>
      <div style="background: linear-gradient(135deg, #ffffff 0%, #fffaf5 100%); border: 1px solid #fed7aa; border-radius: var(--radius-md); padding: 14px 18px; display: flex; flex-direction: column; gap: 10px; box-shadow: var(--shadow-sm);">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
          <div style="display: flex; align-items: center; gap: 10px;">
            <div style="width: 28px; height: 28px; border-radius: 6px; background: #fff7ed; border: 1px solid #fdba74; display: flex; align-items: center; justify-content: center; color: #ea580c;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
            </div>
            <div>
              <div style="font-size: 13px; font-weight: 800; color: #0f172a;">西柚 MCP 查询状态与 62 项工具目录</div>
              <div style="font-size: 11px; color: #475569;">
                当前 ASIN: <strong style="color: #0284c7; font-family: var(--font-mono);">${escapeHtml(d.asin || state.activeAsin)}</strong> ·
                ${d.fromCache ? `最近一次缓存数据 · ${escapeHtml(d.analyzedAt || '更新时间未知')} · 可重新查询获取最新数据` : `核心自动查询 ${stats.autoRunCount ?? 0} 项 · 当前共成功 <strong style="color: #059669;">${stats.executedCount ?? successCount}</strong> 项 ·
                失败 <strong style="color: ${(stats.failedCount ?? failureCount) ? '#dc2626' : '#64748b'};">${stats.failedCount ?? failureCount}</strong> ·
                费用 ${fmtNum(stats.totalCostCredits ?? 0)} credits ·
                耗时 <strong style="color: #0f172a;">${((stats.totalPipelineDuration || 0) / 1000).toFixed(1)}s</strong>`}
              </div>
            </div>
          </div>
          <button class="btn btn-secondary btn-sm" id="btnToggleMatrixSubtab">
            <span>查看 62 工具明细清单</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18l6-6-6-6"/></svg>
          </button>
        </div>

        <div style="display: flex; gap: 5px; flex-wrap: wrap; max-height: 76px; overflow-y: auto;">
          ${manifest
            .map(
              (m) => `
            <div class="hologram-chip" data-toolname="${escapeHtml(m.name)}" style="
              background: ${m.status === 'SUCCESS' ? '#ecfdf5' : m.status === 'ERROR' ? '#fef2f2' : m.status === 'RUNNING' ? '#eff6ff' : '#f8fafc'};
              border: 1px solid ${m.status === 'SUCCESS' ? '#a7f3d0' : m.status === 'ERROR' ? '#fecaca' : m.status === 'RUNNING' ? '#bfdbfe' : '#e2e8f0'};
              color: ${m.status === 'SUCCESS' ? '#047857' : m.status === 'ERROR' ? '#b91c1c' : m.status === 'RUNNING' ? '#1d4ed8' : '#64748b'};
              padding: 2px 7px;
              border-radius: 4px;
              font-size: 10.5px;
              font-family: var(--font-mono);
              display: flex;
              align-items: center;
              gap: 4px;
              cursor: pointer;
              transition: all 0.15s ease;
            " title="${escapeHtml(m.error || m.summary || m.status)}">
              <span style="display: inline-block; width: 5px; height: 5px; border-radius: 50%; background: currentColor;"></span>
              <span>${escapeHtml(m.name)}</span>
              ${m.latency ? `<span style="opacity: 0.75; font-size: 9.5px;">${m.latency}ms</span>` : ''}
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      ${d.errors?.length ? `<div role="alert" style="background: #fff7ed; border: 1px solid #fdba74; border-radius: var(--radius-md); padding: 12px 16px; color: #9a3412; font-size: 12px;">
        <div style="font-weight: 800; margin-bottom: 6px;">MCP 查询有 ${d.errors.length} 项失败，已返回可用部分数据</div>
        <div style="display: grid; gap: 4px;">${d.errors.slice(0, 8).map((item) => `<div><strong>${escapeHtml(item.toolName)}</strong>：${escapeHtml(item.message)}</div>`).join('')}${d.errors.length > 8 ? `<div>另有 ${d.errors.length - 8} 项错误未展开</div>` : ''}</div>
      </div>` : ''}

      ${d.dataStatus === 'NO_PRODUCT' ? `<div role="alert" style="background: #fef2f2; border: 1px solid #fecaca; border-radius: var(--radius-md); padding: 14px 16px; color: #991b1b; font-size: 12px;">没有从西柚 MCP 获取到这个 ASIN 的商品详情。请检查 ASIN 与站点是否一致，并查看上方失败原因后重试。</div>` : ''}

      </details><!-- Hero Card -->
      <div class="panel-card" style="padding: 18px 20px; display: flex; gap: 18px; align-items: flex-start;">
        ${p.mainImage ? `<img src="${escapeHtml(p.mainImage)}" alt="Product" style="width: 96px; height: 96px; object-fit: contain; background: #f8fafc; border-radius: var(--radius-sm); border: 1px solid var(--border); padding: 4px; flex-shrink: 0;">` : ''}
        <div style="flex: 1; min-width: 0;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
            <span class="badge badge-orange">${escapeHtml(d.country || 'US')} 站点</span>
            <span class="badge badge-cyan">${escapeHtml(p.brand || '品牌未返回')}</span>
            <span style="font-family: var(--font-mono); font-size: 12px; font-weight: 700; color: #334155;">${escapeHtml(d.asin)}</span>
            <span style="font-size: 11px; color: var(--text-dim); margin-left: auto;">上架: ${escapeHtml(p.streetDate || '—')} · 更新: ${escapeHtml(d.analyzedAt || '—')}</span>
          </div>
          <div style="font-size: 15px; font-weight: 700; color: #0f172a; line-height: 1.4; margin-bottom: 12px;">${escapeHtml(p.title || '西柚 MCP 未返回商品标题')}</div>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(125px, 1fr)); gap: 10px;">
            <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px 12px; border-radius: var(--radius-sm);">
              <div style="font-size: 11px; color: var(--text-muted);">现售价</div>
              <div style="font-size: 16px; font-weight: 800; color: #ea580c;">${fmtPrice(p.price, p.currency || CURRENCY_BY_COUNTRY[state.country])}</div>
            </div>
            <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px 12px; border-radius: var(--radius-sm);">
              <div style="font-size: 11px; color: var(--text-muted);">近30天销量</div>
              <div style="font-size: 16px; font-weight: 800; color: #059669;">${fmtNum(s.last30dOrders)} <span style="font-size: 11px; font-weight: 400;">单</span></div>
            </div>
            <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px 12px; border-radius: var(--radius-sm);">
              <div style="font-size: 11px; color: var(--text-muted);">近7天总流量</div>
              <div style="font-size: 16px; font-weight: 800; color: #0284c7;">${fmtNum(t.totalTraffic)}</div>
            </div>
            <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px 12px; border-radius: var(--radius-sm);">
              <div style="font-size: 11px; color: var(--text-muted);">BSR 排名</div>
              <div style="font-size: 16px; font-weight: 800; color: #e11d48;">#${b.mainRank ? b.mainRank.rank : '—'}</div>
            </div>
            <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px 12px; border-radius: var(--radius-sm);">
              <div style="font-size: 11px; color: var(--text-muted);">评分口碑</div>
              <div style="font-size: 16px; font-weight: 800; color: #d97706;">★ ${p.stars || '—'} <span style="font-size: 11px; font-weight: 400; color: var(--text-muted);">(${fmtNum(p.ratings)})</span></div>
            </div>
          </div>
        </div>
      </div>

      <!-- Sub Navigation Bar -->
      <div style="border-bottom: 1px solid var(--border); display: flex; gap: 6px; overflow-x: auto; padding-bottom: 6px;">
        ${[
          { id: 'parent', label: '父体深挖报告' },
          { id: 'research', label: '竞品概览与广告位' }, { id: 'overview', label: '六维雷达与利润测算' },
          { id: 'product', label: '商品详情' },
          { id: 'matrix62', label: `MCP 工具 (${manifest.length})` },
          { id: 'traffic', label: '自然/广告流量结构' },
          { id: 'trends', label: '多维历史趋势' },
          { id: 'keywords', label: `核心流量词 (${k.list.length})` },
          { id: 'variations', label: `变体列表 (${v.childAsins.length})` },
          { id: 'ads', label: `父体广告 (${ad.campaignsCount == null ? '—' : fmtNum(ad.campaignsCount)})` },
        ]
          .map(
            (st) => `
          <button class="asin-subtab-btn" data-subtab="${st.id}" style="
            background: ${state.asinSubTab === st.id ? '#0f172a' : '#ffffff'};
            border: 1px solid ${state.asinSubTab === st.id ? '#0f172a' : '#cbd5e1'};
            color: ${state.asinSubTab === st.id ? '#ffffff' : '#334155'};
            padding: 5px 12px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            white-space: nowrap;
          ">${st.label}</button>
        `
          )
          .join('')}
      </div>

      <!-- Subtab Contents -->
      ${
        state.asinSubTab === 'parent' ? renderParentDeepDive(d) : state.asinSubTab === 'research' ? renderResearch(d) : state.asinSubTab === 'overview'
          ? `
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px;">
          <!-- Radar Card -->
          <div class="panel-card" style="padding: 18px;">
            <div style="font-size: 13.5px; font-weight: 700; color: #0f172a; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between;">
              <span>六维竞争力雷达</span>
                <span class="badge badge-orange">综合评分: ${d.overallScore == null ? '—' : `${d.overallScore}/100`}</span>
            </div>
            <div style="display: flex; justify-content: center; padding: 6px 0;">
              ${renderRadarSvg(d.radar || {})}
            </div>
            <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 10px; font-size: 11px; text-align: center;">
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 6px; border-radius: 4px;">流量: <strong style="color: #ea580c;">${d.radar?.traffic ?? '—'}</strong></div>
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 6px; border-radius: 4px;">自然: <strong style="color: #059669;">${d.radar?.organic ?? '—'}</strong></div>
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 6px; border-radius: 4px;">销量: <strong style="color: #0284c7;">${d.radar?.sales ?? '—'}</strong></div>
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 6px; border-radius: 4px;">口碑: <strong style="color: #d97706;">${d.radar?.reputation ?? '—'}</strong></div>
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 6px; border-radius: 4px;">变体: <strong style="color: #7c3aed;">${d.radar?.variation ?? '—'}</strong></div>
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 6px; border-radius: 4px;">广告: <strong style="color: #e11d48;">${d.radar?.adStrength ?? '—'}</strong></div>
            </div>
          </div>

          <!-- Profit & Break-even ACoS Simulator -->
          <div class="panel-card" style="padding: 18px; display: flex; flex-direction: column; gap: 12px;">
            <div style="font-size: 13.5px; font-weight: 700; color: #0f172a; display: flex; justify-content: space-between; align-items: center;">
              <span>单品利润与保本 ACoS 测算器</span>
              <span class="badge badge-emerald">FBA费: ${fmtPrice(p.fbaFee, p.currency || CURRENCY_BY_COUNTRY[state.country])}</span>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 10px; border-radius: 6px;">
                <div style="font-size: 11px; color: var(--text-muted);">广告前毛利</div>
                <div style="font-size: 18px; font-weight: 800; color: ${netMarginBeforeAd == null ? '#64748b' : netMarginBeforeAd >= 0 ? '#059669' : '#e11d48'};">${fmtPrice(netMarginBeforeAd, p.currency || CURRENCY_BY_COUNTRY[state.country])}</div>
              </div>
              <div style="background: #fff7ed; border: 1px solid #fed7aa; padding: 10px; border-radius: 6px;">
                <div style="font-size: 11px; color: #9a3412;">盈亏平衡 ACoS 临界点</div>
                <div style="font-size: 18px; font-weight: 800; color: #ea580c;">${fmtPct(breakEvenAcos)}</div>
              </div>
            </div>
            <div style="display: flex; flex-direction: column; gap: 8px; font-size: 12px;">
              <div>
                <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
                  <span style="color: var(--text-muted);">采购成本 (COGS)</span>
                  <strong style="font-family: var(--font-mono);">${fmtPrice(state.cogs, p.currency || CURRENCY_BY_COUNTRY[state.country])}</strong>
                </div>
                <input id="cogsSlider" type="range" min="0" max="${Math.max(20, Math.round(price))}" step="0.2" value="${state.cogs}" style="width: 100%; accent-color: #f97316;">
              </div>
              <div>
                <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
                  <span style="color: var(--text-muted);">头程物流运费</span>
                  <strong style="font-family: var(--font-mono);">${fmtPrice(state.shippingCost, p.currency || CURRENCY_BY_COUNTRY[state.country])}</strong>
                </div>
                <input id="shipSlider" type="range" min="0" max="${Math.max(15, Math.round(price * 0.5))}" step="0.2" value="${state.shippingCost}" style="width: 100%; accent-color: #f97316;">
              </div>
            </div>
            <div style="font-size: 11px; color: var(--text-dim); background: #f8fafc; padding: 8px 10px; border-radius: 6px; border: 1px solid var(--border);">
              ${canCalculateMargin ? `测算公式：售价(${fmtPrice(price, p.currency || CURRENCY_BY_COUNTRY[state.country])}) - ${(referralRatio * 100).toFixed(1)}%佣金(${fmtPrice(referral, p.currency || CURRENCY_BY_COUNTRY[state.country])}) - FBA(${fmtPrice(fba, p.currency || CURRENCY_BY_COUNTRY[state.country])}) - 采购 - 头程` : '商品售价、FBA 费用或推荐费率未返回，补齐数据后即可计算保本 ACoS。'}
            </div>
          </div>
        </div>
      `
          : state.asinSubTab === 'product'
          ? `
        <div class="panel-card" style="padding: 20px; display: flex; flex-direction: column; gap: 18px;">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;">
            <div>
              <div style="font-size: 15px; font-weight: 800; color: #0f172a;">西柚 MCP 商品基础信息</div>
              <div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">数据更新时间：${escapeHtml(d.analyzedAt || '—')} · 字段以西柚当前返回为准</div>
            </div>
            ${productUrl ? `<a href="${escapeHtml(productUrl)}" target="_blank" rel="noreferrer" class="btn btn-secondary btn-sm">打开 Amazon 商品页</a>` : ''}
          </div>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px;">
            ${productDetailRows.map(([label, value]) => `<div style="background: #f8fafc; border: 1px solid var(--border); padding: 10px 12px; border-radius: var(--radius-sm);"><div style="font-size: 11px; color: var(--text-muted);">${escapeHtml(label)}</div><div style="font-size: 12px; font-weight: 650; color: #0f172a; margin-top: 5px; overflow-wrap: anywhere;">${formatDetail(value)}</div></div>`).join('')}
          </div>
          <div style="background: #f8fafc; border: 1px solid var(--border); padding: 12px; border-radius: var(--radius-sm);">
            <div style="font-size: 12px; font-weight: 700; color: #0f172a; margin-bottom: 7px;">内部类目路径</div>
            <div style="font-size: 12px; color: #334155; line-height: 1.7;">${categoryPath.length ? categoryPath.map(escapeHtml).join(' › ') : formatDetail(p.categoryName || p.internalCategoryTree?.categoryName)}</div>
          </div>
          <div style="background: #f8fafc; border: 1px solid var(--border); padding: 12px; border-radius: var(--radius-sm);">
            <div style="font-size: 12px; font-weight: 700; color: #0f172a; margin-bottom: 7px;">商品五点描述 (${bulletPoints.length})</div>
            ${bulletPoints.length ? `<ol style="margin: 0; padding-left: 20px; color: #334155; font-size: 12px; line-height: 1.8;">${bulletPoints.map((text) => `<li style="margin: 5px 0;">${escapeHtml(text)}</li>`).join('')}</ol>` : '<div style="color: var(--text-muted); font-size: 12px;">MCP 未返回五点描述</div>'}
          </div>
          <div style="background:#f8fafc; border:1px solid var(--border); padding:12px; border-radius:var(--radius-sm);">
            <div style="font-size:12px; font-weight:700; color:#0f172a; margin-bottom:6px;">近 90 天商品信息变化 · 标题 / 主图</div>
            <div style="font-size:10.5px; color:var(--text-muted); margin-bottom:8px;">${infoChanges.length ? `西柚返回 ${fmtNum(infoChanges.length)} 条观测` : escapeHtml(p.infoChangeNotice || '当前周期未返回商品标题或主图变化记录')}</div>
            ${infoChanges.length ? `<div style="display:flex; flex-direction:column; gap:7px;">${infoChanges.slice(0,12).map((item)=>`<div style="display:grid; grid-template-columns:86px minmax(0,1fr); gap:8px; border-top:1px solid var(--border); padding-top:7px; font-size:10.5px;"><strong style="color:#475569;">${escapeHtml(item.date || '—')}</strong><span style="color:#334155;">${escapeHtml(item.previous?.title || '无上一条标题')} → ${escapeHtml(item.current?.title || '无当前标题')}</span></div>`).join('')}</div>` : ''}
          </div>
          <div style="background:#f5f3ff; border:1px solid #ddd6fe; padding:12px; border-radius:var(--radius-sm);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
              <div><div style="font-size:12px; font-weight:750; color:#5b21b6;">官网手工补录 (${fmtNum(supplementEntries.length)} 个字段)</div><div style="font-size:10.5px; color:#6b7280; margin-top:3px;">${supplement ? `保存时间 ${escapeHtml(supplement.updatedAt || '—')} · 来源：手工补录` : '尚无补录字段；原始 MCP 数据不会被改写。'}</div></div>
              <button type="button" id="btnGoOfficialSupplement" class="btn btn-secondary btn-sm">打开西柚官网补录页</button>
            </div>
            ${supplementEntries.length ? `<div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:7px;">${supplementEntries.map(([key,value])=>`<div style="background:#fff; border:1px solid #e9d5ff; border-radius:6px; padding:8px 9px;"><div style="font-size:10px; color:#7c3aed;">${escapeHtml(supplementLabels[key] || key)}</div><div style="font-size:11px; color:#1f2937; white-space:pre-wrap; overflow-wrap:anywhere; margin-top:3px;">${key === 'sourceUrl' ? `<a href="${escapeHtml(value)}" target="_blank" rel="noopener noreferrer">${escapeHtml(value)}</a>` : escapeHtml(value)}</div></div>`).join('')}</div>` : ''}
          </div>
        </div>
      `
          : state.asinSubTab === 'matrix62'
          ? `
        <div class="panel-card" style="padding: 20px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; flex-wrap: wrap; gap: 10px;">
            <div>
              <div style="font-size: 14.5px; font-weight: 800; color: #0f172a;">西柚 MCP 工具执行状态 (${toolCount})</div>
              <div style="font-size: 11.5px; color: var(--text-muted);">点击任意工具卡片，立即展开针对该 ASIN 返回的明细数据或一键补充调用</div>
            </div>
            <div style="display: flex; gap: 6px;">
              <button class="manifest-filter-btn btn btn-secondary btn-sm" data-filter="ALL">全部 (${toolCount})</button>
              <button class="manifest-filter-btn btn btn-secondary btn-sm" data-filter="SUCCESS">成功 (${stats.executedCount ?? successCount})</button>
              <button class="manifest-filter-btn btn btn-secondary btn-sm" data-filter="ERROR">失败 (${stats.failedCount ?? failureCount})</button>
              <button class="manifest-filter-btn btn btn-secondary btn-sm" data-filter="AVAILABLE">未调用 (${stats.standbyCount ?? availableCount})</button>
            </div>
          </div>

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 10px; max-height: 480px; overflow-y: auto; padding-right: 4px;">
            ${manifest
              .filter((m) => {
                if (state.manifestFilterCategory === 'SUCCESS') return m.status === 'SUCCESS';
                if (state.manifestFilterCategory === 'ERROR') return m.status === 'ERROR';
                if (state.manifestFilterCategory === 'AVAILABLE') return m.status === 'AVAILABLE';
                return true;
              })
              .map(
                (m) => `
              <div class="manifest-card" data-toolname="${escapeHtml(m.name)}" style="background: #f8fafc; border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 11px; display: flex; flex-direction: column; gap: 6px; cursor: pointer; transition: all 0.15s ease;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <span style="font-family: var(--font-mono); font-size: 11.5px; font-weight: 700; color: #0f172a;">${escapeHtml(m.name)}</span>
                  <span class="badge ${m.status === 'SUCCESS' ? 'badge-emerald' : m.status === 'ERROR' ? 'badge-rose' : m.status === 'RUNNING' ? 'badge-cyan' : 'badge-amber'}">${m.status === 'SUCCESS' ? '成功' : m.status === 'ERROR' ? '失败' : m.status === 'RUNNING' ? '执行中' : '未调用'}</span>
                </div>
                <div style="font-size: 11px; color: var(--text-muted); line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${escapeHtml(m.error || m.summary)}</div>
                <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 2px; font-size: 10.5px; color: var(--text-dim);">
                  <span>${escapeHtml(m.categoryName || 'MCP')}</span>
                  <span>${m.latency != null ? `⚡ ${m.latency}ms · ${fmtNum(m.costCredits)}点` : m.status === 'AVAILABLE' ? '点击执行' : '—'}</span>
                </div>
              </div>
            `
              )
              .join('')}
          </div>

          ${
            state.inspectingToolName
              ? `
            <div id="manifestInspector" style="margin-top: 16px; background: #ffffff; border: 1.5px solid #f97316; border-radius: var(--radius-sm); padding: 16px; display: flex; flex-direction: column; gap: 10px; box-shadow: var(--shadow-md);">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <div style="font-size: 13.5px; font-weight: 800; color: #0f172a; font-family: var(--font-mono);">${escapeHtml(state.inspectingToolName)}</div>
                <button id="btnCloseInspector" class="btn btn-secondary btn-sm">关闭检查器</button>
              </div>
              <div style="display: flex; gap: 10px;">
                <button id="btnRunInspectorTool" class="btn btn-primary btn-sm">🚀 针对当前 ASIN 立即执行此工具</button>
              </div>
              <div class="json-box" style="max-height: 260px;">
                ${escapeHtml(JSON.stringify((manifest.find((x) => x.name === state.inspectingToolName) || {}).data || (manifest.find((x) => x.name === state.inspectingToolName) || {}).inputArgs, null, 2))}
              </div>
            </div>
          `
              : ''
          }
        </div>
      `
          : state.asinSubTab === 'traffic'
          ? `
        <div class="panel-card" style="padding: 20px;">
          <div style="font-size: 14px; font-weight: 700; color: #0f172a; margin-bottom: 14px;">近7天自然 vs 广告流量解构</div>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; align-items: center;">
            <div style="display: flex; justify-content: center;">
              ${t.organicRatio == null ? '<div style="padding: 42px 16px; color: var(--text-muted); font-size: 12px; text-align: center;">西柚 MCP 未返回流量占比</div>' : renderDonutSvg(t.organicRatio)}
            </div>
            <div style="display: flex; flex-direction: column; gap: 10px;">
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 12px 16px; border-radius: var(--radius-sm); display: flex; justify-content: space-between; align-items: center;">
                <span style="display: flex; align-items: center; gap: 8px; font-weight: 600;"><span style="width: 10px; height: 10px; border-radius: 50%; background: #059669;"></span>自然流量</span>
                <span style="font-weight: 700; color: #059669;">${fmtNum(t.organicTraffic)} (${fmtPct(t.organicRatio)})</span>
              </div>
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 12px 16px; border-radius: var(--radius-sm); display: flex; justify-content: space-between; align-items: center;">
                <span style="display: flex; align-items: center; gap: 8px; font-weight: 600;"><span style="width: 10px; height: 10px; border-radius: 50%; background: #f97316;"></span>付费广告流量</span>
                <span style="font-weight: 700; color: #ea580c;">${fmtNum(t.adTraffic)} (${fmtPct(t.adRatio)})</span>
              </div>
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 12px 16px; border-radius: var(--radius-sm); display: flex; justify-content: space-between; align-items: center;">
                <span style="font-weight: 600;">总流量规模</span>
                <span style="font-weight: 800; color: #0f172a;">${fmtNum(t.totalTraffic)}</span>
              </div>
            </div>
          </div>
        </div>
      `
          : state.asinSubTab === 'trends'
          ? `
        <div style="display: flex; flex-direction: column; gap: 10px;">
          <div style="font-size: 11.5px; color: var(--text-muted); background: #fff7ed; border: 1px solid #fed7aa; padding: 9px 12px; border-radius: 7px;">以下曲线直接使用西柚 MCP 返回的日、周、月历史记录。没有历史点的字段保持空白，不用当前值补造；BSR 图按“排名数值越小越好”倒置纵轴。</div>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); gap: 12px;">
            ${renderTrendPanel('近 12 个月自然 / 广告流量', 'get_asin_traffic_trends_monthly · 月度流量估算', t.monthlyTrends || [], [
              { label: '自然流量', color: '#059669', value: (row) => trendMetric(row, 'organic') },
              { label: '广告流量', color: '#f97316', value: (row) => trendMetric(row, 'advertising') },
            ], { height: 218 })}
            ${campaignTrendRows.length ? renderTrendPanel('父体 TOP 广告活动日流量', `get_parent_asin_ad_campaign_trends · ${campaignTrendData.length} 个活动`, campaignTrendRows, campaignTrendSeries, { height: 218 }) : ''}
            ${t.monthlyDateRangeNotice ? `<div style="grid-column:1/-1; background:#f8fafc; border:1px solid var(--border); border-radius:7px; padding:8px 10px; color:var(--text-muted); font-size:10.5px;">${escapeHtml(t.monthlyDateRangeNotice)}</div>` : ''}
            ${renderTrendPanel('近 30 天自然 / 广告流量', 'get_asin_traffic_trends', dailyTraffic, [
              { label: '自然流量', color: '#059669', value: (row) => trendMetric(row, 'organic') },
              { label: '广告流量', color: '#f97316', value: (row) => trendMetric(row, 'advertising') },
              { label: '总流量', color: '#2563eb', value: (row) => trendMetric(row, 'totalTraffic') },
            ])}
            ${renderTrendPanel('周度流量历史', 'get_asin_traffic_trends_weekly', t.weeklyTrends || [], [
              { label: '自然流量', color: '#059669', value: (row) => trendMetric(row, 'organic') },
              { label: '广告流量', color: '#f97316', value: (row) => trendMetric(row, 'advertising') },
            ], { height: 218 })}
            ${renderTrendPanel('月订单估算', 'get_asin_order_trends', orderTrends, [
              { label: '订单', color: '#0284c7', value: (row) => trendMetric(row, 'orders') },
            ], { height: 218 })}
            ${renderTrendPanel('BSR 类目排名', 'get_asin_bsr_trends', bsrTrends, [
              { label: p.categoryName ? `主类目 · ${p.categoryName}` : '主类目排名', color: '#7c3aed', value: (row) => trendMetric(row, 'bsr') },
            ], { height: 218, invert: true, emptyLabel: '西柚 MCP 暂未返回可绘制的 BSR 历史点' })}
            ${renderTrendPanel('商品价格变化', 'get_asin_info_trends', infoTrends, [
              { label: '展示价格', color: '#ea580c', value: (row) => trendMetric(row, 'price') },
            ], { height: 218, currency: p.currency || CURRENCY_BY_COUNTRY[state.country] || '$' })}
            ${renderTrendPanel('评分星级变化', 'get_asin_info_trends', infoTrends, [
              { label: '星级', color: '#d97706', value: (row) => trendMetric(row, 'stars') },
            ], { height: 218, decimals: 1, emptyLabel: '西柚 MCP 暂未返回可绘制的星级历史点' })}
            ${renderTrendPanel('评价数变化', 'get_asin_info_trends', infoTrends, [
              { label: '评价数', color: '#0f766e', value: (row) => trendMetric(row, 'ratings') },
            ], { height: 218, emptyLabel: '西柚 MCP 暂未返回可绘制的评价数历史点' })}
            ${renderTrendPanel('关键词覆盖数量', 'get_asin_keyword_count_trends', keywordTrends, [
              { label: '自然关键词', color: '#059669', value: (row) => trendMetric(row, 'organicKeywords') },
              { label: '广告关键词', color: '#f97316', value: (row) => trendMetric(row, 'advertisingKeywords') },
              { label: '总关键词', color: '#2563eb', value: (row) => trendMetric(row, 'totalKeywords') },
            ], { height: 218, emptyLabel: '西柚 MCP 暂未返回可绘制的关键词数量历史点' })}
            ${dailyTraffic.some((row) => placementCodes.some((code) => positionTrendMetric(row, code) != null)) ? renderTrendPanel('日流量展示位置拆分', 'get_asin_traffic_trends · MCP 展示位置维度', dailyTraffic,
              placementCodes.map((code, index) => ({ label: placementLabels[code], color: ['#059669', '#f59e0b', '#64748b', '#2563eb', '#7c3aed', '#db2777', '#0f766e'][index], value: (row) => positionTrendMetric(row, code) })),
              { height: 218, emptyLabel: '西柚 MCP 暂未返回展示位置历史点' }) : ''}
          </div>
        </div>
      `
          : state.asinSubTab === 'keywords'
          ? `
        <div class="panel-card" style="padding: 20px;">
          <div style="margin-bottom:12px;">${renderMonthlyKeywordPanel(state.monthlyKeywordData)}</div>
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; flex-wrap: wrap; gap: 10px;">
            <div><div style="font-size: 14px; font-weight: 700; color: #0f172a;">完整关键词排位矩阵</div><div style="font-size:10.5px; color:var(--text-muted); margin-top:3px;">已加载 ${fmtNum(k.list.length)} / 西柚返回 ${fmtNum(k.totalCount ?? k.list.length)} 个 · 当前筛选 ${fmtNum(filteredKw.length)} 个 · 每页 ${fmtNum(state.keywordPageSize)} 个</div></div>
            <div style="display: flex; gap: 8px; align-items: center;">
              <input id="kwFilterInput" type="text" value="${escapeHtml(state.kwSearchQuery)}" placeholder="搜索关键词..." style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 5px 10px; font-size: 12px; color: #0f172a; outline: none;">
              <button id="btnExportKeywordsCsv" class="btn btn-secondary btn-sm">导出 CSV</button>
            </div>
          </div>
          <div style="overflow-x: auto;">
            <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
              <thead>
                <tr style="border-bottom: 1px solid var(--border); color: var(--text-muted); text-align: left; background: #f8fafc;">
                  <th style="padding: 9px 12px;">关键词</th>
                  <th style="padding: 9px 12px;">总流量</th>
                  <th style="padding: 9px 12px;">获流占比</th>
                  <th style="padding: 9px 12px;">自然排名</th>
                  <th style="padding: 9px 12px;">广告排名</th>
                </tr>
              </thead>
              <tbody>
                ${visibleKeywords
                  .map(
                    (kw) => `
                  <tr style="border-bottom: 1px solid var(--border-subtle);">
                    <td style="padding: 10px 12px;">
                      <div style="font-weight: 600; color: #0f172a;">${escapeHtml(kw.searchTerm)}</div>
                      ${kw.searchTermZh ? `<div style="font-size: 11px; color: var(--text-dim);">${escapeHtml(kw.searchTermZh)}</div>` : ''}
                    </td>
                    <td style="padding: 10px 12px; font-family: var(--font-mono); font-weight: 600; color: #0284c7;">${fmtNum(kw.totalTraffic)}</td>
                    <td style="padding: 10px 12px; font-family: var(--font-mono); font-weight: 600; color: #ea580c;">${fmtPct(kw.trafficRatio)}</td>
                    <td style="padding: 10px 12px;">${kw.organicRank != null ? `<span class="badge ${kw.organicRank <= 3 ? 'badge-rose' : kw.organicRank <= 10 ? 'badge-amber' : 'badge-emerald'}">#${kw.organicRank}</span>` : '—'}</td>
                    <td style="padding: 10px 12px;">${kw.adRank != null ? `<span class="badge badge-purple">#${kw.adRank}</span>` : '—'}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
          <div style="display:flex; justify-content:flex-end; align-items:center; gap:8px; margin-top:12px;">
            <button type="button" id="btnPrevKeywordPage" class="btn btn-secondary btn-sm" ${state.keywordPage <= 1 ? 'disabled' : ''}>上一页</button>
            <span style="font-size:11px; color:var(--text-muted);">第 ${fmtNum(state.keywordPage)} / ${fmtNum(keywordPageCount)} 页</span>
            <button type="button" id="btnNextKeywordPage" class="btn btn-secondary btn-sm" ${state.keywordPage >= keywordPageCount ? 'disabled' : ''}>下一页</button>
          </div>
        </div>
      `
          : state.asinSubTab === 'variations'
          ? `
        <div class="panel-card" style="padding: 20px;">
          <div style="font-size: 14px; font-weight: 700; color: #0f172a; margin-bottom: 14px;">父体 ${escapeHtml(v.parentAsin)} 下全部子体矩阵 (${v.childAsins.length} 个子体)</div>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px;">
            ${(v.childAsins || [])
              .map(
                (c) => `
              <div style="background: #f8fafc; border: 1px solid ${c.asin === state.activeAsin ? '#fdba74' : 'var(--border)'}; border-radius: var(--radius-sm); padding: 12px; display: flex; flex-direction: column; gap: 6px;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <span style="font-family: var(--font-mono); font-weight: 700; color: #0f172a;">${escapeHtml(c.asin)}</span>
                  ${c.asin === state.activeAsin ? '<span class="badge badge-orange">当前</span>' : ''}
                </div>
                <div style="font-size: 11px; color: var(--text-muted);">${escapeHtml(c.dimensions?.color || c.dimensions?.flavor || c.dimensions?.size || '子体变体')}</div>
                <button class="btn btn-secondary btn-sm switch-asin-btn" data-asin="${escapeHtml(c.asin)}" style="margin-top: 6px;">穿透此子体</button>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `
          : `
        <div class="panel-card" style="padding: 20px; display: flex; flex-direction: column; gap: 12px;">
          <div style="font-size: 14px; font-weight: 700; color: #0f172a;">父体广告投放全景</div>
          ${campaignRows.length ? `<section style="background:#fff; border:1px solid var(--border); border-radius:8px; padding:14px 15px; display:flex; flex-direction:column; gap:12px;">
            <div><div style="font-size:13px; font-weight:750; color:#0f172a;">父体广告活动流量贡献</div><div style="font-size:10.5px; color:var(--text-muted); margin-top:3px;">西柚返回 ${fmtNum(campaignRows.length)} 个父体活动 · ${escapeHtml(campaignPeriodText)} · 当前子体 ${escapeHtml(d.asin)}</div></div>
            <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:8px;">${campaignTypeTotals.map((item)=>`<div style="border:1px solid var(--border); background:#f8fafc; border-radius:7px; padding:9px 10px;"><div style="display:flex; justify-content:space-between; gap:8px; font-size:11px;"><strong style="color:${item.color};">${item.label}</strong><span>${fmtNum(item.count)} 个</span></div><div style="height:7px; background:#e2e8f0; border-radius:99px; overflow:hidden; margin:7px 0 5px;"><div style="width:${Math.max(item.traffic?3:0,item.traffic/maxCampaignTypeTraffic*100)}%; height:100%; background:${item.color}; border-radius:99px;"></div></div><div style="font-size:10.5px; color:#475569;">${fmtNum(item.traffic)} 流量 · 类型汇总</div></div>`).join('')}</div>
            <div style="display:flex; flex-direction:column; gap:9px;">${campaignRows.slice(0,8).map((row)=>`<div style="display:grid; grid-template-columns:minmax(110px,1.2fr) minmax(70px,1.5fr) 82px minmax(100px,.9fr); gap:8px; align-items:center; font-size:10.5px;">
              <span title="${escapeHtml(row.name)}" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#334155;"><b>${escapeHtml(row.type.toUpperCase() || 'AD')}</b> · ${escapeHtml(row.name)}</span>
              <span style="height:8px; background:#f1f5f9; border-radius:99px; overflow:hidden;"><i style="display:block; width:${Math.max(row.traffic?2:0,row.traffic/maxCampaignTraffic*100)}%; height:100%; background:#f97316; border-radius:99px;"></i></span>
              <span style="text-align:right; font-family:var(--font-mono); color:#0f172a;">${fmtNum(row.traffic)}</span>
              <span style="text-align:right; color:#475569;">${row.parentShare ? `父体 ${fmtPct(row.parentShare)}` : ''}${row.currentAsinTraffic ? ` · 当前子体 ${fmtNum(row.currentAsinTraffic)}` : ''}</span>
            </div>`).join('')}</div>
            <div style="font-size:10px; color:var(--text-dim); line-height:1.5;">活动流量是西柚估算/归因指标，不是 Seller Central 的展示、点击、花费或订单；父体活动统计范围不等于当前子体单独投放。</div>
          </section>` : '<section style="background:#f8fafc; border:1px dashed var(--border); border-radius:7px; padding:14px; color:var(--text-muted); font-size:11px;">西柚 MCP 暂未返回父体广告活动明细。</section>'}
          <section style="background:#fff; border:1px solid var(--border); border-radius:7px; padding:12px 14px;">
            <div style="font-size:12px; font-weight:750; color:#0f172a;">近 90 天新增广告活动观测</div>
            <div style="font-size:10.5px; color:var(--text-muted); margin:3px 0 8px;">${adChanges.length ? `西柚返回 ${fmtNum(adChanges.length)} 个日期点` : '当前周期没有返回新增活动记录'}${ad.adChangeNotice ? ` · ${escapeHtml(ad.adChangeNotice)}` : ''}</div>
            ${adChanges.some((item)=>Array.isArray(item.added)&&item.added.length) ? `<div style="display:flex; flex-direction:column; gap:6px;">${adChanges.flatMap((item)=>(item.added||[]).map((campaign)=>`<div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; border-top:1px solid var(--border-subtle); padding-top:6px; font-size:10.5px;"><span><b>${escapeHtml(String(campaign.campaignType || '').toUpperCase())}</b> · ${escapeHtml(campaign.campaignName || campaign.campaignId || '未命名活动')}</span><span style="color:var(--text-muted);">${escapeHtml(item.date || '')}</span></div>`)).slice(0,20).join('')}</div>` : ''}
            <div style="font-size:10px; color:var(--text-dim); margin-top:8px;">此工具只记录新观测到的活动；没有新增记录不能证明当前没有投放，也不能推断活动已停止或删除。</div>
          </section>
          <section style="background: #fff; border: 1px solid var(--border); border-radius: 7px; padding: 14px 15px;">
            <div style="font-size: 13px; font-weight: 750; color: #0f172a;">西柚展示位置代码关键词覆盖</div>
            <div style="font-size: 10.5px; color: var(--text-muted); margin: 3px 0 12px;">来源：get_asin_keywords 返回的 ${fmtNum(k.list.length)} 条关键词 ranks · 展示 MCP 原始位置代码，不额外推断其定义</div>
            ${placementKeywords.some((item) => item.count > 0) ? `<div style="display: flex; flex-direction: column; gap: 10px;">
              ${placementKeywords.map((item, index) => {
                const maxCount = Math.max(1, ...placementKeywords.map((entry) => entry.count));
                const color = ['#059669', '#f59e0b', '#64748b', '#2563eb', '#7c3aed', '#db2777', '#0f766e'][index];
                return `<div style="display: grid; grid-template-columns: 48px minmax(80px, 1fr) 92px; gap: 10px; align-items: center; font-size: 11.5px;">
                  <strong style="font-family: var(--font-mono); color: #334155;">${placementLabels[item.code]}</strong>
                  <div style="height: 10px; background: #f1f5f9; border-radius: 99px; overflow: hidden;"><div style="width: ${Math.max(item.count ? 4 : 0, item.count / maxCount * 100)}%; height: 100%; background: ${color}; border-radius: inherit;"></div></div>
                  <span style="text-align: right; color: #475569;">${fmtNum(item.count)} 词${item.bestRank == null ? '' : ` · 最佳 #${fmtNum(item.bestRank)}`}</span>
                </div>`;
              }).join('')}
            </div>` : '<div style="padding: 18px 10px; text-align: center; color: var(--text-muted); background: #f8fafc; border: 1px dashed var(--border); border-radius: 6px; font-size: 12px;">当前关键词结果没有返回展示类型排名点</div>'}
            <div style="font-size: 10px; line-height: 1.5; color: var(--text-dim); margin-top: 10px;">此图统计关键词排名记录数量，不是广告展示次数、点击、花费或 Amazon Seller Central 的广告位绩效。</div>
          </section>
          <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px;">
            <div style="background: #f8fafc; border: 1px solid var(--border); padding: 12px; border-radius: 6px;">
              <div style="font-size: 11px; color: var(--text-muted);">在投广告活动数</div>
              <div style="font-size: 20px; font-weight: 800; color: #ea580c;">${fmtNum(ad.campaignsCount)}</div>
            </div>
            <div style="background: #f8fafc; border: 1px solid var(--border); padding: 12px; border-radius: 6px;">
              <div style="font-size: 11px; color: var(--text-muted);">广告投放关键词数</div>
              <div style="font-size: 20px; font-weight: 800; color: #0284c7;">${fmtNum(ad.keywordsCount)}</div>
            </div>
            <div style="background: #f8fafc; border: 1px solid var(--border); padding: 12px; border-radius: 6px;">
              <div style="font-size: 11px; color: var(--text-muted);">广告状态</div>
              <div style="font-size: 14px; font-weight: 700; color: ${ad.active == null ? '#64748b' : ad.active ? '#059669' : '#64748b'}; margin-top: 4px;">${ad.active == null ? 'MCP 未返回广告状态' : ad.active ? '✅ 广告活跃投放中' : '⚪ 暂未检测到活动'}</div>
            </div>
          </div>
          ${parentTrafficMix.length ? `<section style="background:#fff; border:1px solid var(--border); border-radius:7px; padding:13px 14px;">
            <div style="font-size:12.5px; font-weight:750; color:#0f172a;">父体近 7 天自然 / 广告展示位流量构成</div>
            <div style="font-size:10px; color:var(--text-muted); margin:3px 0 10px;">来源：get_parent_asin_ad_overview · ${fmtNum(parentTrafficMixTotal)} 父体流量估算</div>
            <div style="display:flex; flex-direction:column; gap:8px;">${parentTrafficMix.map((row)=>{
              const source=String(row.source||'').toLowerCase();
              const label=source==='organic'||source==='natural'?'自然流量':source.toUpperCase()+' 广告';
              const value=Number(row.traffic)||0;
              const share=Number(row.shareOfTotalTraffic) || (parentTrafficMixTotal>0?value/parentTrafficMixTotal:0);
              const color=source==='organic'||source==='natural'?'#059669':source==='sp'?'#2563eb':source==='sb'?'#7c3aed':source==='sbv'?'#db2777':'#f97316';
              return `<div style="display:grid; grid-template-columns:90px minmax(80px,1fr) 90px 56px; gap:8px; align-items:center; font-size:10.5px;"><span style="color:#334155;">${escapeHtml(label)}</span><span style="height:8px; background:#f1f5f9; border-radius:99px; overflow:hidden;"><i style="display:block; width:${Math.max(value?2:0,share*100)}%; height:100%; background:${color};"></i></span><strong style="text-align:right; font-family:var(--font-mono);">${fmtNum(value)}</strong><span style="text-align:right; color:var(--text-muted);">${fmtPct(share)}</span></div>`;
            }).join('')}</div>
            <div style="font-size:10px; color:var(--text-dim); margin-top:8px;">这是父体级估算流量，包含全部变体，不等于当前 ASIN 的广告报表指标。</div>
          </section>` : ''}
          <div style="font-size: 11px; color: var(--text-muted);">父体关键词：${fmtNum(ad.parentKeywordCount)} 个 · 当前返回 ${parentKeywords.length} 个</div>
          ${parentKeywords.length ? `<div style="overflow-x: auto; border: 1px solid var(--border); border-radius: 6px;">
            <table style="width: 100%; border-collapse: collapse; font-size: 11.5px;">
              <thead><tr style="text-align: left; color: var(--text-muted); background: #f8fafc; border-bottom: 1px solid var(--border);"><th style="padding: 8px 10px;">父体关键词</th><th style="padding: 8px 10px;">覆盖变体</th><th style="padding: 8px 10px;">合计流量</th><th style="padding: 8px 10px;">代表变体</th></tr></thead>
              <tbody>${parentKeywords.slice(0, 20).map((keyword) => `<tr style="border-bottom: 1px solid var(--border-subtle);"><td style="padding: 8px 10px;">${escapeHtml(keyword.searchTerm)}${keyword.searchTermZh ? `<div style="color: var(--text-dim);">${escapeHtml(keyword.searchTermZh)}</div>` : ''}</td><td style="padding: 8px 10px;">${fmtNum(keyword.asinCount)}</td><td style="padding: 8px 10px;">${fmtNum(keyword.totalTraffic)}</td><td style="padding: 8px 10px;">${escapeHtml((keyword.asins || []).slice(0, 3).map((item) => item.asin).filter(Boolean).join('、') || '—')}</td></tr>`).join('')}</tbody>
            </table>
          </div>` : '<div style="padding: 12px; background: #f8fafc; color: var(--text-muted); border-radius: 6px; font-size: 12px;">西柚 MCP 未返回父体关键词数据，可查看查询状态或在工具明细中重试。</div>'}
        </div>
      `
      }
    </div>
  `;
}

// -----------------------------------------------------------------------------
// Tab 2: Multi-ASIN Comparison PK
// -----------------------------------------------------------------------------
function renderTabCompare() {
  const cd = state.compareData;
  return `
    <div style="padding: 20px; display: flex; flex-direction: column; gap: 18px;">
      <div class="panel-card" style="padding: 16px; display: flex; flex-direction: column; gap: 12px;">
        <div style="display: flex; gap: 10px;">
          <input id="compareAsinsInput" type="text" value="${state.compareInput}" placeholder="输入 2~5 个 ASIN，逗号或空格隔开 (如 B0H7R2X98W, B0768N9N6M)..." style="flex: 1; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: var(--radius-sm); padding: 9px 14px; font-size: 13px; color: #0f172a; outline: none; font-family: var(--font-mono); font-weight: 600;">
          <button id="btnRunCompare" class="btn btn-primary" style="padding: 0 20px;">攻防横向PK</button>
        </div>
        <div style="display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--text-muted);">
          <span>快捷对决:</span>
          <button class="compare-preset-tag btn btn-secondary btn-sm" data-asins="B0H7R2X98W, B0H7QWT72P">同父体颜色变体 PK</button>
          <button class="compare-preset-tag btn btn-secondary btn-sm" data-asins="B0768N9N6M, B00MNV8E0C">Nespresso vs AmazonBasics</button>
        </div>
      </div>

      ${
        cd
          ? `
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px;">
          ${(cd.products || [])
            .map(
              (p) => `
            <div class="panel-card" style="padding: 16px; display: flex; flex-direction: column; gap: 10px;">
              <div style="display: flex; gap: 12px; align-items: center;">
                ${p.image ? `<img src="${p.image}" style="width: 52px; height: 52px; object-fit: contain; background: #f8fafc; border-radius: 6px; border: 1px solid var(--border);">` : ''}
                <div style="min-width: 0;">
                  <span class="badge badge-orange" style="margin-bottom: 4px;">${p.asin}</span>
                  <div style="font-size: 12.5px; font-weight: 700; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${p.title}</div>
                  <div style="font-size: 11px; color: var(--text-muted);">${p.brand}</div>
                </div>
              </div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 11.5px;">
                <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px; border-radius: 4px;">
                  <div style="color: var(--text-muted);">售价</div>
                  <div style="font-weight: 700; color: #ea580c;">${fmtPrice(p.price)}</div>
                </div>
                <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px; border-radius: 4px;">
                  <div style="color: var(--text-muted);">近30天销量</div>
                  <div style="font-weight: 700; color: #059669;">${fmtNum(p.ordersLast30d)} 单</div>
                </div>
              </div>
            </div>
          `
            )
            .join('')}
        </div>

        <div class="panel-card" style="padding: 20px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
            <div style="font-size: 14px; font-weight: 700; color: #0f172a;">竞品共有核心流量大词 (交集词库)</div>
            <span class="badge badge-cyan">共有词: ${cd.sharedCount || 0} 个</span>
          </div>
          <div style="overflow-x: auto;">
            <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
              <thead>
                <tr style="border-bottom: 1px solid var(--border); color: var(--text-muted); text-align: left; background: #f8fafc;">
                  <th style="padding: 8px 12px;">共有搜索词</th>
                  ${(cd.asins || []).map((a) => `<th style="padding: 8px 12px;">${a} 自然 / 广告位</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${(cd.sharedKeywords || [])
                  .map(
                    (kw) => `
                  <tr style="border-bottom: 1px solid var(--border-subtle);">
                    <td style="padding: 10px 12px;">
                      <div style="font-weight: 600; color: #0f172a;">${kw.searchTerm}</div>
                      ${kw.searchTermZh ? `<div style="font-size: 11px; color: var(--text-dim);">${kw.searchTermZh}</div>` : ''}
                    </td>
                    ${(cd.asins || [])
                      .map((asin) => {
                        const d = (kw.asinsDetail || []).find((x) => x.asin === asin);
                        if (!d) return '<td style="padding: 10px 12px; color: var(--text-dim);">—</td>';
                        return `
                        <td style="padding: 10px 12px;">
                          <span class="badge ${d.organicRank && d.organicRank <= 5 ? 'badge-rose' : 'badge-emerald'}">自: #${d.organicRank || '—'}</span>
                          <span class="badge badge-purple">广: #${d.adRank || '—'}</span>
                        </td>
                      `;
                      })
                      .join('')}
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `
          : ''
      }
    </div>
  `;
}

// -----------------------------------------------------------------------------
// Tab 3: Keyword Explorer & ABA
// -----------------------------------------------------------------------------
function renderTabKeyword() {
  const kd = state.keywordData;
  return `
    <div style="padding: 20px; display: flex; flex-direction: column; gap: 18px;">
      <div class="panel-card" style="padding: 16px; display: flex; flex-direction: column; gap: 12px;">
        <div style="display: flex; gap: 10px;">
          <input id="keywordSearchInput" type="text" value="${state.keywordInput}" placeholder="输入亚马逊搜索词 (如 iphone 18 case wallet, coffee pods)..." style="flex: 1; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: var(--radius-sm); padding: 9px 14px; font-size: 13px; color: #0f172a; outline: none; font-weight: 600;">
          <button id="btnSearchKeyword" class="btn btn-primary" style="padding: 0 20px;">挖掘大盘与拓词</button>
        </div>
        <div style="display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--text-muted);">
          <span>热词测试:</span>
          <button class="kw-preset-tag btn btn-secondary btn-sm" data-kw="iphone 18 case wallet">iphone 18 case wallet</button>
          <button class="kw-preset-tag btn btn-secondary btn-sm" data-kw="coffee pods">coffee pods</button>
          <button class="kw-preset-tag btn btn-secondary btn-sm" data-kw="wallet phone case">wallet phone case</button>
        </div>
      </div>

      ${
        kd
          ? `
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px;">
          <div class="panel-card" style="padding: 14px;">
            <div style="font-size: 11px; color: var(--text-muted);">周搜索量</div>
            <div style="font-size: 20px; font-weight: 800; color: #0284c7; margin-top: 4px;">${fmtNum(kd.searchVolume)}</div>
          </div>
          <div class="panel-card" style="padding: 14px;">
            <div style="font-size: 11px; color: var(--text-muted);">ABA 排名</div>
            <div style="font-size: 20px; font-weight: 800; color: #ea580c; margin-top: 4px;">#${fmtNum(kd.searchFrequencyRank)}</div>
          </div>
          <div class="panel-card" style="padding: 14px;">
            <div style="font-size: 11px; color: var(--text-muted);">点击转化率 (CVR)</div>
            <div style="font-size: 20px; font-weight: 800; color: #059669; margin-top: 4px;">${fmtPct(kd.clickConversionRate)}</div>
          </div>
          <div class="panel-card" style="padding: 14px;">
            <div style="font-size: 11px; color: var(--text-muted);">建议 CPC 出价</div>
            <div style="font-size: 20px; font-weight: 800; color: #e11d48; margin-top: 4px;">$${kd.costPerClick?.suggestedBid || '—'}</div>
          </div>
        </div>

        <div class="panel-card" style="padding: 20px;">
          <div style="font-size: 14px; font-weight: 700; color: #0f172a; margin-bottom: 12px;">以词找词 · 衍生相关词与长尾机会</div>
          <div style="overflow-x: auto;">
            <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
              <thead>
                <tr style="border-bottom: 1px solid var(--border); color: var(--text-muted); text-align: left; background: #f8fafc;">
                  <th style="padding: 8px 12px;">关键词</th>
                  <th style="padding: 8px 12px;">ABA 排名</th>
                  <th style="padding: 8px 12px;">预估周搜索量</th>
                  <th style="padding: 8px 12px;">点击份额</th>
                  <th style="padding: 8px 12px;">转化份额</th>
                </tr>
              </thead>
              <tbody>
                ${(kd.relatedKeywords || [])
                  .map(
                    (r) => `
                  <tr style="border-bottom: 1px solid var(--border-subtle);">
                    <td style="padding: 10px 12px;">
                      <div style="font-weight: 600; color: #0f172a;">${r.searchTerm}</div>
                      ${r.searchTermZh ? `<div style="font-size: 11px; color: var(--text-dim);">${r.searchTermZh}</div>` : ''}
                    </td>
                    <td style="padding: 10px 12px; font-family: var(--font-mono); color: #ea580c;">#${fmtNum(r.abaRank)}</td>
                    <td style="padding: 10px 12px; font-family: var(--font-mono); color: #0284c7;">${fmtNum(r.searchVolume)}</td>
                    <td style="padding: 10px 12px;">${fmtPct(r.clickShare)}</td>
                    <td style="padding: 10px 12px; font-weight: 600; color: #059669;">${fmtPct(r.conversionShare)}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `
          : ''
      }
    </div>
  `;
}

// -----------------------------------------------------------------------------
// Tab 4: Category Market & Insights
// -----------------------------------------------------------------------------
function renderTabCategory() {
  const cat = state.categoryData;
  return `
    <div style="padding: 20px; display: flex; flex-direction: column; gap: 18px;">
      <div class="panel-card" style="padding: 16px; display: flex; gap: 10px;">
        <input id="categorySearchInput" type="text" value="${state.categoryQuery}" placeholder="输入品类关键词或 ASIN (如 flip cases, coffee)..." style="flex: 1; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: var(--radius-sm); padding: 9px 14px; font-size: 13px; color: #0f172a; outline: none; font-weight: 600;">
        <button id="btnSearchCategory" class="btn btn-primary" style="padding: 0 20px;">检索类目大盘</button>
      </div>

      ${
        cat
          ? `
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px;">
          ${(cat.categories || [])
            .map(
              (c) => `
            <div class="panel-card" style="padding: 18px; display: flex; flex-direction: column; gap: 12px;">
              <div>
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                  <span class="badge badge-orange">Level ${c.level || 5} 类目</span>
                  <span style="font-family: var(--font-mono); font-size: 11px; color: var(--text-dim);">${c.categoryId}</span>
                </div>
                <div style="font-size: 14px; font-weight: 700; color: #0f172a;">${c.name}</div>
                <div style="font-size: 11px; color: var(--text-muted);">${c.nameEn}</div>
              </div>
              <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; font-size: 11.5px;">
                <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px; border-radius: 4px;">
                  <div style="color: var(--text-muted);">月销量</div>
                  <div style="font-weight: 700; color: #059669;">${fmtNum(c.monthlySales)}</div>
                </div>
                <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px; border-radius: 4px;">
                  <div style="color: var(--text-muted);">月销售额</div>
                  <div style="font-weight: 700; color: #0284c7;">$${fmtNum(c.monthlyRevenue)}</div>
                </div>
                <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px; border-radius: 4px;">
                  <div style="color: var(--text-muted);">活跃父ASIN</div>
                  <div style="font-weight: 700; color: #ea580c;">${fmtNum(c.parentCount)}</div>
                </div>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `
          : ''
      }
    </div>
  `;
}

// -----------------------------------------------------------------------------
// Tab 5: Breakout Products
// -----------------------------------------------------------------------------
function renderTabBreakout() {
  const bo = state.breakoutData;
  return `
    <div style="padding: 20px; display: flex; flex-direction: column; gap: 18px;">
      <div class="panel-card" style="padding: 16px; display: flex; justify-content: space-between; align-items: center;">
        <div>
          <div style="font-size: 15px; font-weight: 800; color: #0f172a;">黑马爆发爆款雷达</div>
          <div style="font-size: 11.5px; color: var(--text-muted);">基于西柚官方算法，近 30 天销量陡峭上升、具备黑马潜质的代表单品</div>
        </div>
        <button id="btnScanBreakout" class="btn btn-primary">⚡ 立即重新扫描</button>
      </div>

      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 16px;">
        ${((bo && bo.products) || [])
          .map(
            (p) => `
          <div class="panel-card" style="padding: 16px; display: flex; flex-direction: column; gap: 12px;">
            <div style="display: flex; gap: 12px; align-items: flex-start;">
              ${p.image ? `<img src="${p.image}" style="width: 64px; height: 64px; object-fit: contain; background: #f8fafc; border-radius: 6px; border: 1px solid var(--border); flex-shrink: 0;">` : ''}
              <div style="min-width: 0;">
                <div style="display: flex; align-items: center; gap: 6px;">
                  <span class="badge badge-rose" style="font-size: 10px;">爆发 +${Math.round((p.salesMomRate || 1) * 100)}%</span>
                  <span style="font-family: var(--font-mono); font-size: 11px; color: var(--text-muted);">${p.asin}</span>
                </div>
                <div style="font-size: 13px; font-weight: 700; color: #0f172a; line-height: 1.4; margin-top: 4px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${p.title}</div>
              </div>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 11.5px;">
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px; border-radius: 4px;">
                <div style="color: var(--text-muted);">近30天销量</div>
                <div style="font-weight: 700; color: #059669;">${fmtNum(p.salesLast30d)} 单</div>
              </div>
              <div style="background: #f8fafc; border: 1px solid var(--border); padding: 8px; border-radius: 4px;">
                <div style="color: var(--text-muted);">月预估销售额</div>
                <div style="font-weight: 700; color: #0284c7;">${fmtPrice(p.revenueLast30d)}</div>
              </div>
            </div>
            <button class="btn btn-secondary btn-sm breakout-drill-btn" data-asin="${p.asin}">带入 ASIN 62工具全息透视</button>
          </div>
        `
          )
          .join('')}
      </div>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// Tab 6: 62-Tool Universal MCP Sandbox
// -----------------------------------------------------------------------------
function renderTabTools() {
  const tools = state.toolsCatalog || [];
  const categories = [
    { id: 'ALL', label: '全部 (62)' },
    { id: 'asin', label: 'ASIN (14)' },
    { id: 'keyword', label: '关键词 (21)' },
    { id: 'category', label: '类目 (17)' },
    { id: 'ad', label: '广告 (6)' },
    { id: 'discovery', label: '选品 (2)' },
    { id: 'system', label: '系统 (2)' },
  ];

  const filteredTools = tools.filter((t) => {
    if (state.toolFilterCategory !== 'ALL' && t.category !== state.toolFilterCategory) return false;
    if (state.toolSearchQuery) {
      const q = state.toolSearchQuery.toLowerCase();
      return t.name.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q);
    }
    return true;
  });

  const curTool = tools.find((t) => t.name === state.selectedToolName) || tools[0] || {};

  return `
    <div style="padding: 18px 20px; display: grid; grid-template-columns: 300px 1fr; gap: 18px; min-height: 600px;">
      <div class="panel-card" style="display: flex; flex-direction: column; overflow: hidden;">
        <div style="padding: 12px; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 8px;">
          <input id="toolCatalogSearchInput" type="text" value="${state.toolSearchQuery}" placeholder="搜索 62 项 MCP 工具..." style="width: 100%; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: var(--radius-sm); padding: 7px 10px; font-size: 12px; color: #0f172a; outline: none;">
          <div style="display: flex; gap: 4px; overflow-x: auto; padding-bottom: 2px;">
            ${categories
              .map(
                (c) => `
              <button class="tool-cat-btn btn btn-secondary btn-sm" data-cat="${c.id}" style="font-size: 11px; padding: 3px 8px; ${state.toolFilterCategory === c.id ? 'background: #f97316; color: #ffffff; border-color: #f97316;' : ''}">${c.label}</button>
            `
              )
              .join('')}
          </div>
        </div>

        <div style="flex: 1; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 4px; max-height: calc(100vh - 220px);">
          ${filteredTools
            .map(
              (t) => `
            <div class="tool-catalog-item ${t.name === state.selectedToolName ? 'active' : ''}" data-toolname="${t.name}">
              <div style="font-size: 12px; font-weight: 700; color: ${t.name === state.selectedToolName ? '#ea580c' : '#0f172a'}; font-family: var(--font-mono);">${t.name}</div>
              <div style="font-size: 11px; color: var(--text-muted); line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${t.summary}</div>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="panel-card" style="padding: 20px; display: flex; flex-direction: column; gap: 16px;">
        <div style="border-bottom: 1px solid var(--border); padding-bottom: 14px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
            <div style="font-size: 16px; font-weight: 800; color: #0f172a; font-family: var(--font-mono);">${curTool.name || 'Select Tool'}</div>
            <span class="badge badge-orange">${curTool.categoryName || 'MCP Tool'}</span>
          </div>
          <div style="font-size: 12px; color: #475569; line-height: 1.5; white-space: pre-wrap; max-height: 90px; overflow-y: auto; background: #f8fafc; padding: 10px 12px; border-radius: var(--radius-sm); border: 1px solid var(--border);">${curTool.fullDesc || curTool.summary || '暂无详细描述'}</div>
        </div>

        <div>
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <span style="font-size: 12px; font-weight: 600; color: var(--text-muted);">入参 JSON 字典 (Arguments)</span>
            <button id="btnLoadToolSampleArgs" class="btn btn-secondary btn-sm">💡 填入当前 ASIN 参数</button>
          </div>
          <textarea id="toolArgsTextarea" style="width: 100%; height: 110px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: var(--radius-sm); padding: 10px; font-family: var(--font-mono); font-size: 12px; color: #0369a1; outline: none;">${state.toolArgsText}</textarea>
        </div>

        <button id="btnExecuteMcpTool" class="btn btn-primary" style="padding: 10px 24px; font-size: 13px; align-self: flex-start;" ${state.toolExecuting ? 'disabled' : ''}>
          ${state.toolExecuting ? '⏳ 正在发往西柚官方 MCP 接口...' : '🚀 立即执行 MCP 工具调用'}
        </button>

        <div style="flex: 1; display: flex; flex-direction: column; gap: 8px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span style="font-size: 12px; font-weight: 600; color: var(--text-muted);">执行结果与原始响应 (JSON)</span>
            ${state.toolExecutionResult ? `<button id="btnCopyJsonResult" class="btn btn-secondary btn-sm">📋 复制结果 JSON</button>` : ''}
          </div>
          <div class="json-box" style="flex: 1; min-height: 200px;">
            ${
              state.toolExecuting
                ? '<div style="color: var(--text-muted);">⏳ 请求已发出，正在向官方西柚 MCP 拉取实时数据...</div>'
                : state.toolExecutionResult
                ? JSON.stringify(state.toolExecutionResult.data || state.toolExecutionResult, null, 2)
                : '<div style="color: var(--text-dim);">点击上方“立即执行 MCP 工具调用”按钮，此处将呈现格式化响应数据。</div>'
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// Tab 7: Account Quota
// -----------------------------------------------------------------------------
function renderTabQuota() {
  const q = state.quota || {};
  const m = q.monthly || {};
  return `
    <div style="padding: 24px; max-width: 800px; margin: 0 auto;">
      <div class="panel-card" style="padding: 24px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
          <div>
            <div style="font-size: 16px; font-weight: 800; color: #0f172a;">西柚洞察 MCP Token 账户状态</div>
            <div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">当前接入官方服务: https://mcp.xydc.com/mcp</div>
          </div>
          <button id="btnRefreshQuota" class="btn btn-secondary btn-sm">🔄 刷新额度</button>
        </div>

        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 14px; margin-top: 16px;">
          <div style="background: #f8fafc; border: 1px solid var(--border); padding: 16px; border-radius: var(--radius-sm);">
            <div style="font-size: 11.5px; color: var(--text-muted);">本月剩余可用点数</div>
            <div style="font-size: 24px; font-weight: 800; color: #059669; margin-top: 4px;">${fmtNum(m.remaining)}</div>
          </div>
          <div style="background: #f8fafc; border: 1px solid var(--border); padding: 16px; border-radius: var(--radius-sm);">
            <div style="font-size: 11.5px; color: var(--text-muted);">本月总额度上限</div>
            <div style="font-size: 24px; font-weight: 800; color: #0f172a; margin-top: 4px;">${fmtNum(m.limit)}</div>
          </div>
          <div style="background: #f8fafc; border: 1px solid var(--border); padding: 16px; border-radius: var(--radius-sm);">
            <div style="font-size: 11.5px; color: var(--text-muted);">本月已消耗点数</div>
            <div style="font-size: 24px; font-weight: 800; color: #ea580c; margin-top: 4px;">${fmtNum(m.used)}</div>
          </div>
          <div style="background: #f8fafc; border: 1px solid var(--border); padding: 16px; border-radius: var(--radius-sm);">
            <div style="font-size: 11.5px; color: var(--text-muted);">额度重置周期</div>
            <div style="font-size: 13px; font-weight: 700; color: #0284c7; margin-top: 8px;">${escapeHtml(m.resetTime || '—')}</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// Visual SVG Helpers (Light Theme Adapted)
// -----------------------------------------------------------------------------
function renderRadarSvg(r = {}) {
  const size = 220;
  const center = size / 2;
  const radius = 80;
  const keys = ['traffic', 'organic', 'sales', 'reputation', 'variation', 'adStrength'];
  const labels = ['流量规模', '自然壁垒', '销量爆发', '口碑评价', '变体深度', '广告渗透'];
  const count = keys.length;

  const points = keys.map((k, i) => {
    const rawValue = r[k];
    const val = rawValue == null || !Number.isFinite(Number(rawValue)) ? 0 : Math.min(100, Math.max(0, Number(rawValue)));
    const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
    const rDist = (val / 100) * radius;
    return `${center + rDist * Math.cos(angle)},${center + rDist * Math.sin(angle)}`;
  });

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      ${[0.25, 0.5, 0.75, 1]
        .map((pct) => {
          const ringPoints = Array.from({ length: count })
            .map((_, i) => {
              const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
              return `${center + radius * pct * Math.cos(angle)},${center + radius * pct * Math.sin(angle)}`;
            })
            .join(' ');
          return `<polygon points="${ringPoints}" fill="none" stroke="#e2e8f0" stroke-width="1.2"/>`;
        })
        .join('')}
      ${Array.from({ length: count })
        .map((_, i) => {
          const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
          return `<line x1="${center}" y1="${center}" x2="${center + radius * Math.cos(angle)}" y2="${center + radius * Math.sin(angle)}" stroke="#e2e8f0" stroke-width="1.2"/>`;
        })
        .join('')}
      <polygon points="${points.join(' ')}" fill="rgba(249, 115, 22, 0.22)" stroke="#f97316" stroke-width="2.2"/>
      ${labels
        .map((lbl, i) => {
          const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
          const x = center + (radius + 20) * Math.cos(angle);
          const y = center + (radius + 20) * Math.sin(angle);
          return `<text x="${x}" y="${y + 4}" fill="#475569" font-size="10.5" font-weight="600" text-anchor="middle">${lbl}</text>`;
        })
        .join('')}
    </svg>
  `;
}

function renderDonutSvg(organicRatio = 0) {
  const size = 180;
  const stroke = 24;
  const radius = (size - stroke) / 2;
  const circum = 2 * Math.PI * radius;
  const orgOffset = circum * (1 - organicRatio);

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform: rotate(-90deg);">
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="#f97316" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="#10b981" stroke-width="${stroke}" stroke-dasharray="${circum}" stroke-dashoffset="${orgOffset}"/>
    </svg>
  `;
}

function trendLabel(row) {
  const raw = row?.cycleDate?.startDate ?? row?.dateRange?.startDate ?? row?.date ?? row?.day ?? row?.month ?? row?.week ?? row?.startDate ?? row?.weekStartDate ?? row?.startWeek ?? row?.period ?? row?.snapshotDate ?? row?.timestamp;
  if (raw == null || typeof raw === 'object') return '';
  const text = String(raw);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(5, 10);
  if (/^\d{4}-\d{2}$/.test(text)) return text.slice(2);
  if (/^\d{10,13}$/.test(text)) {
    const date = new Date(Number(text.length === 10 ? Number(text) * 1000 : text));
    return Number.isNaN(date.valueOf()) ? text : `${date.getMonth() + 1}/${date.getDate()}`;
  }
  return text.slice(0, 12);
}

function trendNumber(row, fields) {
  for (const field of fields) {
    let value = row?.[field];
    if (value == null && field.includes('.')) value = field.split('.').reduce((current, key) => current?.[key], row);
    if (value && typeof value === 'object') value = value.value ?? value.rank ?? value.count ?? value.total ?? value.amount ?? value.price ?? value.stars ?? value.ratings;
    if (typeof value === 'string') value = value.replace(/[,\s$£€¥]/g, '');
    if (value == null || value === '') continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function trendMetric(row, metric) {
  if (metric === 'organicKeywords' || metric === 'advertisingKeywords') {
    const position = metric === 'organicKeywords' ? 'organic' : 'advertising';
    const summary = Array.isArray(row?.summary) ? row.summary.find((item) => item.position === position) : null;
    const count = trendNumber(summary, ['count']);
    if (count != null) return count;
  }
  const fields = {
    organic: ['summaryTraffic.organic', 'organicTraffic', 'organic', 'naturalTraffic', 'natural', 'organicVisits'],
    advertising: ['summaryTraffic.advertising', 'advertisingTraffic', 'adTraffic', 'advertising', 'paidTraffic', 'adVisits'],
    totalTraffic: ['totalTraffic', 'total', 'traffic', 'totalVisits'],
    orders: ['orders', 'order', 'monthlyOrders', 'orderCount', 'units', 'sales'],
    bsr: ['rank', 'bsr', 'ranking', 'salesRank', 'mainRank', 'classificationRank', 'classificationRanks.0.rank', 'classificationRanks.0.bsr', 'classificationRanks.0.value'],
    price: ['price', 'displayPrice', 'currentPrice', 'sellingPrice', 'salePrice', 'dealPrice', 'primePrice'],
    stars: ['stars', 'star', 'rating', 'averageRating'],
    ratings: ['ratings', 'ratingCount', 'reviewCount', 'reviews', 'ratingsCount'],
    organicKeywords: ['organicCount', 'organicKeywordCount', 'organicKeywords', 'naturalKeywordCount'],
    advertisingKeywords: ['advertisingCount', 'adKeywordCount', 'advertisingKeywords', 'adKeywords'],
    totalKeywords: ['totalCount', 'totalKeywordCount', 'totalKeywords', 'keywordCount', 'count'],
  };
  if (metric === 'bsr' && Array.isArray(row?.classificationRanks) && row.classificationRanks.length) {
    const mainCategoryRank = trendNumber(row.classificationRanks[0], ['rank', 'bsr', 'ranking', 'salesRank', 'value']);
    if (mainCategoryRank != null) return mainCategoryRank;
  }
  const direct = trendNumber(row, fields[metric] || []);
  if (direct != null) return direct;
  if (metric === 'totalTraffic') {
    const left = trendMetric(row, 'organic');
    const right = trendMetric(row, 'advertising');
    if (left != null && right != null) return left + right;
  }
  return null;
}

function positionTrendMetric(row, position) {
  const keys = ['positionTraffic', 'positionBreakdown', 'trafficByPosition', 'placements', 'positions', 'adPositionTraffic', 'advertisingPositions'];
  const aliases = [position, position.toUpperCase()];
  for (const key of keys) {
    const value = row?.[key];
    if (Array.isArray(value)) {
      const match = value.find((item) => aliases.includes(String(item.position ?? item.type ?? item.code ?? item.name ?? '').toLowerCase())
        || aliases.includes(String(item.position ?? item.type ?? item.code ?? item.name ?? '').toUpperCase()));
      if (match) return trendNumber(match, ['traffic', 'visits', 'count', 'value', 'total']);
    } else if (value && typeof value === 'object') {
      for (const alias of aliases) {
        if (value[alias] != null) return trendNumber({ value: value[alias] }, ['value']);
      }
    }
  }
  for (const alias of aliases) {
    if (row?.[alias] != null) return trendNumber({ value: row[alias] }, ['value']);
  }
  return null;
}

function renderTrendLineChart(rows, series, { height = 236, invert = false, emptyLabel = '西柚 MCP 暂未返回可绘制的历史数据', currency = '', decimals = 0 } = {}) {
  const data = (Array.isArray(rows) ? rows : []).map((row) => ({ row, label: trendLabel(row), values: series.map((item) => item.value(row)) }));
  if (!data.some((item) => item.values.some((value) => value != null))) return `<div style="height: ${height}px; display: flex; align-items: center; justify-content: center; text-align: center; padding: 18px; color: var(--text-muted); background: #f8fafc; border: 1px dashed var(--border); border-radius: 7px; font-size: 12px;">${escapeHtml(emptyLabel)}</div>`;

  const allValues = data.flatMap((item) => item.values).filter((value) => value != null);
  let min = Math.min(...allValues);
  let max = Math.max(...allValues);
  if (min === max) { const pad = Math.max(Math.abs(min) * 0.08, 1); min -= pad; max += pad; }
  const width = 760;
  const left = 58;
  const right = 14;
  const top = 14;
  const bottom = 36;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const xFor = (index) => left + (data.length <= 1 ? plotW / 2 : (index / (data.length - 1)) * plotW);
  const yFor = (value) => top + (invert ? (value - min) / (max - min) : 1 - (value - min) / (max - min)) * plotH;
  const compact = (value) => `${currency}${currency ? Number(value).toFixed(2) : decimals ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits: decimals }).format(value) : fmtNum(Math.round(value))}`;
  const grid = Array.from({ length: 4 }, (_, index) => {
    const ratio = index / 3;
    const value = invert ? min + ratio * (max - min) : max - ratio * (max - min);
    const y = top + ratio * plotH;
    return `<g><line x1="${left}" y1="${y.toFixed(1)}" x2="${width - right}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 4"/><text x="${left - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">${escapeHtml(compact(value))}</text></g>`;
  }).join('');
  const xLabels = Array.from(new Set([0, Math.round((data.length - 1) / 3), Math.round((data.length - 1) * 2 / 3), data.length - 1])).map((index) =>
    `<text x="${xFor(index).toFixed(1)}" y="${height - 10}" text-anchor="middle" fill="#94a3b8" font-size="10">${escapeHtml(data[index]?.label || '')}</text>`).join('');
  const lines = series.map((item, seriesIndex) => {
    let path = '';
    let penDown = false;
    const points = [];
    data.forEach((entry, index) => {
      const value = entry.values[seriesIndex];
      if (value == null) { penDown = false; return; }
      const x = xFor(index);
      const y = yFor(value);
      path += `${penDown ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)} `;
      penDown = true;
      points.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.8" fill="${item.color}" stroke="#fff" stroke-width="1.5"><title>${escapeHtml(entry.label)} · ${escapeHtml(item.label)}: ${escapeHtml(compact(value))}</title></circle>`);
    });
    return `${path ? `<path d="${path.trim()}" fill="none" stroke="${item.color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}${points.join('')}`;
  }).join('');
  const legend = series.map((item) => `<span style="display: inline-flex; align-items: center; gap: 5px; color: #475569;"><i style="width: 9px; height: 9px; border-radius: 50%; background: ${item.color}; display: inline-block;"></i>${escapeHtml(item.label)}</span>`).join('');
  return `<div style="min-width: 0;"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(series.map((item) => item.label).join('、'))}趋势图" style="width: 100%; height: auto; display: block; overflow: visible;">${grid}${lines}${xLabels}</svg><div style="display: flex; gap: 14px; flex-wrap: wrap; padding: 0 8px; font-size: 10.5px;">${legend}</div></div>`;
}

function renderTrendPanel(title, source, rows, series, options = {}) {
  const hasValues = (rows || []).some((row) => series.some((item) => item.value(row) != null));
  const chartOptions = hasValues ? options : { ...options, height: 82 };
  return `<section class="panel-card" style="padding: 16px; min-width: 0;"><div style="font-size: 13.5px; font-weight: 750; color: #0f172a;">${escapeHtml(title)}</div><div style="font-size: 10.5px; color: var(--text-muted); margin: 3px 0 8px;">${escapeHtml(source)} · ${fmtNum((rows || []).length)} 条</div>${renderTrendLineChart(rows, series, chartOptions)}</section>`;
}

// =============================================================================
// Master Render
// =============================================================================
function render() {
  const container = document.getElementById('app');
  if (!container) return;

  try {
    container.innerHTML = `
      ${renderNavbar()}
      ${renderMainTabs()}

      ${
        state.loading
          ? `
        <div style="flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 60px 20px;">
          <div style="width: 48px; height: 48px; border: 3px solid #fed7aa; border-top-color: #f97316; border-radius: 50%; animation: spin 0.8s linear infinite; margin-bottom: 16px;"></div>
          <div style="font-size: 14.5px; font-weight: 800; color: #0f172a;">${state.loadingMsg || '正在处理中...'}</div>
          <div style="font-size: 12px; color: var(--text-muted); margin-top: 6px;">西柚官方 MCP 算力集群实时穿透中</div>
        </div>
      `
          : state.mainTab === 'asin'
          ? renderTabAsin()
          : state.mainTab === 'official'
          ? renderOfficialWorkspace()
          : state.mainTab === 'compare'
          ? renderTabCompare()
          : state.mainTab === 'keyword'
          ? renderTabKeyword()
          : state.mainTab === 'category'
          ? renderTabCategory()
          : state.mainTab === 'breakout'
          ? renderTabBreakout()
          : state.mainTab === 'tools'
          ? renderTabTools()
          : renderTabQuota()
      }
    `;

    attachEventHandlers();
  } catch (err) {
    console.error('Render error:', err);
    container.innerHTML = `<div style="padding: 24px; color: #e11d48; font-weight: 700;">渲染异常: ${err.message}</div>`;
  }
}

// =============================================================================
// Event Handlers Binding
// =============================================================================
function attachEventHandlers() {
  document.querySelectorAll('.main-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mainTab = btn.getAttribute('data-tab');
      render();
    });
  });

  const countrySelect = document.getElementById('countrySelect');
  if (countrySelect) {
    countrySelect.addEventListener('change', (e) => {
      state.country = e.target.value;
      showToast(`已切换至 ${state.country} 站点`);
    });
  }
  document.getElementById('officialSupplementCountry')?.addEventListener('change', (e) => {
    state.country = e.target.value;
    state.officialSupplementRecord = null;
    const globalSelect = document.getElementById('countrySelect');
    if (globalSelect) globalSelect.value = e.target.value;
  });
  document.getElementById('btnLoadAsinSupplement')?.addEventListener('click', loadOfficialSupplement);
  document.getElementById('btnSaveAsinSupplement')?.addEventListener('click', saveOfficialSupplement);
  document.getElementById('btnCopySupplementAsin')?.addEventListener('click', async () => {
    const asin = String(document.getElementById('officialSupplementAsin')?.value || state.officialSupplementAsin || state.activeAsin || '').trim().toUpperCase();
    if (!asin) { showToast('请先输入 ASIN'); return; }
    try {
      await navigator.clipboard.writeText(asin);
      showToast(`已复制 ASIN ${asin}`);
    } catch {
      showToast('浏览器未允许剪贴板访问，请手动复制 ASIN');
    }
  });

  // Tab 1 Handlers
  const btnStart62 = document.getElementById('btnStart62Analysis');
  const asinInput = document.getElementById('asinInput');
  if (btnStart62 && asinInput) {
    btnStart62.addEventListener('click', () => trigger62AsinDeepDive(asinInput.value, state.country));
  }
  if (asinInput) {
    asinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') trigger62AsinDeepDive(asinInput.value, state.country);
    });
  }
  document.querySelectorAll('.sample-tag').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = btn.getAttribute('data-asin');
      if (a) trigger62AsinDeepDive(a, btn.dataset.country || state.country);
    });
  });
  document.querySelectorAll('.asin-subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.asinSubTab = btn.getAttribute('data-subtab');
      render();
    });
  });
  document.querySelectorAll('.switch-asin-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = btn.getAttribute('data-asin');
      if (a) trigger62AsinDeepDive(a, btn.dataset.country || state.country);
    });
  });
  document.getElementById('btnRefreshParentDeepDive')?.addEventListener('click', () => {
    if (state.activeAsin) trigger62AsinDeepDive(state.activeAsin, state.country);
  });
  document.getElementById('btnGoOfficialSupplement')?.addEventListener('click', () => {
    state.officialSupplementAsin = state.activeAsin;
    state.officialSupplementRecord = state.asinSupplement;
    state.mainTab = 'official';
    render();
  });
  document.querySelectorAll('.parent-keyword-trend-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const keyword = btn.getAttribute('data-keyword') || '';
      if (!keyword || !state.activeAsin) return;
      triggerDirectToolExecution('get_parent_asin_keyword_traffic_trends', {
        asin: state.activeAsin,
        country: state.country,
        keywords: [keyword],
        cycleFilter: { period: 'last30days' },
      });
    });
  });
  const btnToggleMatrix = document.getElementById('btnToggleMatrixSubtab');
  if (btnToggleMatrix) {
    btnToggleMatrix.addEventListener('click', () => {
      state.asinSubTab = 'matrix62';
      render();
    });
  }
  document.querySelectorAll('.hologram-chip, .manifest-card').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.inspectingToolName = chip.getAttribute('data-toolname');
      state.asinSubTab = 'matrix62';
      render();
      document.getElementById('manifestInspector')?.scrollIntoView({ behavior: 'smooth' });
    });
  });
  document.querySelectorAll('.manifest-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.manifestFilterCategory = btn.getAttribute('data-filter');
      render();
    });
  });
  document.getElementById('btnCloseInspector')?.addEventListener('click', () => {
    state.inspectingToolName = null;
    render();
  });
  document.getElementById('btnRunInspectorTool')?.addEventListener('click', () => {
    const item = ensureExecutionManifest().find((x) => x.name === state.inspectingToolName);
    if (item) triggerDirectToolExecution(state.inspectingToolName, item.inputArgs || { country: state.country });
  });
  const kwFilterInput = document.getElementById('kwFilterInput');
  if (kwFilterInput) {
    kwFilterInput.addEventListener('input', (e) => {
      state.kwSearchQuery = e.target.value;
      state.keywordPage = 1;
      render();
      const el = document.getElementById('kwFilterInput');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  }
  document.getElementById('btnPrevKeywordPage')?.addEventListener('click', () => {
    state.keywordPage = Math.max(1, state.keywordPage - 1);
    render();
  });
  document.getElementById('btnNextKeywordPage')?.addEventListener('click', () => {
    state.keywordPage += 1;
    render();
  });
  document.getElementById('btnLoadMonthlyKeywords')?.addEventListener('click', triggerMonthlyKeywordAnalysis);
  document.getElementById('btnExportMonthlyKeywords')?.addEventListener('click', () => {
    const rows = state.monthlyKeywordData?.list || [];
    const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csv = ['Keyword,KeywordZh,TotalTraffic,OrganicTraffic,AdTraffic,OrganicRank,AdRank', ...rows.map((row) => [row.searchTerm,row.searchTermZh,row.totalTraffic,row.organicTraffic,row.adTraffic,row.organicRank,row.adRank].map(quote).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF',csv], {type:'text/csv;charset=utf-8;'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${state.activeAsin}_monthly_keywords_${state.country}.csv`;
    document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
    showToast(`已导出 ${fmtNum(rows.length)} 个三个月关键词`);
  });
  document.getElementById('cogsSlider')?.addEventListener('input', (e) => {
    state.cogs = parseFloat(e.target.value);
    render();
  });
  document.getElementById('shipSlider')?.addEventListener('input', (e) => {
    state.shippingCost = parseFloat(e.target.value);
    render();
  });
  document.getElementById('btnExportKeywordsCsv')?.addEventListener('click', () => {
    const list = state.data?.keywords?.list || [];
    let csv = 'Keyword,KeywordZh,TotalTraffic,TrafficRatio,OrganicRank,AdRank\n';
    list.forEach((kw) => {
      csv += `"${kw.searchTerm}","${kw.searchTermZh || ''}",${kw.totalTraffic},${kw.trafficRatio},${kw.organicRank || ''},${kw.adRank || ''}\n`;
    });
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${state.activeAsin}_keywords_${state.country}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('关键词 CSV 导出成功');
  });

  // Tab 2 Handlers (Compare)
  const compareInput = document.getElementById('compareAsinsInput');
  document.getElementById('btnRunCompare')?.addEventListener('click', () => {
    if (compareInput) {
      state.compareInput = compareInput.value;
      triggerCompareAnalysis(compareInput.value, state.country);
    }
  });
  document.querySelectorAll('.compare-preset-tag').forEach((btn) => {
    btn.addEventListener('click', () => {
      const as = btn.getAttribute('data-asins');
      if (as) {
        state.compareInput = as;
        triggerCompareAnalysis(as, state.country);
      }
    });
  });

  // Tab 3 Handlers (Keyword)
  const kwInput = document.getElementById('keywordSearchInput');
  document.getElementById('btnSearchKeyword')?.addEventListener('click', () => {
    if (kwInput) {
      state.keywordInput = kwInput.value;
      triggerKeywordAnalysis(kwInput.value, state.country);
    }
  });
  document.querySelectorAll('.kw-preset-tag').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kw = btn.getAttribute('data-kw');
      if (kw) {
        state.keywordInput = kw;
        triggerKeywordAnalysis(kw, state.country);
      }
    });
  });

  // Tab 4 Handlers (Category)
  const catInput = document.getElementById('categorySearchInput');
  document.getElementById('btnSearchCategory')?.addEventListener('click', () => {
    if (catInput) {
      state.categoryQuery = catInput.value;
      triggerCategorySearch(catInput.value, state.country);
    }
  });

  // Tab 5 Handlers (Breakout)
  document.getElementById('btnScanBreakout')?.addEventListener('click', () => triggerBreakoutScan(state.country));
  document.querySelectorAll('.breakout-drill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = btn.getAttribute('data-asin');
      if (a) {
        state.mainTab = 'asin';
        trigger62AsinDeepDive(a, state.country);
      }
    });
  });

  // Tab 6 Handlers (62 Tools Playground)
  const toolSearchInput = document.getElementById('toolCatalogSearchInput');
  if (toolSearchInput) {
    toolSearchInput.addEventListener('input', (e) => {
      state.toolSearchQuery = e.target.value;
      render();
      const el = document.getElementById('toolCatalogSearchInput');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  }
  document.querySelectorAll('.tool-cat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.toolFilterCategory = btn.getAttribute('data-cat');
      render();
    });
  });
  document.querySelectorAll('.tool-catalog-item').forEach((item) => {
    item.addEventListener('click', () => {
      const name = item.getAttribute('data-toolname');
      state.selectedToolName = name;
      const t = (state.toolsCatalog || []).find((x) => x.name === name);
      state.toolArgsText = JSON.stringify(contextualToolArgs(t), null, 2);
      state.toolExecutionResult = null;
      render();
    });
  });
  document.getElementById('btnLoadToolSampleArgs')?.addEventListener('click', () => {
    const t = (state.toolsCatalog || []).find((x) => x.name === state.selectedToolName);
    if (t) {
      state.toolArgsText = JSON.stringify(contextualToolArgs(t), null, 2);
      const ta = document.getElementById('toolArgsTextarea');
      if (ta) ta.value = state.toolArgsText;
      showToast('已按当前 ASIN 和站点加载参数');
    }
  });
  document.getElementById('btnExecuteMcpTool')?.addEventListener('click', () => {
    const ta = document.getElementById('toolArgsTextarea');
    if (ta) state.toolArgsText = ta.value;
    try {
      const argsObj = JSON.parse(state.toolArgsText || '{}');
      triggerDirectToolExecution(state.selectedToolName, argsObj);
    } catch {
      showToast('JSON 格式不合法，请检查参数');
    }
  });
  document.getElementById('btnCopyJsonResult')?.addEventListener('click', () => {
    if (state.toolExecutionResult) {
      navigator.clipboard.writeText(JSON.stringify(state.toolExecutionResult.data || state.toolExecutionResult, null, 2));
      showToast('JSON 结果已复制到剪贴板');
    }
  });

  // Tab 7 Handlers (Quota)
  document.getElementById('btnRefreshQuota')?.addEventListener('click', () => triggerRefreshQuota());
}

const styleEl = document.createElement('style');
styleEl.textContent = `@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`;
document.head.appendChild(styleEl);

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    const sc = result.structuredContent;
    if (sc.initialTab) state.mainTab = sc.initialTab;
    if (Object.prototype.hasOwnProperty.call(sc, 'data')) {
      state.data = sc.data;
      state.asinQueryError = null;
      state.cogs = 0;
      state.shippingCost = 0;
    }
    if (sc.activeAsin && state.activeAsin !== sc.activeAsin) state.monthlyKeywordData = null;
    if (sc.activeAsin) state.activeAsin = sc.activeAsin;
    if (sc.country) state.country = sc.country;
    if (sc.activeAsin) state.officialSupplementAsin = sc.activeAsin;
    if (Object.prototype.hasOwnProperty.call(sc, 'supplement')) {
      state.asinSupplement = sc.supplement || null;
      state.officialSupplementRecord = sc.supplement || null;
    }
    if (sc.history) state.history = sc.history;
    if (sc.toolsCatalog) state.toolsCatalog = sc.toolsCatalog;
    if (sc.quota) state.quota = sc.quota;
    render();
  }
};

async function init() {
  render();
  try {
    await app.connect();
  } catch (err) {
    console.warn('ext-apps host connection note:', err);
  }
}

init();
