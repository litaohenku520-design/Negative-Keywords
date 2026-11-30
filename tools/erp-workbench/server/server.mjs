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
  previewFileHeaders,
  resolveExportFile,
  resolveUploadedFile,
  saveUploadedFile,
  sanitizeUploadedFileName,
  UPLOADS_DIR,
  STORE_ID,
} from './engines/file-io.mjs';
import {
  analyzeInventorySales,
  loadInventorySalesResult,
} from './engines/inventory-sales-engine.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_URI = 'ui://upbestks-inventory-sales/app.html';
const APP_HTML_PATH = path.join(__dirname, 'dist', 'app.html');
const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 32 * 1024;
const uploadSessions = new Map();

function beginUploadSession(fileName, fileSize) {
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
  const preview = await previewFileHeaders(filePath, 0);
  return { path: filePath, ...preview };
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
        properties: { fileName: { type: 'string' }, fileSize: { type: 'number' } },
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
      description: '预览已上传报告的工作表和列标题，用于库存销售分析的列匹配。',
      inputSchema: {
        type: 'object',
        required: ['filePath'],
        properties: {
          filePath: { type: 'string' },
          sheet: { type: ['number', 'string'] },
        },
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
      description: '读取当前插件店铺最近一次库存销售分析结果。',
      inputSchema: { type: 'object', properties: {} },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'inventory_sales_download_export',
      title: '下载库存销售 Excel',
      description: '读取本插件最近生成的库存销售分析 Excel，供页面下载。',
      inputSchema: {
        type: 'object',
        required: ['exportPath'],
        properties: { exportPath: { type: 'string' } },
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
        structuredContent: { storeId: STORE_ID, result },
      };
    }

    if (name === 'inventory_sales_upload_file') {
      const filePath = saveUploadedFile(args.fileName, args.base64Content);
      const preview = await previewFileHeaders(filePath, 0);
      return {
        content: [{ type: 'text', text: `已上传 ${preview.fileName}，共 ${preview.rowCount} 行。` }],
        structuredContent: { path: filePath, ...preview },
      };
    }

    if (name === 'inventory_sales_upload_begin') {
      const session = beginUploadSession(args.fileName, args.fileSize);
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
      const preview = await previewFileHeaders(filePath, args.sheet ?? 0);
      return {
        content: [{ type: 'text', text: `已读取 ${preview.fileName} 表头，共 ${preview.headers.length} 列。` }],
        structuredContent: preview,
      };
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
        structuredContent: result,
      };
    }

    if (name === 'inventory_sales_get_result') {
      const result = loadInventorySalesResult();
      return {
        content: [{ type: 'text', text: result ? '已读取最近一次库存销售分析。' : '当前尚无库存销售分析结果。' }],
        structuredContent: { result },
      };
    }

    if (name === 'inventory_sales_download_export') {
      const exportPath = resolveExportFile(args.exportPath);
      return {
        content: [{ type: 'text', text: `已准备下载 ${path.basename(exportPath)}。` }],
        structuredContent: {
          fileName: path.basename(exportPath),
          base64Content: fs.readFileSync(exportPath).toString('base64'),
        },
      };
    }

    if (name === 'inventory_sales_clear_data') {
      clearInventorySalesData();
      return {
        content: [{ type: 'text', text: '已清空本插件保存的库存销售上传文件、结果和导出文件。' }],
        structuredContent: { cleared: true },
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
