import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  clearInventorySalesData,
  ensureExportDir,
  resolveExportFile,
  resolveUploadedFile,
  saveUploadedFile,
  sanitizeUploadedFileName,
  UPLOADS_DIR,
  STORE_ID,
} from './engines/file-io.mjs';
import {
  analyzeInventorySales,
  clearModelMapping,
  importModelMappingFile,
  loadInventorySalesResult,
  loadModelMapping,
  previewInventoryFileHeaders,
} from './engines/inventory-sales-engine.mjs';
import { getCanonicalOverview, getCanonicalStatus, queueCanonicalImport } from './engines/canonical-bridge.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_URI = 'ui://upbestks-inventory-sales/app.html';
const APP_HTML_PATH = path.join(__dirname, 'dist', 'app.html');
const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 32 * 1024;
const DOWNLOAD_CHUNK_BYTES = 32 * 1024;
const RESULT_PAGE_SIZE = 60;
const uploadSessions = new Map();

function paginateResult(result, requestedPage = 0) {
  if (!result) return null;
  const allRows = Array.isArray(result.rows) ? result.rows : Array.isArray(result.previewRows) ? result.previewRows : [];
  const totalPages = Math.max(1, Math.ceil(allRows.length / RESULT_PAGE_SIZE));
  const numericPage = Number(requestedPage);
  const page = Number.isSafeInteger(numericPage) ? Math.max(0, Math.min(totalPages - 1, numericPage)) : 0;
  const { rows: _rows, previewRows: _previewRows, ...metadata } = result;
  return {
    ...metadata,
    rows: allRows.slice(page * RESULT_PAGE_SIZE, (page + 1) * RESULT_PAGE_SIZE),
    rowPage: { page, pageSize: RESULT_PAGE_SIZE, totalRows: allRows.length, totalPages },
  };
}

function readResultPage(requestedPage = 0) {
  const result = loadInventorySalesResult();
  if (!result) return { page: 0, pageSize: RESULT_PAGE_SIZE, totalRows: 0, totalPages: 0, rows: [] };
  const allRows = Array.isArray(result.rows) ? result.rows : Array.isArray(result.previewRows) ? result.previewRows : [];
  const numericPage = Number(requestedPage);
  const totalPages = Math.max(1, Math.ceil(allRows.length / RESULT_PAGE_SIZE));
  if (!Number.isSafeInteger(numericPage) || numericPage < 0 || numericPage >= totalPages) {
    throw new Error('库存明细页码无效，请刷新结果后重试');
  }
  return {
    page: numericPage,
    pageSize: RESULT_PAGE_SIZE,
    totalRows: allRows.length,
    totalPages,
    rows: allRows.slice(numericPage * RESULT_PAGE_SIZE, (numericPage + 1) * RESULT_PAGE_SIZE),
  };
}

const RESTORED_SOURCE_LABELS = new Map([
  ['FBA', 'fba'],
  ['补货建议', 'restock'],
  ['广告昨天', 'ad'],
  ['广告30天', 'ad30d'],
  ['货件', 'shipment'],
]);

function originalUploadName(filePath) {
  return path.basename(filePath).replace(/^\d+_(?:[a-f\d]{8}_)?/i, '');
}

async function previewSavedSources(result) {
  if (!result) return {};
  const storedFiles = { suanduck: result.fileName };
  for (const entry of Array.isArray(result.extraSources) ? result.extraSources : []) {
    const value = String(entry || '');
    const separator = value.indexOf(':');
    if (separator < 0) continue;
    const source = RESTORED_SOURCE_LABELS.get(value.slice(0, separator));
    const fileName = value.slice(separator + 1).trim();
    if (source && fileName) storedFiles[source] = fileName;
  }

  const previews = {};
  for (const [source, storedName] of Object.entries(storedFiles)) {
    if (!storedName) continue;
    try {
      const filePath = resolveUploadedFile(storedName);
      const preview = await previewInventoryFileHeaders(filePath, source, 0);
      previews[source] = {
        ...preview,
        path: filePath,
        displayName: originalUploadName(filePath),
      };
    } catch {
      // An older result can outlive its source files; keep restoring the remaining reports.
    }
  }
  return previews;
}

