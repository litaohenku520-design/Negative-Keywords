import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App as McpApp } from '@modelcontextprotocol/ext-apps';
import {
  Alert,
  Button,
  Card,
  Col,
  ConfigProvider,
  Divider,
  Empty,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  BarChartOutlined,
  DeleteOutlined,
  DownloadOutlined,
  InboxOutlined,
  PlusOutlined,
  SettingOutlined,
  TableOutlined,
} from '@ant-design/icons';

const { Title, Text } = Typography;
const { Dragger } = Upload;
const mcpApp = new McpApp({ name: '库存销售分析', version: '1.1.0' }, {});

function colLetter(i) {
  let s = '';
  let n = i;
  while (n >= 0) {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}
async function readFileChunkAsBase64(file, start, end) {
  const bytes = new Uint8Array(await file.slice(start, end).arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function DonutCard({ title, entries, total, centerLabel = '商品' }) {
  const values = entries.map((entry) => Math.max(0, Number(entry.value) || 0));
  const sum = values.reduce((acc, value) => acc + value, 0);
  let cursor = 0;
  const stops = entries.map((entry, index) => {
    const start = cursor;
    cursor += sum > 0 ? values[index] / sum * 100 : 0;
    return `${entry.color} ${start}% ${cursor}%`;
  });
  const chartBackground = sum > 0 ? `conic-gradient(${stops.join(', ')})` : '#e8edf5';
  return (
    <Card size="small" title={title} style={{ height: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 28, minHeight: 220, flexWrap: 'wrap' }}>
        <div style={{ width: 176, height: 176, borderRadius: '50%', background: chartBackground, display: 'grid', placeItems: 'center', flex: '0 0 auto' }}>
          <div style={{ width: 110, height: 110, borderRadius: '50%', background: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', boxShadow: 'inset 0 0 0 1px #eef1f6' }}>
            <Text strong style={{ fontSize: 25, lineHeight: 1.1 }}>{total}</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>{centerLabel}</Text>
          </div>
        </div>
        <Space direction="vertical" size={10} style={{ minWidth: 160 }}>
          {entries.map((entry) => <Space key={entry.label} size={8}>
            <span style={{ width: 9, height: 9, borderRadius: 2, background: entry.color, display: 'inline-block' }} />
            <Text type="secondary">{entry.label}</Text>
            <Text strong>{Number(entry.value || 0).toLocaleString()}</Text>
          </Space>)}
        </Space>
      </div>
    </Card>
  );
}

// ============================================================

function InventorySalesTab({ ready, storeId, callTool, busy }) {
  const [salesPath, setSalesPath] = useState('');
  const [fbaPath, setFbaPath] = useState('');
  const [restockPath, setRestockPath] = useState('');
  const [adYesterdayPath, setAdYesterdayPath] = useState('');
  const [ad30dPath, setAd30dPath] = useState('');
  const [shipmentPath, setShipmentPath] = useState('');
  const [sourceNames, setSourceNames] = useState({});
  const [sourcePreviews, setSourcePreviews] = useState({});
  const [dataDays, setDataDays] = useState(22);
  const [matchKeyConfig, setMatchKeyConfig] = useState({ suanduckKey: 'asin', adProductKey: 'advertisedAsin', fbaKey: 'asin', shipmentKey: 'asin' });
  const [columnMapping, setColumnMapping] = useState({ suanduck: {}, fba: {}, restock: {}, ad: {}, ad30d: {}, shipment: {} });
  const [headerPreview, setHeaderPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [downloadLoading, setDownloadLoading] = useState(false);
  const [resultRowsLoading, setResultRowsLoading] = useState(false);
  const [loadedResultRows, setLoadedResultRows] = useState(0);
  const [resultRestored, setResultRestored] = useState(false);
  const [canonicalStatus, setCanonicalStatus] = useState(null);
  const [canonicalPending, setCanonicalPending] = useState(false);
  const [canonicalOverview, setCanonicalOverview] = useState(null);
  const [skipColMatch, setSkipColMatch] = useState(false);
  const [showMatchSettings, setShowMatchSettings] = useState(false);
  const [modelMappingInfo, setModelMappingInfo] = useState({ fileName: '', updatedAt: '', count: 0 });
  const [restockMemo, setRestockMemo] = useState([]);
  const [riskFilter, setRiskFilter] = useState('all');
  const [searchSku, setSearchSku] = useState('');
  const [activeResultTab, setActiveResultTab] = useState('alerts');
  const allRows = result?.rows || result?.previewRows || [];

  const loadAllResultRows = async (pagedResult) => {
    if (!pagedResult) return null;
    setResult(pagedResult);
    const pageInfo = pagedResult.rowPage;
    if (!pageInfo || pageInfo.totalPages <= 1 || (pagedResult.rows || []).length >= pageInfo.totalRows) {
      setResultRowsLoading(false);
      setLoadedResultRows((pagedResult.rows || []).length);
      return pagedResult;
    }

    const rows = [...(pagedResult.rows || [])];
    setResultRowsLoading(true);
    setLoadedResultRows(rows.length);
    try {
      for (let page = 1; page < pageInfo.totalPages; page += 1) {
        const response = await callTool('inventory_sales_get_result_page', { page }, { showBusy: false });
        if (!response || !Array.isArray(response.rows)) {
          setResult({ ...pagedResult, rows });
          return null;
        }
        rows.push(...response.rows);
        setLoadedResultRows(rows.length);
      }
      const completeResult = { ...pagedResult, rows };
      setResult(completeResult);
      return completeResult;
    } finally {
      setResultRowsLoading(false);
    }
  };

  useEffect(() => {
    if (!ready || resultRestored) return;
    setResultRestored(true);
    callTool('inventory_sales_get_result', {}).then((res) => {
      const sources = res?.sources || {};
      setSalesPath(sources.suanduck?.path || '');
      setFbaPath(sources.fba?.path || '');
      setRestockPath(sources.restock?.path || '');
      setAdYesterdayPath(sources.ad?.path || '');
      setAd30dPath(sources.ad30d?.path || '');
      setShipmentPath(sources.shipment?.path || '');
      setSourceNames(Object.fromEntries(Object.entries(sources).map(([source, preview]) => [source, preview.displayName || preview.fileName || '已上传'])));
      setSourcePreviews(sources);
      setColumnMapping(Object.fromEntries(['suanduck', 'fba', 'restock', 'ad', 'ad30d', 'shipment'].map((source) => [source, sources[source]?.autoMapping || {}])));
      if (res?.result) void loadAllResultRows(res.result);
    });
    callTool('inventory_sales_get_model_mapping', {}, { showBusy: false }).then((info) => {
      if (info && typeof info.count === 'number') setModelMappingInfo(info);
    });
  }, [ready, resultRestored]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    callTool('inventory_sales_canonical_status', {}, { showBusy: false }).then(async (status) => {
      if (cancelled || !status) return;
      setCanonicalStatus(status);
      setCanonicalPending(Boolean(status.running || status.pending?.length));
      if (!status.running && !status.pending?.length) {
        const overview = await callTool('inventory_sales_canonical_overview', {}, { showBusy: false });
        if (!cancelled && overview) setCanonicalOverview(overview);
      }
    });
    return () => { cancelled = true; };
  }, [ready, storeId]);

  useEffect(() => {
    if (!ready || !canonicalPending) return;
    const timer = window.setTimeout(async () => {
      const status = await callTool('inventory_sales_canonical_status', {}, { showBusy: false });
      if (status) {
        setCanonicalStatus(status);
        setCanonicalPending(Boolean(status.running || status.pending?.length));
        if (!status.running && !status.pending?.length) {
          const overview = await callTool('inventory_sales_canonical_overview', {}, { showBusy: false });
          if (overview) setCanonicalOverview(overview);
        }
      }
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [ready, canonicalPending, canonicalStatus]);

  const handleUploadSlot = (setter, source) => async (file) => {
    if (!file?.size) {
      message.error('所选文件为空');
      return false;
    }
    if (file.size > 40 * 1024 * 1024) {
      message.error('单个报告不能超过 40 MB');
      return false;
    }

    const uploadMessageKey = 'inventory-sales-file-upload';
    let uploadId = '';
    let res = null;
    try {
      const session = await callTool('inventory_sales_upload_begin', { fileName: file.name, fileSize: file.size, source }, { showBusy: false });
      if (!session?.uploadId) return false;
      uploadId = session.uploadId;
      const chunkBytes = Math.min(Number(session.chunkBytes) || 32 * 1024, 32 * 1024);
      const chunkCount = Math.ceil(file.size / chunkBytes);
      const progressInterval = Math.max(1, Math.floor(chunkCount / 20));
      message.loading({ key: uploadMessageKey, content: `正在上传 ${file.name}：0%`, duration: 0 });

      for (let index = 0; index < chunkCount; index += 1) {
        const start = index * chunkBytes;
        const end = Math.min(file.size, start + chunkBytes);
        const base64Chunk = await readFileChunkAsBase64(file, start, end);
        const progress = await callTool('inventory_sales_upload_chunk', { uploadId, index, base64Chunk }, { showBusy: false });
        if (!progress) throw new Error('文件分片上传失败');
        if ((index + 1) % progressInterval === 0 || index + 1 === chunkCount) {
          const percent = Math.round(progress.receivedBytes / file.size * 100);
          message.loading({ key: uploadMessageKey, content: `正在上传 ${file.name}：${percent}%`, duration: 0 });
        }
      }

      res = await callTool('inventory_sales_upload_finish', { uploadId }, { showBusy: false });
      if (!res?.path) throw new Error('服务端未返回已保存的文件');
      if (res.canonicalImport?.queued) setCanonicalPending(true);
      uploadId = '';
      message.success({ key: uploadMessageKey, content: `已上传 ${file.name}`, duration: 2 });
    } catch (cause) {
      if (uploadId) await callTool('inventory_sales_upload_abort', { uploadId }, { showBusy: false });
      const errorMessage = cause?.message || '文件上传失败';
      message.error({ key: uploadMessageKey, content: errorMessage, duration: 5 });
      return false;
    }

    if (res?.path) {
      const paths = {
        suanduck: salesPath,
        fba: fbaPath,
        restock: restockPath,
        ad: adYesterdayPath,
        ad30d: ad30dPath,
        shipment: shipmentPath,
        [source]: res.path,
      };
      setter(res.path);
      setSourceNames((current) => ({ ...current, [source]: file.name }));
      setSourcePreviews((current) => ({ ...current, [source]: res }));
      setColumnMapping((current) => ({ ...current, [source]: {} }));
      if (source === 'suanduck') setResult(null);
      const matchedCount = res.autoDetectedFields?.length || 0;
      const requiredMissing = res.requiredMissing || [];
      if (requiredMissing.length) {
        message.warning(`已上传 ${file.name}，自动识别到 ${matchedCount} 列，但关键表头未识别：${requiredMissing.join('、')}`);
        if (!skipColMatch) await openColumnMapping(source, res.path);
        return false;
      }
      message.success(`已上传 ${file.name}，自动识别到 ${matchedCount} 列（表头第 ${res.headerRowNumber || 1} 行）`);
      if (paths.suanduck) {
        await runAnalysis({
          paths,
          columnMappingOverride: { ...columnMapping, [source]: {} },
          exportExcel: false,
          targetTab: source === 'shipment' ? 'logistics' : 'alerts',
          successText: source === 'shipment' ? '物流明细已更新' : source === 'restock' ? '补货建议已按 SKU 匹配，库存预警已更新' : '库存预警页面已生成，可继续上传物流报告补充货件信息',
        });
      }
    }
    return false;
  };

  const openColumnMapping = async (source, filePath) => {
    const preview = await callTool('inventory_sales_preview_headers', { filePath, source });
    if (preview) {
      setSourcePreviews((current) => ({ ...current, [source]: preview }));
      setHeaderPreview({ ...preview, source });
    }
  };

  const rebuildCanonical = async () => {
    const filePaths = [salesPath, fbaPath, restockPath, adYesterdayPath, ad30dPath, shipmentPath].filter(Boolean);
    if (!filePaths.length) {
      message.info('请先上传或恢复已分析的报告');
      return;
    }
    const response = await callTool('inventory_sales_canonical_rebuild', { filePaths }, { showBusy: false });
    if (response?.queued) {
      setCanonicalPending(true);
      message.success(`已将 ${response.queued} 份报告排入后台分析库`);
    }
  };

  const runAnalysis = async ({ paths = {}, columnMappingOverride, exportExcel = false, targetTab = 'alerts', successText = '' } = {}) => {
    const currentPaths = {
      suanduck: salesPath,
      fba: fbaPath,
      restock: restockPath,
      ad: adYesterdayPath,
      ad30d: ad30dPath,
      shipment: shipmentPath,
      ...paths,
    };
    if (!currentPaths.suanduck) return null;
    const res = await callTool('inventory_sales_analyze', {
      filePath: currentPaths.suanduck,
      fbaFilePath: currentPaths.fba || undefined,
      restockFilePath: currentPaths.restock || undefined,
      adYesterdayFilePath: currentPaths.ad || undefined,
      ad30dFilePath: currentPaths.ad30d || undefined,
      shipmentFilePath: currentPaths.shipment || undefined,
      dataDays: Number(dataDays) || 22,
      matchKeyConfig,
      columnMapping: columnMappingOverride || columnMapping,
      exportExcel,
    });
    if (res) {
      await loadAllResultRows(res);
      setActiveResultTab(targetTab);
      if (successText) message.success(successText);
    }
    return res;
  };

  const handleRun = async () => runAnalysis({
    exportExcel: true,
    targetTab: shipmentPath ? 'logistics' : 'alerts',
    successText: '库存销售分析完成，已打开库存预警/物流明细',
  });

  const handleDownload = async () => {
    if (!result?.exportPath || downloadLoading) return;
    const messageKey = 'inventory-sales-export-download';
    setDownloadLoading(true);
    try {
      const info = await callTool('inventory_sales_download_export_info', { exportPath: result.exportPath }, { showBusy: false });
      if (!info?.fileSize || !info.chunkBytes) throw new Error('没有找到可下载的 Excel 文件');
      const chunks = [];
      const totalChunks = Math.ceil(info.fileSize / info.chunkBytes);
      const progressInterval = Math.max(1, Math.floor(totalChunks / 20));
      message.loading({ key: messageKey, content: `正在准备下载 ${info.fileName}：0%`, duration: 0 });

      for (let offset = 0, index = 0; offset < info.fileSize; offset += info.chunkBytes, index += 1) {
        const part = await callTool('inventory_sales_download_export_chunk', { exportPath: result.exportPath, offset }, { showBusy: false });
        if (!part?.base64Content) throw new Error('Excel 分块读取失败，请重试下载');
        const binary = atob(part.base64Content);
        chunks.push(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
        if ((index + 1) % progressInterval === 0 || offset + part.bytesRead >= info.fileSize) {
          const percent = Math.min(100, Math.round((offset + part.bytesRead) / info.fileSize * 100));
          message.loading({ key: messageKey, content: `正在准备下载 ${info.fileName}：${percent}%`, duration: 0 });
        }
      }

      const blob = new Blob(chunks, { type: info.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = info.fileName || '库存销售分析.xlsx';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      message.success({ key: messageKey, content: `Excel 已开始下载：${info.fileName}`, duration: 3 });
    } catch (cause) {
      message.error({ key: messageKey, content: cause?.message || 'Excel 下载失败', duration: 5 });
    } finally {
      setDownloadLoading(false);
    }
  };

  const handleClear = async () => {
    const response = await callTool('inventory_sales_clear_data', {});
    if (!response?.cleared) return;
    setResult(null);
    setSalesPath(''); setFbaPath(''); setRestockPath(''); setAdYesterdayPath(''); setAd30dPath(''); setShipmentPath('');
    setRestockMemo([]);
    setSourceNames({});
    message.success('已清除当前店铺保存的库存销售结果');
  };

  const filteredRows = useMemo(() => allRows.filter((row) => {
    if (riskFilter !== 'all' && row.alertLevel !== riskFilter) return false;
    if (searchSku && !`${row.asin} ${row.sku} ${row.msku} ${row.productName} ${row.campaignNames?.join(' ') || ''}`.toLowerCase().includes(searchSku.toLowerCase())) return false;
    return true;
  }), [allRows, riskFilter, searchSku]);
  const RISK_TAG = { danger: 'red', warning: 'orange', safe: 'green', noSales: 'default' };
  const RISK_LABEL = { danger: '断货高危', warning: '补货预警', safe: '安全', noSales: '无销量' };
  const SHIPPING_METHOD_LABEL = { usSea: '美国海运', usAir: '美国空运', usExpress: '美国快船', euTruck: '欧洲卡航', euAir: '欧洲空运' };
  const shippingMethodLabel = (value) => SHIPPING_METHOD_LABEL[value] || (value && value !== '未存在发货计划' ? value : '未匹配货件');
  const valueColumn = (title, dataIndex, width = 95) => ({ title, dataIndex, width, sorter: (a, b) => Number(a[dataIndex] || 0) - Number(b[dataIndex] || 0) });
  const inventoryValueColumn = (title, dataIndex, width = 95) => ({ title, dataIndex, width, sorter: (a, b) => Number(a[dataIndex] || 0) - Number(b[dataIndex] || 0), render: (value) => Number(value) < 0 ? '—' : Number(value || 0).toLocaleString() });
  const detailColumns = [
    { title: 'ASIN', dataIndex: 'asin', width: 110, fixed: 'left' },
    { title: 'MSKU', dataIndex: 'msku', width: 145, fixed: 'left', ellipsis: true },
    { title: 'SKU', dataIndex: 'sku', width: 130, ellipsis: true },
    { title: '品名', dataIndex: 'productName', width: 180, ellipsis: true },
    { title: '广告活动', dataIndex: 'campaignNames', width: 180, render: (v) => (v || []).join(' / ') || '—', ellipsis: true },
    valueColumn('FBA可售', 'fbaAvailable', 85), valueColumn('FBA总库存', 'fbaTotal', 90),
    valueColumn('在途', 'fbaInTransit', 75), valueColumn('采购在途', 'procurementInTransit', 90),
    valueColumn('日均销量', 'avgDailySales', 90), valueColumn('昨日销量', 'yesterdaySales', 85),
    valueColumn('3天销量', 'sales3d', 85), valueColumn('7天销量', 'sales7d', 85),
    valueColumn('14天销量', 'sales14d', 90), valueColumn('30天销量', 'sales30d', 90),
    valueColumn('60天销量', 'sales60d', 90), valueColumn('90天销量', 'sales90d', 90),
    valueColumn('总销量', 'totalSales', 80), valueColumn('广告销量', 'adSales', 85), valueColumn('自然销量', 'naturalSales', 85),
    { title: '总销售额', dataIndex: 'totalRevenue', width: 100, render: (v) => Number(v || 0).toFixed(2) },
    { title: '广告花费', dataIndex: 'adSpend', width: 90, render: (v) => Number(v || 0).toFixed(2) },
    { title: 'ACOS', dataIndex: 'adACOS', width: 75, render: (v) => `${(Number(v || 0) * 100).toFixed(1)}%` },
    { title: 'ROAS', dataIndex: 'adROAS', width: 75, render: (v) => Number(v || 0).toFixed(2) },
    valueColumn('可售天数', 'fbaDays', 90),
    { title: 'FBA核对', dataIndex: 'fbaVerified', width: 90, render: (_, row) => row.fbaActualTotal < 0 ? '—' : <Tag color={row.fbaVerified ? 'green' : 'red'}>{row.fbaVerified ? '一致' : `差 ${row.fbaDiscrepancy}`}</Tag> },
    { title: '货件/预计到货', dataIndex: 'shipmentId', width: 170, render: (_, row) => row.shipmentId ? `${row.shipmentId} · ${row.estimatedArrivalDate || '日期未识别'}` : '—' },
    { title: 'ABC', dataIndex: 'abc', width: 65, render: (v) => <Tag color={v === 'A' ? 'blue' : v === 'B' ? 'cyan' : 'default'}>{v || 'C'}</Tag> },
    { title: '风险', dataIndex: 'alertLevel', width: 90, fixed: 'right', render: (v) => <Tag color={RISK_TAG[v]}>{RISK_LABEL[v] || v}</Tag> },
  ];
  const alertRows = allRows;
  const alertColumns = [
    { title: '广告活动', dataIndex: 'campaignName', width: 180, ellipsis: true },
    { title: '广告组', dataIndex: 'adGroupName', width: 145, ellipsis: true },
    detailColumns[1], detailColumns[0], detailColumns[2],
    inventoryValueColumn('仓库数量', 'fbaWarehouse', 85),
    inventoryValueColumn('可售(验证)', 'fbaActualAvailable', 95),
    valueColumn('不可售', 'fbaUnsellable', 80),
    inventoryValueColumn('不可售(CSV)', 'fbaCsvUnsellable', 100),
    valueColumn('预留', 'fbaReserved', 75),
    inventoryValueColumn('预留(CSV)', 'fbaCsvReserved', 95),
    inventoryValueColumn('总库存(验证)', 'fbaActualTotal', 105),
    inventoryValueColumn('本地可售', 'fbaFulfillableLocal', 90),
    inventoryValueColumn('远程可售', 'fbaFulfillableRemote', 90),
    valueColumn('FBA可售', 'fbaAvailable', 85),
    valueColumn('FBA在途', 'fbaInTransit', 80),
    valueColumn('采购在途', 'procurementInTransit', 90),
    valueColumn('日均销量', 'avgDailySales', 85),
    valueColumn('昨日销量', 'yesterdaySales', 85), valueColumn('3天销量', 'sales3d', 85),
    valueColumn('7天销量', 'sales7d', 85), valueColumn('14天销量', 'sales14d', 90),
    valueColumn('30天销量', 'sales30d', 90), valueColumn('60天销量', 'sales60d', 90),
    valueColumn('90天销量', 'sales90d', 90),
    valueColumn('总销量', 'totalSales', 75),
    { title: '总销售额', dataIndex: 'totalRevenue', width: 95, render: (v) => Number(v || 0).toFixed(2) },
    valueColumn('广告销量', 'adSales', 80),
    { title: '广告花费', dataIndex: 'adSpend', width: 85, render: (v) => Number(v || 0).toFixed(2) },
    { title: '广告销售额', dataIndex: 'adRevenue', width: 100, render: (v) => Number(v || 0).toFixed(2) },
    { title: 'CTR', dataIndex: 'adCTR', width: 70, render: (v) => `${(Number(v || 0) * 100).toFixed(2)}%` },
    { title: 'CPC', dataIndex: 'adCPC', width: 70, render: (v) => Number(v || 0).toFixed(2) },
    { title: 'CVR', dataIndex: 'adCVR', width: 70, render: (v) => `${(Number(v || 0) * 100).toFixed(1)}%` },
    { title: 'ACOS', dataIndex: 'adACOS', width: 70, render: (v) => `${(Number(v || 0) * 100).toFixed(1)}%` },
    { title: 'ROAS', dataIndex: 'adROAS', width: 70, render: (v) => Number(v || 0).toFixed(2) },
    valueColumn('可售天数', 'fbaDays', 80),
    { title: '货运方式', dataIndex: 'shippingMethod', width: 105, render: shippingMethodLabel },
    valueColumn('在途天数', 'transitDays', 80),
    { title: '预计到货', dataIndex: 'estimatedArrivalDate', width: 105, render: (v) => v || '未匹配货件' },
    { title: '到货前断货天数', dataIndex: 'stockoutBeforeArrivalDays', width: 115, render: (v, row) => row.shipmentId ? v : `预计 ${row.fbaDays} 天后断货` },
    { title: '货件状态', dataIndex: 'shipmentStatus', width: 100, render: (v) => v || '未匹配货件' },
    { title: '货件编号', dataIndex: 'shipmentId', width: 130, render: (v) => v || '—' },
    { title: 'FBA核验', dataIndex: 'fbaVerified', width: 90, render: (_, row) => row.fbaActualTotal < 0 ? <Tag>未验证</Tag> : <Tag color={row.fbaVerified ? 'green' : 'red'}>{row.fbaVerified ? '一致' : `差 ${row.fbaDiscrepancy}`}</Tag> },
    { title: '风险', dataIndex: 'alertLevel', width: 90, fixed: 'right', render: (v) => <Tag color={RISK_TAG[v]}>{RISK_LABEL[v] || v}</Tag> },
  ];
  const logisticsRows = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return allRows.flatMap((row, rowIndex) => {
      const shipments = Array.isArray(row.shipments) && row.shipments.length ? row.shipments : [{
        shipmentId: row.shipmentId, shipmentName: row.shipmentName, status: row.shipmentStatus,
        method: row.shippingMethod, shipCount: row.fbaInTransit, shipDate: row.shipDate,
        transitDays: row.transitDays, eta: row.estimatedArrivalDate,
      }];
      return shipments.map((shipment, shipmentIndex) => {
        const eta = shipment.eta || row.estimatedArrivalDate || '';
        const arrival = eta ? new Date(`${eta}T00:00:00`) : null;
        const daysUntilArrival = arrival && !Number.isNaN(arrival.getTime()) ? Math.ceil((arrival.getTime() - today.getTime()) / 86400000) : null;
        const hasShipment = Boolean(shipment.shipmentId || shipment.shipmentName || shipment.status || Number(shipment.shipCount) > 0 || eta);
        const stockoutBeforeArrivalDays = daysUntilArrival == null ? null : daysUntilArrival - Number(row.fbaDays || 0);
        let logisticsRisk = '正常';
        if (!hasShipment) logisticsRisk = '缺少 FBA 货件报告';
        else if (!eta) logisticsRisk = '待确认预计到货日期';
        else if (daysUntilArrival < 0) logisticsRisk = '预计到货日期已过';
        else if (stockoutBeforeArrivalDays > 0) logisticsRisk = `预计到货前断货 ${stockoutBeforeArrivalDays} 天`;
        return {
          ...row,
          ...shipment,
          key: `${row.key || row.asin || rowIndex}-shipment-${shipmentIndex}`,
          asin: shipment.asin || row.asin,
          msku: shipment.msku || row.msku,
          sku: shipment.sku || row.sku,
          productName: row.productName,
          shipmentId: shipment.shipmentId || row.shipmentId,
          shipmentName: shipment.shipmentName || row.shipmentName,
          shipmentStatus: shipment.status || row.shipmentStatus,
          shippingMethod: shipment.method || row.shippingMethod,
          shipCount: Number(shipment.shipCount) || 0,
          shipDate: shipment.shipDate || row.shipDate,
          transitDays: Number(shipment.transitDays) || Number(row.transitDays) || 0,
          estimatedArrivalDate: eta,
          daysUntilArrival,
          stockoutBeforeArrivalDays,
          hasShipment,
          logisticsRisk,
        };
      });
    });
  }, [allRows]);
  const logisticsColumns = [
    detailColumns[1], detailColumns[0], detailColumns[2],
    { title: '品名', dataIndex: 'productName', width: 180, ellipsis: true },
    { title: '货件编号', dataIndex: 'shipmentId', width: 145, render: (v) => v || '—' },
    { title: '货件名称', dataIndex: 'shipmentName', width: 180, ellipsis: true, render: (v) => v || '—' },
    { title: '货件状态', dataIndex: 'shipmentStatus', width: 125, render: (v, row) => v || (!row.hasShipment ? '未上传货件报告' : '待确认') },
    { title: '货运方式', dataIndex: 'shippingMethod', width: 110, render: shippingMethodLabel },
    valueColumn('货件数量', 'shipCount', 85),
    { title: '发货/创建日期', dataIndex: 'shipDate', width: 120, render: (v) => v || '—' },
    valueColumn('运输天数', 'transitDays', 85),
    { title: '预计到货日期', dataIndex: 'estimatedArrivalDate', width: 120, render: (v) => v || '待确认' },
    { title: '距预计到货', dataIndex: 'daysUntilArrival', width: 100, render: (v) => v == null ? '—' : v < 0 ? `逾期 ${Math.abs(v)} 天` : `${v} 天` },
    valueColumn('FBA可售', 'fbaAvailable', 85), valueColumn('预计可售天数', 'fbaDays', 105),
    { title: '到货前断货天数', dataIndex: 'stockoutBeforeArrivalDays', width: 115, render: (v) => v == null ? '—' : v > 0 ? v : 0 },
    { title: '物流风险', dataIndex: 'logisticsRisk', width: 180, render: (v) => <Tag color={String(v).includes('断货') || String(v).includes('逾期') ? 'red' : String(v).includes('缺少') || String(v).includes('待') ? 'orange' : 'green'}>{v}</Tag> },
  ];
  const turnoverColumns = [detailColumns[0], detailColumns[1], detailColumns[2], valueColumn('FBA总库存', 'fbaTotal'), valueColumn('日均销量', 'avgDailySales'), valueColumn('可售天数', 'fbaDays'), valueColumn('半年周转率', 'inventoryTurnoverRate'), detailColumns[detailColumns.length - 1]];
  const adDetails = allRows.flatMap((row, rowIdx) => (row.portfolioDetails || []).map((ad, idx) => ({ ...ad, key: `${row.key}-${rowIdx}-${idx}`, asin: row.asin, msku: row.msku })));
  const getModel = (row) => {
    const msku = String(row.msku || '');
    if (msku.includes('-')) return msku.split('-')[0].trim() || msku;
    const campaign = (row.campaignNames || []).find(Boolean);
    return campaign ? String(campaign).split(/[_\s-]/)[0] : (msku || row.sku || '未知');
  };
  const modelOverviewRows = useMemo(() => {
    const groups = new Map();
    for (const row of allRows) {
      const model = getModel(row);
      const group = groups.get(model) || { key: model, model, skuCount: 0, totalSales: 0, totalRevenue: 0, adRevenue: 0, adSpend: 0, adSales: 0, fbaAvailable: 0, fbaTotal: 0, identities: new Set() };
      const identity = row.asin || row.msku || row.sku || row.key;
      group.adRevenue += Number(row.adRevenue || 0);
      group.adSpend += Number(row.adSpend || 0);
      group.adSales += Number(row.adSales || 0);
      if (!group.identities.has(identity)) {
        group.identities.add(identity);
        group.skuCount += 1;
        group.totalSales += Number(row.totalSales || 0);
        group.totalRevenue += Number(row.totalRevenue || 0);
        group.fbaAvailable += Number(row.fbaAvailable || 0);
        group.fbaTotal += Number(row.fbaTotal || 0);
      }
      groups.set(model, group);
    }
    return [...groups.values()].map((group) => ({
      ...group,
      acos: group.adRevenue > 0 ? group.adSpend / group.adRevenue : 0,
      roas: group.adSpend > 0 ? group.adRevenue / group.adSpend : 0,
    })).sort((a, b) => b.totalSales - a.totalSales);
  }, [allRows]);
  const restockRows = useMemo(() => allRows.map((row) => {
    const avg = Number(row.avgDailySales || 0);
    const transitDays = Number(row.transitDays || 7);
    const days = Number(row.fbaDays || 0);
    const safetyStock = Math.ceil(avg * transitDays * 1.5);
    let action = '无需补货'; let suggestQty = 0;
    if (days <= 15 && avg > 0) { action = '紧急补货'; suggestQty = Math.ceil(avg * 30 - Number(row.fbaInTransit || 0)); }
    else if (days <= 30 && avg > 0) { action = '建议补货'; suggestQty = Math.ceil(avg * transitDays * 1.5 - Number(row.fbaInTransit || 0)); }
    else if (days <= 60 && avg > 0) { action = '可补货'; suggestQty = Math.ceil(avg * transitDays - Number(row.fbaInTransit || 0)); }
    return { ...row, safetyStock, suggestQty: Math.max(0, suggestQty), action };
  }).filter((row) => row.suggestQty > 0 || row.action !== '无需补货'), [allRows]);
  const matrixRows = useMemo(() => allRows.map((row) => {
    const profit = Number(row.totalRevenue || 0) - Number(row.adSpend || 0) - Number(row.adSales || 0) * 5;
    const turnover = Number(row.fbaDays || 0) > 0 ? 365 / Number(row.fbaDays) : 0;
    const score = (Number(row.totalSales || 0) * 0.3 + Math.max(0, profit) * 0.5 + Math.min(turnover, 10) * 0.2) / 100;
    return { ...row, estimatedProfit: Number(profit.toFixed(2)), efficiencyScore: Number(score.toFixed(2)), efficiencyLevel: score >= 8 ? 'S' : score >= 5 ? 'A' : score >= 3 ? 'B' : 'C' };
  }).sort((a, b) => b.efficiencyScore - a.efficiencyScore), [allRows]);
  const adEfficiencyRows = useMemo(() => allRows.filter((row) => Number(row.adSpend || 0) > 0).map((row) => {
    const acos = Number(row.adRevenue || 0) > 0 ? Number(row.adSpend || 0) / Number(row.adRevenue) : 0;
    const roas = Number(row.adSpend || 0) > 0 ? Number(row.adRevenue || 0) / Number(row.adSpend) : 0;
    const score = acos > 0 ? 50 / acos * 0.4 + Number(row.adCTR || 0) * 100 * 0.003 + Math.min(roas, 10) * 0.6 : 0;
    return { ...row, acos, roas, adScore: Number(score.toFixed(2)), efficiency: score >= 8 ? '优秀' : score >= 5 ? '良好' : score >= 3 ? '一般' : '差' };
  }).sort((a, b) => b.adScore - a.adScore), [allRows]);
  const addRestockMemo = (row) => {
    const key = row.key || row.asin || row.msku || row.sku;
    setRestockMemo((current) => current.some((item) => item.key === key) ? current : [...current, { ...row, key, memoNote: '', memoAddedAt: new Date().toISOString() }]);
    message.success('已加入补货备忘录');
  };
  const removeRestockMemo = (key) => setRestockMemo((current) => current.filter((row) => row.key !== key));
  const adColumns = [detailColumns[0], detailColumns[1], { title: '广告组合', dataIndex: 'portfolioName', width: 150 }, { title: '广告活动', dataIndex: 'campaignName', width: 200 }, { title: '广告组', dataIndex: 'adGroupName', width: 150 }, { title: '花费', dataIndex: 'spend', width: 90, render: (v) => Number(v || 0).toFixed(2) }, { title: '广告销售额', dataIndex: 'sales7d', width: 105, render: (v) => Number(v || 0).toFixed(2) }, valueColumn('订单', 'orders7d', 75), valueColumn('销量', 'units7d', 75), valueColumn('展示量', 'impressions', 90), valueColumn('点击量', 'clicks', 80), { title: 'ACOS', dataIndex: 'acos', width: 75, render: (v) => `${(Number(v || 0) * 100).toFixed(1)}%` }, { title: 'ROAS', dataIndex: 'roas', width: 75, render: (v) => Number(v || 0).toFixed(2) }];  const renderSource = (source, title, value, setter, accept, hint, required = false) => (
    <Col xs={24} md={12} xl={6}>
      <Card size="small" title={<Space size={5}><span>{title}</span>{required ? <Tag color="red">必需</Tag> : <Tag color="blue">可选</Tag>}</Space>} bordered style={{ height: '100%' }}>
        <Dragger showUploadList={false} beforeUpload={handleUploadSlot(setter, source)} accept={accept} style={{ padding: '8px 0' }}>
          <p className="ant-upload-drag-icon" style={{ marginBottom: 4 }}><InboxOutlined /></p>
          <p className="ant-upload-text" style={{ marginBottom: 2 }}>点击或拖拽上传</p>
          <p className="ant-upload-hint" style={{ marginBottom: 0 }}>{hint}</p>
        </Dragger>
        {value && <Space size={4} style={{ marginTop: 6 }}><Tag color="green">{sourceNames[source] || '已上传'}</Tag>{sourcePreviews[source] && <Tag color={sourcePreviews[source].requiredMissing?.length ? 'orange' : 'blue'}>{sourcePreviews[source].requiredMissing?.length ? `待确认 ${sourcePreviews[source].requiredMissing.join('/')}` : `自动识别 ${sourcePreviews[source].autoDetectedFields?.length || 0} 列 · 表头第 ${sourcePreviews[source].headerRowNumber || 1} 行`}</Tag>}<Button size="small" type="link" style={{ padding: 0 }} onClick={() => openColumnMapping(source, value)}>查看映射</Button></Space>}
      </Card>
    </Col>
  );

  const mappingFields = {
    suanduck: [['asin', 'ASIN'], ['parentAsin', '父 ASIN'], ['msku', 'MSKU'], ['sku', 'SKU'], ['productName', '品名'], ['fbaAvailable', 'FBA 可售'], ['fbaUnsellable', '不可售'], ['fbaReserved', 'FBA 预留'], ['reservedTransit', '预留转运'], ['fbaInTransit', 'FBA 在途'], ['fbaTotal', 'FBA 总库存'], ['avgDailySales', '日均销量'], ['subtotal', '周期小计'], ['monthSales', '月份销量']],
    fba: [['sku', 'SKU'], ['asin', 'ASIN'], ['afnWarehouse', 'FBA 仓库数量'], ['afnFulfillable', 'FBA 可售'], ['afnUnsellable', '不可售'], ['afnReserved', '预留'], ['afnTotal', 'FBA 总库存'], ['afnInboundShipped', '已发货在途'], ['afnInboundReceiving', '正在接收']],
    restock: [['sku', 'SKU'], ['asin', 'ASIN（重复 SKU 时辅助区分）'], ['dynamicDailySales', '日均销量（动态）'], ['procurementInTransit', '采购在途'], ['yesterdaySales', '昨日销量'], ['sales3d', '3天销量'], ['sales7d', '7天销量'], ['sales14d', '14天销量'], ['sales30d', '30天销量'], ['sales60d', '60天销量'], ['sales90d', '90天销量']],
    ad: [['portfolioName', '广告组合'], ['currency', '货币'], ['campaignName', '广告活动'], ['adGroupName', '广告组'], ['retailer', '零售商'], ['country', '国家/地区'], ['advertisedSku', '广告 SKU'], ['advertisedAsin', '广告 ASIN'], ['impressions', '展示量'], ['clicks', '点击量'], ['ctr', 'CTR'], ['cpc', 'CPC'], ['spend', '花费'], ['sales7d', '广告销售额'], ['acos', 'ACOS'], ['roas', 'ROAS'], ['orders7d', '订单'], ['units7d', '销量'], ['conversionRate', '转化率']],
    ad30d: [['portfolioName', '广告组合'], ['currency', '货币'], ['campaignName', '广告活动'], ['adGroupName', '广告组'], ['retailer', '零售商'], ['country', '国家/地区'], ['advertisedSku', '广告 SKU'], ['advertisedAsin', '广告 ASIN'], ['impressions', '展示量'], ['clicks', '点击量'], ['ctr', 'CTR'], ['cpc', 'CPC'], ['spend', '花费'], ['sales7d', '广告销售额'], ['acos', 'ACOS'], ['roas', 'ROAS'], ['orders7d', '订单'], ['units7d', '销量'], ['conversionRate', '转化率']],
    shipment: [['asin', 'ASIN'], ['msku', 'MSKU'], ['sku', 'SKU'], ['name', '货件名称'], ['id', '货件编号'], ['status', '货件状态'], ['create', '发货/创建日期'], ['eta', '预计到货日期'], ['method', '货运方式'], ['transitDays', '运输天数'], ['country', '国家'], ['shipCount', '发货量']],
  };
  const currentMappingFields = mappingFields[headerPreview?.source] || [];
  const mappingSource = headerPreview?.source === 'ad30d' ? 'ad30d' : headerPreview?.source;
  const modelColumns = [
    { title: '机型', dataIndex: 'model', fixed: 'left', width: 130, sorter: (a, b) => String(a.model).localeCompare(String(b.model)) },
    valueColumn('SKU数', 'skuCount', 75), valueColumn('总销量', 'totalSales', 85),
    { title: '总销售额', dataIndex: 'totalRevenue', width: 105, render: (v) => Number(v || 0).toFixed(2) },
    valueColumn('广告销量', 'adSales', 85), { title: '广告销售额', dataIndex: 'adRevenue', width: 105, render: (v) => Number(v || 0).toFixed(2) },
    { title: '广告花费', dataIndex: 'adSpend', width: 95, render: (v) => Number(v || 0).toFixed(2) },
    { title: 'ACOS', dataIndex: 'acos', width: 80, render: (v) => `${(Number(v || 0) * 100).toFixed(1)}%` },
    { title: 'ROAS', dataIndex: 'roas', width: 80, render: (v) => Number(v || 0).toFixed(2) },
    valueColumn('FBA可售', 'fbaAvailable', 85), valueColumn('FBA总库存', 'fbaTotal', 90),
  ];
  const alertResultColumns = [...alertColumns, { title: '补货备忘', key: 'memo', width: 100, fixed: 'right', render: (_, row) => <Button size="small" icon={<PlusOutlined />} onClick={() => addRestockMemo(row)}>加入备忘</Button> }];
  const restockColumns = [detailColumns[0], detailColumns[1], valueColumn('可售天数', 'fbaDays', 90), valueColumn('日均销量', 'avgDailySales', 90), valueColumn('采购在途', 'procurementInTransit', 90), valueColumn('FBA在途', 'fbaInTransit', 90), valueColumn('昨日销量', 'yesterdaySales', 85), valueColumn('3天销量', 'sales3d', 85), valueColumn('7天销量', 'sales7d', 85), valueColumn('14天销量', 'sales14d', 90), valueColumn('30天销量', 'sales30d', 90), valueColumn('60天销量', 'sales60d', 90), valueColumn('90天销量', 'sales90d', 90), valueColumn('在途天数', 'transitDays', 90), valueColumn('安全库存', 'safetyStock', 90), valueColumn('建议补货量', 'suggestQty', 105), { title: '补货建议', dataIndex: 'action', width: 105, render: (v) => <Tag color={String(v).includes('紧急') ? 'red' : String(v).includes('建议') ? 'orange' : 'green'}>{v}</Tag> }, { title: '货运方式', dataIndex: 'shippingMethod', width: 120 }, { title: '预计到货', dataIndex: 'estimatedArrivalDate', width: 110, render: (v) => v || '—' }];
  const matrixColumns = [detailColumns[0], detailColumns[1], { title: '效率评分', dataIndex: 'efficiencyScore', width: 95, sorter: (a, b) => a.efficiencyScore - b.efficiencyScore }, { title: '等级', dataIndex: 'efficiencyLevel', width: 70, render: (v) => <Tag color={v === 'S' ? 'red' : v === 'A' ? 'orange' : v === 'B' ? 'blue' : 'default'}>{v}</Tag> }, valueColumn('总销量', 'totalSales'), { title: '估算利润', dataIndex: 'estimatedProfit', width: 95, render: (v) => Number(v || 0).toFixed(2) }, valueColumn('广告花费', 'adSpend'), valueColumn('可售天数', 'fbaDays'), { title: '预警', dataIndex: 'alertLevel', width: 90, render: (v) => <Tag color={RISK_TAG[v]}>{RISK_LABEL[v] || v}</Tag> }];
  const adEfficiencyColumns = [detailColumns[0], detailColumns[1], { title: '广告评分', dataIndex: 'adScore', width: 90, sorter: (a, b) => a.adScore - b.adScore }, { title: '评级', dataIndex: 'efficiency', width: 80, render: (v) => <Tag color={v === '优秀' ? 'green' : v === '良好' ? 'blue' : v === '一般' ? 'orange' : 'red'}>{v}</Tag> }, valueColumn('广告花费', 'adSpend'), { title: '广告销售额', dataIndex: 'adRevenue', width: 105, render: (v) => Number(v || 0).toFixed(2) }, { title: 'ACOS', dataIndex: 'acos', width: 80, render: (v) => `${(Number(v || 0) * 100).toFixed(1)}%` }, { title: 'ROAS', dataIndex: 'roas', width: 80, render: (v) => Number(v || 0).toFixed(2) }, { title: 'CTR', dataIndex: 'adCTR', width: 80, render: (v) => `${(Number(v || 0) * 100).toFixed(2)}%` }, { title: 'CPC', dataIndex: 'adCPC', width: 80, render: (v) => Number(v || 0).toFixed(2) }];
  const memoColumns = [detailColumns[0], detailColumns[1], valueColumn('FBA可售', 'fbaAvailable'), valueColumn('日均销量', 'avgDailySales'), valueColumn('可售天数', 'fbaDays'), { title: '货件/预计到货', dataIndex: 'shipmentId', width: 170, render: (_, row) => row.shipmentId ? `${row.shipmentId} · ${row.estimatedArrivalDate || '日期未识别'}` : '未匹配货件' }, { title: '备忘', dataIndex: 'memoNote', width: 220, render: (value, row) => <Input size="small" value={value || ''} placeholder="补货备注" onChange={(event) => setRestockMemo((items) => items.map((item) => item.key === row.key ? { ...item, memoNote: event.target.value } : item))} /> }, { title: '操作', key: 'remove', width: 80, fixed: 'right', render: (_, row) => <Button size="small" danger icon={<DeleteOutlined />} onClick={() => removeRestockMemo(row.key)}>移除</Button> }];
  const summary = result?.summary || {};
  const dailySalesBasis = result?.summary?.restockMatch
    ? '已匹配 SKU 使用补货建议动态日均销量；未匹配 SKU 按 ERP 周期销量估算'
    : `日均销量 = 订单量小计 ÷ ${dataDays} 天`;
  const pct = (part, total) => total > 0 ? `${(part / total * 100).toFixed(1)}%` : '0%';
  const inventoryStatusEntries = [
    { label: '断货风险', value: allRows.filter((row) => row.alertLevel === 'danger').length, color: '#3478f6' },
    { label: '库存预警', value: allRows.filter((row) => row.alertLevel === 'warning').length, color: '#13c2c2' },
    { label: '库存安全', value: allRows.filter((row) => row.alertLevel === 'safe').length, color: '#fa8c45' },
    { label: '无销量数据', value: allRows.filter((row) => row.alertLevel === 'noSales').length, color: '#b37feb' },
  ];
  const verificationEntries = [
    { label: '一致', value: allRows.filter((row) => row.fbaActualTotal >= 0 && row.fbaVerified).length, color: '#3478f6' },
    { label: '不一致', value: allRows.filter((row) => row.fbaActualTotal >= 0 && !row.fbaVerified).length, color: '#13c2c2' },
    { label: '未验证', value: allRows.filter((row) => row.fbaActualTotal < 0).length, color: '#fa8c45' },
  ];
  const inventoryWarningContent = <Space direction="vertical" style={{ width: '100%' }} size={12}>
    <Row gutter={[10, 10]}>
      <Col xs={24} xl={12}><DonutCard title="库存状态分布" entries={inventoryStatusEntries} total={allRows.length} /></Col>
      <Col xs={24} xl={12}><DonutCard title="FBA库存验证" entries={verificationEntries} total={allRows.length} /></Col>
    </Row>
    <Card size="small" title="库存预警明细（全部商品）" extra={<Space wrap size={6}><Tag color="red">断货 {inventoryStatusEntries[0].value}</Tag><Tag color="orange">预警 {inventoryStatusEntries[1].value}</Tag><Tag color="green">安全 {inventoryStatusEntries[2].value}</Tag><Tag color="blue">共 {result?.rowPage?.totalRows || result?.totalSkus || allRows.length} 条</Tag><Button size="small" icon={<DownloadOutlined />} loading={busy || downloadLoading} disabled={!result?.exportPath} onClick={handleDownload}>导出Excel</Button></Space>}>
      <Table size="small" bordered rowKey={(row, idx) => `${row.key || row.asin || 'row'}-${idx}`} columns={alertResultColumns} dataSource={alertRows} scroll={{ x: 4300, y: 560 }} pagination={{ pageSize: 30, showSizeChanger: true, showTotal: (n) => `共 ${n} 条` }} rowClassName={(row) => row.alertLevel === 'danger' ? 'row-danger' : row.alertLevel === 'warning' ? 'row-warning' : ''} />
    </Card>
  </Space>;
  const logisticsContent = <Space direction="vertical" style={{ width: '100%' }} size={12}>
    <Alert type={shipmentPath ? 'info' : 'warning'} showIcon message={shipmentPath ? '已关联 FBA 货件报告；货件号、状态、运输方式、发货日期和预计到货将按报告显示。' : '当前只有库存销售数据。请上传「FBA货件数据」报告，才能查看真实货件编号、物流状态、运输方式和预计到货日期。'} />
    <Row gutter={[8, 8]}>
      {[["商品/货件行", logisticsRows.length], ["已识别货件", logisticsRows.filter((row) => row.hasShipment).length], ["物流风险", logisticsRows.filter((row) => String(row.logisticsRisk).includes('断货') || String(row.logisticsRisk).includes('逾期')).length], ["待补货件数据", logisticsRows.filter((row) => !row.hasShipment).length]].map(([label, value]) => <Col xs={12} md={6} key={label}><Card size="small"><Statistic title={label} value={value} /></Card></Col>)}
    </Row>
    <Card size="small" title="物流跟踪明细（按货件 / 商品）">
      <Table size="small" bordered rowKey={(row) => row.key} columns={logisticsColumns} dataSource={logisticsRows} scroll={{ x: 1900 }} pagination={{ pageSize: 30, showSizeChanger: true, showTotal: (n) => `共 ${n} 条` }} rowClassName={(row) => String(row.logisticsRisk).includes('断货') || String(row.logisticsRisk).includes('逾期') ? 'row-danger' : ''} />
    </Card>
  </Space>;
  const resultTabItems = [
    { key: 'modelOverview', label: '📊 机型总览', children: <Space direction="vertical" style={{ width: '100%' }} size={12}><Row gutter={[8, 8]}>{[["机型数", modelOverviewRows.length], ["总销量", summary.totalSales || 0], ["总销售额", Number(summary.totalRevenue || 0).toFixed(2)], ["广告花费", Number(summary.totalAdSpend || 0).toFixed(2)], ["综合ACOS", pct(summary.totalAdSpend || 0, summary.totalAdRevenue || 0)], ["综合ROAS", Number(summary.adRoas || 0).toFixed(2)]].map(([label, value]) => <Col xs={12} md={8} xl={4} key={label}><Card size="small"><Statistic title={label} value={value} /></Card></Col>)}</Row><Card size="small" title="机型销售与库存汇总"><Table size="small" bordered rowKey="key" columns={modelColumns} dataSource={modelOverviewRows} scroll={{ x: 1250 }} pagination={{ pageSize: 30, showTotal: (n) => `共 ${n} 个机型` }} /></Card></Space> },
    { key: 'detail', label: '数据明细', children: <Space direction="vertical" style={{ width: '100%' }} size={12}><Card size="small" title="📊 销售与广告分析"><Row gutter={[12, 12]}><Col xs={24} md={12}><Card size="small" type="inner" title="💰 自然 vs 广告销售额"><Text type="secondary">广告销售额 {Number(summary.totalAdRevenue || 0).toFixed(2)} ({pct(summary.totalAdRevenue || 0, summary.totalRevenue || 0)})</Text><div style={{ height: 14, display: 'flex', borderRadius: 8, overflow: 'hidden', margin: '10px 0' }}><div style={{ width: pct(summary.totalAdRevenue || 0, summary.totalRevenue || 0), background: '#1677ff' }} /><div style={{ flex: 1, background: '#52c41a' }} /></div><Text type="secondary">自然销售额 {Number(Math.max(0, (summary.totalRevenue || 0) - (summary.totalAdRevenue || 0))).toFixed(2)} ({pct(Math.max(0, (summary.totalRevenue || 0) - (summary.totalAdRevenue || 0)), summary.totalRevenue || 0)})</Text></Card></Col><Col xs={24} md={12}><Card size="small" type="inner" title="📦 FBA库存风险分布"><Space wrap><Tag color="red">断货高危 {summary.dangerCount || 0}</Tag><Tag color="orange">库存预警 {summary.warningCount || 0}</Tag><Tag color="green">安全 {allRows.filter((row) => row.alertLevel === 'safe').length}</Tag><Tag>无销量 {summary.noSalesCount || 0}</Tag></Space><div style={{ marginTop: 12, color: '#64748b' }}>库存可售总量 {Number(summary.totalFbaAvailable || 0).toLocaleString()} · 在途 {Number(summary.totalFbaInTransit || 0).toLocaleString()}</div></Card></Col></Row></Card><Card size="small" title="库存销售明细" extra={<Space size={6}><Select size="small" style={{ width: 130 }} value={riskFilter} onChange={setRiskFilter} options={[{ value: 'all', label: '全部预警状态' }, { value: 'danger', label: '断货高危' }, { value: 'warning', label: '补货预警' }, { value: 'safe', label: '安全' }, { value: 'noSales', label: '无销量' }]} /><Input.Search size="small" style={{ width: 180 }} placeholder="搜索 ASIN/MSKU/SKU..." value={searchSku} onChange={(e) => setSearchSku(e.target.value)} /></Space>}><Table size="small" bordered rowKey={(row, idx) => `${row.key || row.asin || 'row'}-${idx}`} columns={detailColumns} dataSource={filteredRows} scroll={{ x: 3000, y: 560 }} pagination={{ pageSize: 50, showSizeChanger: true, showTotal: (n) => `共 ${n} 条` }} rowClassName={(row) => row.alertLevel === 'danger' ? 'row-danger' : row.alertLevel === 'warning' ? 'row-warning' : ''} /></Card></Space> },
    { key: 'alerts', label: `库存预警 (${allRows.length})`, children: inventoryWarningContent },
    { key: 'logistics', label: `🚚 物流跟踪 (${logisticsRows.filter((row) => row.hasShipment).length})`, children: logisticsContent },
    { key: 'memo', label: `📋 补货备忘录 (${restockMemo.length})`, children: <Space direction="vertical" style={{ width: '100%' }} size={12}><Row gutter={[8, 8]}>{[["备忘录条目", restockMemo.length], ["断货高危", restockMemo.filter((r) => r.alertLevel === 'danger').length], ["库存预警", restockMemo.filter((r) => r.alertLevel === 'warning').length], ["预计补货", restockMemo.filter((r) => r.suggestQty > 0).length]].map(([label, value]) => <Col xs={12} md={6} key={label}><Card size="small"><Statistic title={label} value={value} /></Card></Col>)}</Row><Card size="small" title="补货备忘录" extra={<Text type="secondary">每日查看库存和物流进度</Text>}>{restockMemo.length ? <Table size="small" bordered rowKey="key" columns={memoColumns} dataSource={restockMemo} scroll={{ x: 1200 }} pagination={false} /> : <Empty description="暂无备忘录条目，可在库存预警或补货建议中加入" />}</Card></Space> },
    { key: 'turnover', label: '📊 库存周转分析', children: <Space direction="vertical" style={{ width: '100%' }} size={12}><Row gutter={[8, 8]}>{[["FBA总库存", allRows.reduce((n, r) => n + Number(r.fbaTotal || 0), 0)], ["平均可售天数", allRows.length ? (allRows.reduce((n, r) => n + Number(r.fbaDays || 0), 0) / allRows.length).toFixed(1) : 0], ["快周转SKU", allRows.filter((r) => r.fbaDays > 0 && r.fbaDays <= 30).length], ["滞销/无销量SKU", allRows.filter((r) => !r.totalSales || r.totalSales <= 0).length]].map(([label, value]) => <Col xs={12} md={6} key={label}><Card size="small"><Statistic title={label} value={value} /></Card></Col>)}</Row><Card size="small" title="库存周转明细"><Table size="small" bordered rowKey={(row, idx) => `${row.key || 'row'}-${idx}`} columns={turnoverColumns} dataSource={filteredRows} scroll={{ x: 1000 }} pagination={{ pageSize: 30 }} /></Card></Space> },
    { key: 'restock', label: '📦 补货建议', children: <Space direction="vertical" style={{ width: '100%' }} size={12}><Row gutter={[8, 8]}>{[["需补货SKU", restockRows.length], ["紧急补货", restockRows.filter((r) => r.action === '紧急补货').length], ["建议补货量", restockRows.reduce((n, r) => n + r.suggestQty, 0)], ["有货件计划", restockRows.filter((r) => r.shipmentId).length]].map(([label, value]) => <Col xs={12} md={6} key={label}><Card size="small"><Statistic title={label} value={value} /></Card></Col>)}</Row><Card size="small" title="补货建议明细"><Table size="small" bordered rowKey={(row, idx) => `${row.key || 'row'}-${idx}`} columns={restockColumns} dataSource={restockRows} scroll={{ x: 2300 }} pagination={{ pageSize: 30 }} /></Card></Space> },
    { key: 'matrix', label: '🎯 SKU效率矩阵', children: <Space direction="vertical" style={{ width: '100%' }} size={12}><Row gutter={[8, 8]}>{['S', 'A', 'B', 'C'].map((level) => <Col xs={12} md={6} key={level}><Card size="small"><Statistic title={`${level}级 SKU`} value={matrixRows.filter((r) => r.efficiencyLevel === level).length} /></Card></Col>)}</Row><Alert type="info" showIcon message="效率评分按 ERP 页面使用的销量、估算利润和库存周转率公式计算；利润是基于广告花费与每件 5 元成本的估算值。" /><Card size="small" title="SKU效率矩阵"><Table size="small" bordered rowKey={(row, idx) => `${row.key || 'row'}-${idx}`} columns={matrixColumns} dataSource={matrixRows} scroll={{ x: 1200 }} pagination={{ pageSize: 30 }} /></Card></Space> },
    { key: 'adEfficiency', label: '📈 广告效率分析', children: <Space direction="vertical" style={{ width: '100%' }} size={12}><Row gutter={[8, 8]}>{[["广告SKU数", adEfficiencyRows.length], ["优秀广告SKU", adEfficiencyRows.filter((r) => r.efficiency === '优秀').length], ["需优化广告SKU", adEfficiencyRows.filter((r) => r.efficiency === '差').length], ["平均ACOS", pct(adEfficiencyRows.reduce((n, r) => n + r.acos, 0), adEfficiencyRows.length)]].map(([label, value]) => <Col xs={12} md={6} key={label}><Card size="small"><Statistic title={label} value={value} /></Card></Col>)}</Row><Card size="small" title="广告效率分析"><Table size="small" bordered rowKey={(row, idx) => `${row.key || 'row'}-${idx}`} columns={adEfficiencyColumns} dataSource={adEfficiencyRows} scroll={{ x: 1300 }} pagination={{ pageSize: 30 }} /></Card></Space> },
    { key: 'productAnalysis', label: '🧾 产品分析列表（ASIN/MSKU）', children: <Card size="small" title="产品分析列表（按 ASIN / MSKU）"><Table size="small" bordered rowKey={(row, idx) => `${row.key || 'row'}-${idx}`} columns={detailColumns} dataSource={filteredRows} scroll={{ x: 3000 }} pagination={{ pageSize: 50, showSizeChanger: true, showTotal: (n) => `共 ${n} 个商品` }} /></Card> },
  ];

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={12}>
      <div style={{ padding: '4px 2px 0' }}>
        <Title level={4} style={{ margin: '0 0 6px' }}><Space><TableOutlined />库存销售分析<Tag color="blue">MSKU匹配</Tag>{storeId && <Tag color="orange">当前店铺：{storeId}</Tag>}</Space></Title>
        <Text type="secondary">导入赛狐库存销售、FBA 库存、广告商品报告、FBA 货件和补货建议表，按 SKU 关联动态销量与采购在途。</Text>
      </div>
      <Card size="small" title="标准化数据概览（按最新已导入报表）" extra={<Space><Button size="small" onClick={rebuildCanonical}>导入当前报告</Button><Button size="small" onClick={async () => { const overview = await callTool('inventory_sales_canonical_overview', {}, { showBusy: false }); if (overview) setCanonicalOverview(overview); }}>刷新概览</Button></Space>}>
        {canonicalOverview?.available ? <>
          <Row gutter={[10, 10]}>
            {[
              ['近 7 天销量', canonicalOverview.sales?.units7d, canonicalOverview.sales?.lastDate ? `截至 ${canonicalOverview.sales.lastDate}` : '缺少销量报表'],
              ['近 30 天销量', canonicalOverview.sales?.units30d, canonicalOverview.sales?.lastDate ? `截至 ${canonicalOverview.sales.lastDate}` : '缺少销量报表'],
               ['近 7 天销售额', canonicalOverview.sales?.amount7d, canonicalOverview.sales?.amountLastDate ? `截至 ${canonicalOverview.sales.amountLastDate} · 源币种` : '缺少销售额报表'],
               ['近 30 天销售额', canonicalOverview.sales?.amount30d, canonicalOverview.sales?.amountLastDate ? `截至 ${canonicalOverview.sales.amountLastDate} · 源币种` : '缺少销售额报表'],
               ['近 7 天订单量', canonicalOverview.sales?.orders7d, canonicalOverview.sales?.ordersLastDate ? `截至 ${canonicalOverview.sales.ordersLastDate}` : '缺少订单量报表'],
               ['近 30 天订单量', canonicalOverview.sales?.orders30d, canonicalOverview.sales?.ordersLastDate ? `截至 ${canonicalOverview.sales.ordersLastDate}` : '缺少订单量报表'],
              ['广告花费', canonicalOverview.ads?.spend, canonicalOverview.ads?.lastDate ? `截至 ${canonicalOverview.ads.lastDate}` : '缺少广告报表'],
              ['广告 ACoS', canonicalOverview.ads?.acos == null ? null : `${(canonicalOverview.ads.acos * 100).toFixed(1)}%`, '最新广告报表'],
              ['FBA 零可售行', canonicalOverview.inventory?.zeroAvailable, '最新 FBA 快照'],
              ['采购在途', canonicalOverview.restock?.procurementInTransit, '最新补货建议'],
              ['货件数', canonicalOverview.shipments?.shipments, '最新货件报表'],
               ['广告位明细', canonicalOverview.placements?.lines, canonicalOverview.placements?.lastDate ? `截至 ${canonicalOverview.placements.lastDate}` : '缺少广告位报表'],
               ['Campaign ID', canonicalOverview.campaignMetadata?.distinctIds, '最新活动元数据文件'],
            ].map(([label, value, hint]) => <Col xs={12} md={6} xl={3} key={label}><Card size="small"><Statistic title={label} value={value == null ? '—' : value} /><Text type="secondary" style={{ fontSize: 11 }}>{hint}</Text></Card></Col>)}
          </Row>
          <Text type="secondary" style={{ display: 'block', marginTop: 8 }}>数据来自当前店铺已导入的最新文件；报表日期与导入时间可能不同，未连接实时 API。</Text>
        </> : <Text type="secondary">当前店铺尚无分析库数据。上传报告后会在后台自动建立，也可将当前已上传报告导入。</Text>}
      </Card>
      <Card size="small" title={<Space><InboxOutlined /><span>数据导入</span></Space>} style={{ marginBottom: 4 }} extra={<Space wrap size={8}>
        <Space size={5}><Text type="secondary" style={{ fontSize: 12 }}>跳过列匹配</Text><Switch size="small" checked={skipColMatch} onChange={setSkipColMatch} /></Space>
        <Button size="small" icon={<SettingOutlined />} onClick={() => setShowMatchSettings(true)}>匹配设置</Button>
        <Button size="small" danger icon={<DeleteOutlined />} onClick={() => Modal.confirm({ title: '清除库存销售数据？', content: '这会删除此插件保存的上传报告、分析结果和导出文件。', okText: '清除', cancelText: '取消', okButtonProps: { danger: true }, onOk: handleClear })}>清除数据</Button>
      </Space>}>
        <Alert type="info" showIcon style={{ marginBottom: 12 }} message="补货建议表按 SKU 匹配；匹配成功后，日均销量使用表内「日均销量（动态）」，并补充采购在途及昨日、3/7/14/30/60/90 天销量。重复 SKU 会优先按 ASIN 区分；仍无法区分的记录不会套用补货数据。" />
        {canonicalStatus && (canonicalStatus.running || canonicalStatus.pending?.length || canonicalStatus.last) && <Alert
          style={{ marginBottom: 12 }} showIcon
          type={canonicalStatus.running || canonicalStatus.pending?.length ? 'info' : canonicalStatus.last?.state === 'failed' ? 'error' : canonicalStatus.last?.state === 'unsupported' ? 'warning' : 'success'}
          message={canonicalStatus.running || canonicalStatus.pending?.length
            ? `标准化分析库后台导入中：${canonicalStatus.running?.fileName || canonicalStatus.pending?.[0]?.fileName}`
            : canonicalStatus.last?.state === 'failed'
              ? `标准化分析库导入失败：${canonicalStatus.last.fileName}`
              : canonicalStatus.last?.state === 'unsupported'
                ? `标准化分析库未识别此报表：${canonicalStatus.last.fileName}`
                : canonicalStatus.last?.state === 'unchanged'
                  ? `标准化分析库已有该文件：${canonicalStatus.last.fileName}`
              : `标准化分析库已更新：${canonicalStatus.last?.fileName} · 新增 ${canonicalStatus.last?.importedRows || 0} 行`}
          description={canonicalStatus.last?.state === 'failed' ? canonicalStatus.last.error : null}
        />}
        <Row gutter={[12, 12]}>
          {renderSource('suanduck', '① 赛狐 ERP 库存表（C列=MSKU）', salesPath, setSalesPath, '.xlsx,.xlsm,.csv', '含销量 / 销售额 / 订单量三个 Sheet；重新上传覆盖旧文件。', true)}
          {renderSource('fba', '② 亚马逊 FBA 库存（验证用）', fbaPath, setFbaPath, '.csv,.txt,.xlsx,.xlsm', '核对赛狐 FBA 可售、总库存与在途数量。')}
          <Col xs={24} md={12} xl={6}>
            <Card size="small" title="③ 广告推广商品报告（C-J匹配）" bordered style={{ height: '100%' }}>
              {[['ad', '昨天报告（保留 A-J）', adYesterdayPath, setAdYesterdayPath, '昨天报告行作为广告分析的基础行集。'], ['ad30d', '30天报告（补充 K-Y 指标）', ad30dPath, setAd30dPath, '按 C-J 匹配并回填 30 天指标。']].map(([source, title, value, setter, hint]) => <div key={source} style={{ marginBottom: source === 'ad' ? 12 : 0 }}>
                <Text strong style={{ display: 'block', marginBottom: 4 }}>{title}</Text>
                <Dragger showUploadList={false} beforeUpload={handleUploadSlot(setter, source)} accept=".xlsx,.xlsm,.csv" style={{ padding: '6px 0' }}><p className="ant-upload-text" style={{ margin: 0 }}>点击或拖拽上传报告</p><p className="ant-upload-hint" style={{ marginBottom: 0 }}>{hint}</p></Dragger>
                {value && <Space size={4} style={{ marginTop: 4 }}><Tag color="green">{sourceNames[source] || '已上传'}</Tag>{sourcePreviews[source] && <Tag color={sourcePreviews[source].requiredMissing?.length ? 'orange' : 'blue'}>{sourcePreviews[source].requiredMissing?.length ? `待确认 ${sourcePreviews[source].requiredMissing.join('/')}` : `自动识别 ${sourcePreviews[source].autoDetectedFields?.length || 0} 列`}</Tag>}<Button size="small" type="link" style={{ padding: 0 }} onClick={() => openColumnMapping(source, value)}>查看映射</Button></Space>}
              </div>)}
              <Text type="secondary" style={{ fontSize: 11 }}>只有昨天与 30 天报告字段成功匹配后，才会合并两份报告。</Text>
            </Card>
          </Col>
          {renderSource('shipment', '④ FBA货件数据（物流详情必需）', shipmentPath, setShipmentPath, '.xlsx,.xlsm,.csv', '补充货件编号、状态、运输方式、发货日期和预计到货。')}
          {renderSource('restock', '⑤ 补货建议表（SKU匹配）', restockPath, setRestockPath, '.xlsx,.xlsm,.csv', '导入动态日均销量、采购在途和各周期销量。')}
          <Col xs={24} md={12} xl={6}>
            <Card size="small" title="⑥ 机型 SKU 映射表（可选）" bordered style={{ height: '100%' }}>
              <Dragger showUploadList={false} accept=".xlsx,.xlsm,.csv,.txt" style={{ padding: '8px 0' }} beforeUpload={async (file) => {
                if (!file?.size) { message.error('所选文件为空'); return false; }
                let uploadId = '';
                try {
                  const session = await callTool('inventory_sales_upload_begin', { fileName: file.name, fileSize: file.size, source: 'model_mapping' }, { showBusy: false });
                  if (!session?.uploadId) return false;
                  uploadId = session.uploadId;
                  const chunkBytes = Math.min(Number(session.chunkBytes) || 32 * 1024, 32 * 1024);
                  const chunkCount = Math.ceil(file.size / chunkBytes);
                  for (let index = 0; index < chunkCount; index += 1) {
                    const start = index * chunkBytes;
                    const end = Math.min(file.size, start + chunkBytes);
                    const base64Chunk = await readFileChunkAsBase64(file, start, end);
                    const progress = await callTool('inventory_sales_upload_chunk', { uploadId, index, base64Chunk }, { showBusy: false });
                    if (!progress) throw new Error('映射文件分片上传失败');
                  }
                  const finishRes = await callTool('inventory_sales_upload_finish', { uploadId }, { showBusy: false });
                  uploadId = '';
                  if (!finishRes?.path) throw new Error('映射文件保存失败');
                  const imported = await callTool('inventory_sales_import_model_mapping', { filePath: finishRes.path });
                  if (imported) {
                    setModelMappingInfo(imported);
                    message.success(`已导入 ${imported.count} 条机型映射（${imported.fileName}）`);
                  }
                } catch (cause) {
                  if (uploadId) await callTool('inventory_sales_upload_abort', { uploadId }, { showBusy: false });
                  message.error(cause?.message || '机型映射文件导入失败');
                }
                return false;
              }}>
                <p className="ant-upload-text" style={{ margin: 0 }}>点击或拖拽上传映射表</p>
                <p className="ant-upload-hint" style={{ marginBottom: 0 }}>支持 XLSX / CSV / TXT，含「原始MSKU」与「映射机型」两列</p>
              </Dragger>
              {modelMappingInfo?.count > 0 && <Space size={4} wrap style={{ marginTop: 6 }}>
                <Tag color="green">已加载 {modelMappingInfo.count.toLocaleString()} 条</Tag>
                {modelMappingInfo.fileName && <Tag color="blue">{modelMappingInfo.fileName}</Tag>}
                <Button size="small" type="link" danger style={{ padding: 0 }} onClick={async () => {
                  const res = await callTool('inventory_sales_clear_model_mapping', {});
                  if (res) { setModelMappingInfo(res); message.success('已清空自定义机型映射'); }
                }}>清空</Button>
              </Space>}
            </Card>
          </Col>
        </Row>
        <Divider style={{ margin: '14px 0 10px' }} />
        <Row gutter={[10, 8]} align="middle">
          <Col xs={24} md={7}><Space><Text strong>销售周期:</Text><InputNumber size="small" value={dataDays} min={1} max={365} addonAfter="天" onChange={(value) => setDataDays(value || 22)} /><Text type="secondary">未匹配 SKU 按 ERP 周期销量估算</Text></Space></Col>
          <Col xs={24} md={17}><Space wrap><Text strong>匹配键:</Text><Tag>赛狐 {matchKeyConfig.suanduckKey.toUpperCase()}</Tag><Tag>广告 {matchKeyConfig.adProductKey === 'advertisedAsin' ? 'ASIN' : 'SKU'}</Tag><Tag>FBA {matchKeyConfig.fbaKey.toUpperCase()}</Tag><Tag>货件 {matchKeyConfig.shipmentKey.toUpperCase()}</Tag><Button type="primary" icon={<BarChartOutlined />} loading={busy} disabled={!salesPath} onClick={handleRun}>重新分析并导出 Excel</Button></Space></Col>
        </Row>
      </Card>


      <Modal open={showMatchSettings} title="库存销售匹配设置" width={720} onCancel={() => setShowMatchSettings(false)} onOk={() => { setShowMatchSettings(false); message.success('匹配字段已应用到本次分析'); }} okText="应用设置">
        <Alert type="info" showIcon message="选择各来源用于关联商品的字段。上传文件后如需指定列，再打开对应文件的「列匹配」。" style={{ marginBottom: 14 }} />
        <Row gutter={[12, 12]}>
          <Col span={12}><Text strong>赛狐 ERP 匹配字段</Text><Select style={{ width: '100%', marginTop: 5 }} value={matchKeyConfig.suanduckKey} onChange={(v) => setMatchKeyConfig((x) => ({ ...x, suanduckKey: v }))} options={[{ value: 'asin', label: 'ASIN' }, { value: 'msku', label: 'MSKU' }, { value: 'sku', label: 'SKU' }]} /></Col>
          <Col span={12}><Text strong>广告商品匹配字段</Text><Select style={{ width: '100%', marginTop: 5 }} value={matchKeyConfig.adProductKey} onChange={(v) => setMatchKeyConfig((x) => ({ ...x, adProductKey: v }))} options={[{ value: 'advertisedAsin', label: '广告 ASIN' }, { value: 'advertisedSku', label: '广告 SKU' }]} /></Col>
          <Col span={12}><Text strong>FBA 库存匹配字段</Text><Select style={{ width: '100%', marginTop: 5 }} value={matchKeyConfig.fbaKey} onChange={(v) => setMatchKeyConfig((x) => ({ ...x, fbaKey: v }))} options={[{ value: 'asin', label: 'ASIN' }, { value: 'sku', label: 'SKU' }]} /></Col>
          <Col span={12}><Text strong>FBA 货件匹配字段</Text><Select style={{ width: '100%', marginTop: 5 }} value={matchKeyConfig.shipmentKey} onChange={(v) => setMatchKeyConfig((x) => ({ ...x, shipmentKey: v }))} options={[{ value: 'asin', label: 'ASIN' }, { value: 'msku', label: 'MSKU' }, { value: 'sku', label: 'SKU' }]} /></Col>
        </Row>
      </Modal>

      <Modal open={Boolean(headerPreview)} title={`表头列映射${headerPreview ? `：${headerPreview.fileName}` : ''}`} width={760} onCancel={() => setHeaderPreview(null)} onOk={() => {
        const source = headerPreview?.source;
        setHeaderPreview(null);
        if (salesPath) void runAnalysis({ exportExcel: false, targetTab: source === 'shipment' ? 'logistics' : 'alerts', successText: source === 'shipment' ? '已按货件列映射刷新物流明细' : '已按列映射刷新库存预警' });
      }} okText="应用映射并刷新页面" cancelButtonProps={{ style: { display: 'none' } }}>
        {headerPreview && <>
          <Alert type={headerPreview.requiredMissing?.length ? 'warning' : 'success'} showIcon style={{ marginTop: 10 }} message={`自动识别到 ${headerPreview.autoDetectedFields?.length || 0} 个字段；表头位于第 ${headerPreview.headerRowNumber || 1} 行。${headerPreview.requiredMissing?.length ? `待确认关键字段：${headerPreview.requiredMissing.join('、')}` : '关键匹配字段已识别，上传后会直接分析。'}`} />
          <Text type="secondary">下拉框已显示系统自动识别的列；你手动修改后，分析时会优先采用手动映射。</Text>
          <div style={{ maxHeight: 520, overflow: 'auto', marginTop: 12 }}>
            {currentMappingFields.map(([field, label]) => (
              <Row key={field} align="middle" gutter={8} style={{ marginBottom: 8 }}>
                <Col span={8}><Text>{label}</Text></Col>
                <Col span={16}><Select allowClear style={{ width: '100%' }} placeholder="未识别" value={columnMapping[mappingSource]?.[field] ?? headerPreview.autoMapping?.[field]} onChange={(value) => setColumnMapping((current) => {
                  const nextSource = { ...(current[mappingSource] || {}) };
                  if (value === undefined) delete nextSource[field]; else nextSource[field] = value;
                  return { ...current, [mappingSource]: nextSource };
                })} options={(headerPreview.headers || []).map((header) => ({ value: header.index, label: `${colLetter(header.index)}：${header.name}` }))} /></Col>
              </Row>
            ))}
          </div>
          <Divider style={{ margin: '12px 0' }} />
          <Text type="secondary">样例：{(headerPreview.sampleRows?.[0] || []).map((value, idx) => `${colLetter(idx)}=${String(value ?? '').slice(0, 24)}`).join(' · ')}</Text>
        </>}
      </Modal>

      {result ? (
        <>
          <Card size="small" title={<Space><BarChartOutlined /><span>分析结果</span><Tag color="blue">{result.fileName}</Tag></Space>} extra={<Space size={8}><Text type="secondary">数据覆盖天数</Text><InputNumber size="small" value={dataDays} min={1} max={365} addonAfter="天" onChange={(value) => setDataDays(value || 22)} /><Text type="secondary">{dailySalesBasis}</Text><Button size="small" type="primary" loading={busy} onClick={handleRun}>重新计算</Button></Space>}>
            <Space wrap size={[6, 6]} style={{ marginBottom: 12 }}>
              <Tag color="blue">销售周期：{result.dataDays || dataDays} 天</Tag>
              {result.extraSources?.map((source) => <Tag key={source}>{source}</Tag>)}
              {result.summary?.restockMatch && <Tag color={result.summary.restockMatch.ambiguousRows ? 'orange' : 'green'}>补货表匹配 {result.summary.restockMatch.matchedRows}/{result.summary.restockMatch.resultRows} 行{result.summary.restockMatch.duplicateSkus ? ` · 源表重复 SKU ${result.summary.restockMatch.duplicateSkus} 组` : ''}{result.summary.restockMatch.ambiguousRows ? ` · ${result.summary.restockMatch.ambiguousRows} 行待核对` : ''}</Tag>}
              {result.summary?.adMerge && result.summary?.sources?.adYesterday && result.summary?.sources?.ad30d && <Tag color="cyan">广告 C-J 匹配 {result.summary.adMerge.matchedRows} 行 · 昨日未匹配 {result.summary.adMerge.unmatchedRows} 行</Tag>}
            </Space>
            <Row gutter={[10, 10]}>
              {[["总SKU", summary.total ?? result.totalSkus], ["总销量", Math.round(summary.totalSales ?? result.totalSales ?? 0)], ["广告销量", `${Math.round(summary.totalAdSales || 0)} (${(Number(summary.adSalesPercent || 0) * 100).toFixed(1)}%)`], ["自然销量", Math.round(summary.totalNaturalSales || 0)], ["广告花费", Number(summary.totalAdSpend ?? result.totalAdSpend ?? 0).toFixed(2)], ["总销售额", Number(summary.totalRevenue || 0).toFixed(2)], ["缺货", summary.dangerCount ?? result.riskCounts?.断货高危 ?? 0], ["预警", summary.warningCount ?? result.riskCounts?.补货预警 ?? 0]].map(([label, value]) => <Col xs={12} md={6} xl={3} key={label}><Card size="small"><Statistic title={label} value={value} valueStyle={{ color: label === '缺货' ? '#cf1322' : label === '预警' ? '#d48806' : undefined }} /></Card></Col>)}
            </Row>
          </Card>
          {result.exportPath && <Alert type="success" showIcon message="库存销售分析已完成" description={`已生成 ${result.fileName || '库存销售分析.xlsx'}`} action={<Button size="small" icon={<DownloadOutlined />} loading={busy || downloadLoading} onClick={handleDownload}>下载 Excel</Button>} />}
          <Card size="small" title="库存销售分析" extra={<Space size={8}>{resultRowsLoading && <Text type="processing">正在加载明细 {loadedResultRows}/{result?.rowPage?.totalRows || result?.totalSkus || allRows.length}</Text>}<Text type="secondary">共 {result?.rowPage?.totalRows || result?.totalSkus || allRows.length} 条商品记录</Text></Space>}>
            <Tabs activeKey={activeResultTab} onChange={setActiveResultTab} items={resultTabItems} />
          </Card>
        </>
      ) : (
        <Card size="small" style={{ textAlign: 'center', padding: 42 }}><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="上传赛狐 ERP 库存销售表后会自动显示库存预警和物流跟踪页；上传 FBA 货件报告可补齐具体物流数据。" /></Card>
      )}
    </Space>
  );
}

// ============================================================

function InventorySalesApp() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [ready, setReady] = useState(false);
  const [storeId, setStoreId] = useState('');

  const callTool = async (name, args, { showBusy = true } = {}) => {
    if (showBusy) setBusy(true);
    setError(null);
    try {
      const response = await mcpApp.callServerTool({ name, arguments: args });
      if (response?.isError) throw new Error(response?.structuredContent?.error || response?.content?.[0]?.text || '库存销售分析调用失败');
      return response?.structuredContent || {};
    } catch (cause) {
      const messageText = cause?.message || String(cause);
      setError(messageText);
      message.error(messageText);
      return null;
    } finally {
      if (showBusy) setBusy(false);
    }
  };

  useEffect(() => {
    mcpApp.ontoolresult = (params) => {
      if (params?.structuredContent?.storeId) setStoreId(params.structuredContent.storeId);
    };
    (async () => {
      try {
        await mcpApp.connect();
        setReady(true);
      } catch (cause) {
        const messageText = cause?.message || String(cause);
        setError(messageText);
      }
    })();
  }, []);

  return (
    <ConfigProvider theme={{ token: { colorPrimary: '#3370ff', borderRadius: 8, colorBgLayout: '#f7f8fa' } }}>
      <div className="erp-shell">
        {error && <Alert type="error" showIcon closable style={{ marginBottom: 10 }} message={error} onClose={() => setError(null)} />}
        <Spin spinning={busy} tip="正在处理库存销售报表…">
          <InventorySalesTab ready={ready} storeId={storeId} callTool={callTool} busy={busy} />
        </Spin>
      </div>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')).render(<InventorySalesApp />);