function beginUploadSession(fileName, fileSize, source = '') {
  const safeName = sanitizeUploadedFileName(fileName);
  const size = Number(fileSize);
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_UPLOAD_BYTES) {
    throw new Error('单个报告必须大于 0 且不能超过 40 MB');
  }
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const uploadId = randomUUID();
  const partialPath = path.join(UPLOADS_DIR, `.upload-${uploadId}.part`);
  fs.writeFileSync(partialPath, Buffer.alloc(0));
  uploadSessions.set(uploadId, {
    safeName,
    source: String(source || ''),
    fileSize: size,
    receivedBytes: 0,
    nextChunk: 0,
    partialPath,
  });
  return { uploadId, chunkBytes: UPLOAD_CHUNK_BYTES, fileSize: size };
}

function appendUploadChunk(uploadId, index, base64Chunk) {
  const session = uploadSessions.get(String(uploadId || ''));
  if (!session) throw new Error('上传会话已失效，请重新选择文件');
  const chunkIndex = Number(index);
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex !== session.nextChunk) {
    throw new Error('文件分片顺序不正确，请重新上传');
  }
  const encoded = String(base64Chunk || '');
  if (!encoded || encoded.length > Math.ceil(UPLOAD_CHUNK_BYTES / 3) * 4 + 4) {
    throw new Error('上传分片为空或超过限制');
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new Error('上传分片编码无效');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > UPLOAD_CHUNK_BYTES || session.receivedBytes + bytes.length > session.fileSize) {
    throw new Error('上传分片大小不正确');
  }
  fs.appendFileSync(session.partialPath, bytes);
  session.receivedBytes += bytes.length;
  session.nextChunk += 1;
  return { receivedBytes: session.receivedBytes, fileSize: session.fileSize };
}

async function finishUploadSession(uploadId) {
  const id = String(uploadId || '');
  const session = uploadSessions.get(id);
  if (!session) throw new Error('上传会话已失效，请重新选择文件');
  if (session.receivedBytes !== session.fileSize) {
    throw new Error(`文件尚未传完：已接收 ${session.receivedBytes} / ${session.fileSize} 字节`);
  }
  const filePath = path.join(UPLOADS_DIR, `${Date.now()}_${id.slice(0, 8)}_${session.safeName}`);
  fs.renameSync(session.partialPath, filePath);
  uploadSessions.delete(id);
  const preview = await previewInventoryFileHeaders(filePath, session.source, 0);
  return { path: filePath, ...preview, canonicalImport: queueCanonicalImport(filePath) };
}

function abortUploadSession(uploadId) {
  const id = String(uploadId || '');
  const session = uploadSessions.get(id);
  if (!session) return { aborted: false };
  if (fs.existsSync(session.partialPath)) fs.unlinkSync(session.partialPath);
  uploadSessions.delete(id);
  return { aborted: true };
}

const server = new Server(
  { name: 'upbestks_erp_workbench', version: '1.1.0' },
  { capabilities: { tools: {}, resources: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'open_workbench',
      title: '库存销售分析',
      description: '打开独立的库存销售分析页面。用户直接上传赛狐库存销售表、FBA 库存快照、广告商品报告和 FBA 货件报告。',
      inputSchema: { type: 'object', properties: {} },
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: '库存销售分析' },
            { type: 'global', title: '库存销售分析' },
          ],
        },
      },
    },
    {
      name: 'inventory_sales_upload_file',
      title: '上传库存销售报告',
      description: '把用户从库存销售分析页面选择的 Excel 或 CSV 报告保存到该插件自己的数据目录。',
      inputSchema: {
        type: 'object',
        required: ['fileName', 'base64Content'],
        properties: {
          fileName: { type: 'string' },
          base64Content: { type: 'string' },
          source: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_upload_begin',
      title: '开始分段上传库存报告',
      description: '为库存销售页面创建分段文件上传会话，避免大文件超过 MCP 消息长度限制。',
      inputSchema: {
        type: 'object',
        required: ['fileName', 'fileSize'],
        properties: { fileName: { type: 'string' }, fileSize: { type: 'number' }, source: { type: 'string' } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_upload_chunk',
      title: '上传库存报告分片',
      description: '上传库存报告的一小段 Base64 数据；页面会自动按顺序分段发送。',
      inputSchema: {
        type: 'object',
        required: ['uploadId', 'index', 'base64Chunk'],
        properties: {
          uploadId: { type: 'string' },
          index: { type: 'number' },
          base64Chunk: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_upload_finish',
      title: '完成库存报告上传',
      description: '校验所有分片并完成库存报告上传，随后读取文件表头预览。',
      inputSchema: {
        type: 'object',
        required: ['uploadId'],
        properties: { uploadId: { type: 'string' } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_upload_abort',
      title: '取消库存报告上传',
      description: '取消未完成的库存报告分段上传并清理临时文件。',
      inputSchema: {
        type: 'object',
        required: ['uploadId'],
        properties: { uploadId: { type: 'string' } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_preview_headers',
      title: '预览库存报告表头',
      description: '按报告类型自动定位表头并识别字段，返回工作表、样例和列映射；未识别关键字段时用于手动校准。',
      inputSchema: {
        type: 'object',
        required: ['filePath'],
        properties: {
          filePath: { type: 'string' },
          sheet: { type: ['number', 'string'] },
          source: { type: 'string' },
        },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_canonical_status',
      title: '标准化报表导入状态',
      description: '查看当前店铺报表异步写入分析库的队列、完成行数和失败原因。',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_canonical_overview',
      title: '标准化分析库概览',
      description: '查询当前店铺最新导入报表的销售、广告、库存和货件概览及来源日期。',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_canonical_rebuild',
      title: '将已上传报表写入分析库',
      description: '将当前店铺已上传并选中的报告排入标准化分析库；已有同内容文件会自动跳过。',
      inputSchema: {
        type: 'object', required: ['filePaths'],
        properties: { filePaths: { type: 'array', items: { type: 'string' }, maxItems: 20 } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_analyze',
      title: '执行库存销售分析',
      description: '使用插件内置的库存销售分析引擎，按赛狐三 Sheet、广告 C-J 匹配、FBA 快照和货件规则计算库存风险、销售结构和周转；可选补货建议表按 SKU 匹配动态日均销量、采购在途及多周期销量，并生成 Excel。',
      inputSchema: {
        type: 'object',
        required: ['filePath'],
        properties: {
          filePath: { type: 'string' },
          fbaFilePath: { type: 'string' },
          restockFilePath: { type: 'string' },
          adYesterdayFilePath: { type: 'string' },
          ad30dFilePath: { type: 'string' },
          shipmentFilePath: { type: 'string' },
          columnMapping: { type: 'object' },
          matchKeyConfig: { type: 'object' },
          dataDays: { type: 'number' },
          exportExcel: { type: 'boolean' },
        },
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    {
      name: 'inventory_sales_get_result',
      title: '读取最近库存销售结果',
      description: '读取最近库存销售分析摘要和首批明细；大量商品明细由页面通过分页工具继续加载。',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_get_result_page',
      title: '分页读取库存销售明细',
      description: '按页读取最近库存销售分析中的商品行，避免大结果超过 MCP 单条消息限制。',
      inputSchema: {
        type: 'object',
        required: ['page'],
        properties: { page: { type: 'number' } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_download_export',
      title: '下载库存销售 Excel',
      description: '读取较小的库存销售分析 Excel；较大文件请由页面使用分块下载工具。',
      inputSchema: {
        type: 'object',
        required: ['exportPath'],
        properties: { exportPath: { type: 'string' } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_download_export_info',
      title: '读取库存销售 Excel 下载信息',
      description: '读取导出文件名、大小和分块大小，不传输整个 Excel 内容。',
      inputSchema: {
        type: 'object',
        required: ['exportPath'],
        properties: { exportPath: { type: 'string' } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_download_export_chunk',
      title: '分块读取库存销售 Excel',
      description: '按字节偏移读取一小块 Excel Base64 内容，避免大型文件超过 MCP 消息限制。',
      inputSchema: {
        type: 'object',
        required: ['exportPath', 'offset'],
        properties: { exportPath: { type: 'string' }, offset: { type: 'number' } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_clear_data',
      title: '清空库存销售数据',
      description: '删除当前店铺在本插件内上传的库存报告、导出文件和最近一次分析结果。',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_get_model_mapping',
      title: '读取机型SKU映射',
      description: '读取当前店铺已保存的 MSKU 到机型映射表摘要。',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_import_model_mapping',
      title: '导入机型SKU映射文件',
      description: '从已上传的 Excel/CSV/TXT 映射文件导入原始MSKU到映射机型规则并持久化保存。',
      inputSchema: {
        type: 'object',
        required: ['filePath'],
        properties: { filePath: { type: 'string' } },
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_clear_model_mapping',
      title: '清空机型SKU映射',
      description: '清除当前店铺自定义的机型SKU映射文件。',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
  ],
}));

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [{ uri: APP_URI, name: '库存销售分析', mimeType: 'text/html;profile=mcp-app' }],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) throw new Error(`Unknown resource: ${request.params.uri}`);
  const html = fs.existsSync(APP_HTML_PATH)
    ? fs.readFileSync(APP_HTML_PATH, 'utf8')
    : '<!doctype html><html><body><h3>UI 尚未构建，请运行 npm run build</h3></body></html>';
  return {
    contents: [{
      uri: APP_URI,
      mimeType: 'text/html;profile=mcp-app',
      text: html,
      _meta: { ui: { prefersBorder: false } },
    }],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    if (name === 'open_workbench') {
      const result = loadInventorySalesResult();
      return {
        content: [{ type: 'text', text: '已打开库存销售分析。报告请直接上传到本插件页面。' }],
        structuredContent: { storeId: STORE_ID, hasResult: Boolean(result) },
      };
    }

    if (name === 'inventory_sales_upload_file') {
      const filePath = saveUploadedFile(args.fileName, args.base64Content);
      const preview = await previewInventoryFileHeaders(filePath, args.source || '', 0);
      return {
        content: [{ type: 'text', text: `已上传 ${preview.fileName}，共 ${preview.rowCount} 行。` }],
        structuredContent: { path: filePath, ...preview, canonicalImport: queueCanonicalImport(filePath) },
      };
    }

    if (name === 'inventory_sales_upload_begin') {
      const session = beginUploadSession(args.fileName, args.fileSize, args.source || '');
      return {
        content: [{ type: 'text', text: `已准备分段上传 ${args.fileName}。` }],
        structuredContent: session,
      };
    }

    if (name === 'inventory_sales_upload_chunk') {
      const progress = appendUploadChunk(args.uploadId, args.index, args.base64Chunk);
      return {
        content: [{ type: 'text', text: `已接收 ${progress.receivedBytes} / ${progress.fileSize} 字节。` }],
        structuredContent: progress,
      };
    }

    if (name === 'inventory_sales_upload_finish') {
      const uploaded = await finishUploadSession(args.uploadId);
      return {
        content: [{ type: 'text', text: `已上传 ${uploaded.fileName}，共 ${uploaded.rowCount} 行。` }],
        structuredContent: uploaded,
      };
    }

    if (name === 'inventory_sales_upload_abort') {
      const result = abortUploadSession(args.uploadId);
      return {
        content: [{ type: 'text', text: result.aborted ? '已取消未完成上传。' : '上传会话已结束。' }],
        structuredContent: result,
      };
    }

    if (name === 'inventory_sales_preview_headers') {
      const filePath = resolveUploadedFile(args.filePath);
      const preview = await previewInventoryFileHeaders(filePath, args.source || '', args.sheet ?? 0);
      return {
        content: [{ type: 'text', text: `已读取 ${preview.fileName} 表头，共 ${preview.headers.length} 列。` }],
        structuredContent: preview,
      };
    }

    if (name === 'inventory_sales_canonical_status') {
      return { content: [{ type: 'text', text: '已读取标准化导入状态。' }], structuredContent: getCanonicalStatus() };
    }

    if (name === 'inventory_sales_canonical_overview') {
      const overview = await getCanonicalOverview();
      return { content: [{ type: 'text', text: overview.available ? '已读取分析库概览。' : '当前店铺尚无标准化分析库。' }], structuredContent: overview };
    }

    if (name === 'inventory_sales_canonical_rebuild') {
      const paths = [...new Set(Array.isArray(args.filePaths) ? args.filePaths.slice(0, 20) : [])];
      const jobs = paths.map(filePath => queueCanonicalImport(filePath));
      return { content: [{ type: 'text', text: `已将 ${jobs.filter(job => job.queued).length} 份报告排入分析库。` }],
        structuredContent: { queued: jobs.filter(job => job.queued).length, jobs } };
    }

    if (name === 'inventory_sales_analyze') {
      const fileArguments = { ...args };
      for (const key of ['filePath', 'fbaFilePath', 'restockFilePath', 'adYesterdayFilePath', 'ad30dFilePath', 'shipmentFilePath']) {
        if (fileArguments[key]) fileArguments[key] = resolveUploadedFile(fileArguments[key]);
      }
      const result = await analyzeInventorySales(fileArguments);
      return {
        content: [{
          type: 'text',
          text: `库存销售分析完成，共 ${result.totalSkus} 个商品，断货高危 ${result.riskCounts.断货高危} 个、补货预警 ${result.riskCounts.补货预警} 个。${result.exportPath ? 'Excel 已生成，可从页面下载。' : ''}`,
        }],
        structuredContent: paginateResult(result),
      };
    }

    if (name === 'inventory_sales_get_result') {
      const result = loadInventorySalesResult();
      return {
        content: [{ type: 'text', text: result ? '已读取最近一次库存销售分析。' : '当前尚无库存销售分析结果。' }],
        structuredContent: {
          result: paginateResult(result),
          sources: await previewSavedSources(result),
        },
      };
    }

    if (name === 'inventory_sales_get_result_page') {
      const page = readResultPage(args.page);
      return {
        content: [{ type: 'text', text: `已读取第 ${page.page + 1} / ${page.totalPages} 页库存明细。` }],
        structuredContent: page,
      };
    }

    if (name === 'inventory_sales_download_export') {
      const exportPath = resolveExportFile(args.exportPath);
      const stat = fs.statSync(exportPath);
      if (stat.size > 256 * 1024) {
        throw new Error('该 Excel 文件较大，请在页面点击下载；页面会自动分块传输。');
      }
      return {
        content: [{ type: 'text', text: `已准备下载 ${path.basename(exportPath)}。` }],
        structuredContent: {
          fileName: path.basename(exportPath),
          base64Content: fs.readFileSync(exportPath).toString('base64'),
        },
      };
    }

    if (name === 'inventory_sales_download_export_info') {
      const exportPath = resolveExportFile(args.exportPath);
      const stat = fs.statSync(exportPath);
      return {
        content: [{ type: 'text', text: `已准备下载 ${path.basename(exportPath)}，共 ${stat.size} 字节。` }],
        structuredContent: {
          fileName: path.basename(exportPath),
          fileSize: stat.size,
          chunkBytes: DOWNLOAD_CHUNK_BYTES,
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
      };
    }

    if (name === 'inventory_sales_download_export_chunk') {
      const exportPath = resolveExportFile(args.exportPath);
      const stat = fs.statSync(exportPath);
      const offset = Number(args.offset);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= stat.size) {
        throw new Error('Excel 下载分块位置无效');
      }
      const chunkLength = Math.min(DOWNLOAD_CHUNK_BYTES, stat.size - offset);
      const buffer = Buffer.alloc(chunkLength);
      const descriptor = fs.openSync(exportPath, 'r');
      let bytesRead = 0;
      try {
        while (bytesRead < chunkLength) {
          const count = fs.readSync(descriptor, buffer, bytesRead, chunkLength - bytesRead, offset + bytesRead);
          if (count <= 0) break;
          bytesRead += count;
        }
      } finally {
        fs.closeSync(descriptor);
      }
      if (bytesRead !== chunkLength) throw new Error('读取 Excel 下载分块失败，请重试');
      return {
        content: [{ type: 'text', text: `已读取 Excel 字节 ${offset}–${offset + bytesRead}。` }],
        structuredContent: { offset, bytesRead, base64Content: buffer.toString('base64') },
      };
    }

    if (name === 'inventory_sales_clear_data') {
      clearInventorySalesData();
      return {
        content: [{ type: 'text', text: '已清空本插件保存的库存销售上传文件、结果和导出文件。' }],
        structuredContent: { cleared: true },
      };
    }

    if (name === 'inventory_sales_get_model_mapping') {
      const info = loadModelMapping();
      return {
        content: [{ type: 'text', text: info.count ? `已加载 ${info.count} 条机型映射（${info.fileName}）。` : '当前未配置机型SKU映射。' }],
        structuredContent: { fileName: info.fileName, updatedAt: info.updatedAt, count: info.count },
      };
    }

    if (name === 'inventory_sales_import_model_mapping') {
      const info = await importModelMappingFile(resolveUploadedFile(args.filePath));
      return {
        content: [{ type: 'text', text: `已导入 ${info.count} 条机型SKU映射（${info.fileName}）。` }],
        structuredContent: { fileName: info.fileName, updatedAt: info.updatedAt, count: info.count },
      };
    }

    if (name === 'inventory_sales_clear_model_mapping') {
      const info = clearModelMapping();
      return {
        content: [{ type: 'text', text: '已清空自定义机型SKU映射。' }],
        structuredContent: { fileName: info.fileName, updatedAt: info.updatedAt, count: info.count },
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (error) {
    return {
      isError: true,
      content: [{ type: 'text', text: `库存销售分析失败：${error.message}` }],
      structuredContent: { error: error.message },
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
