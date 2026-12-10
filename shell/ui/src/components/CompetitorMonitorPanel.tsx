import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  BellOutlined,
  CheckOutlined,
  DeleteOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  LineChartOutlined,
  PlusOutlined,
  RadarChartOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  SyncOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import * as XLSX from 'xlsx-js-style';

const { Text, Title } = Typography;
const { TextArea } = Input;

async function apiFetch(path: string, options?: RequestInit & { timeoutMs?: number }) {
  if (typeof window !== 'undefined' && typeof (window as any).__MCP_API_FETCH__ === 'function') {
    return (window as any).__MCP_API_FETCH__(path, options);
  }
  const timeoutMs = options?.timeoutMs ?? 60000;
  const { timeoutMs: _, ...restOptions } = (options ?? {}) as any;
  const resp = await fetch(`http://127.0.0.1:19890${path}`, {
    ...restOptions,
    headers: { 'Content-Type': 'application/json', ...restOptions?.headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) {
    const err = await resp.text();
    throw new Error(`API ${resp.status}: ${err}`);
  }
  return resp.json();
}

interface SnapshotData {
  asin: string;
  marketplace?: string;
  title?: string;
  price?: number | null;
  list_price?: number | null;
  coupon?: string;
  in_stock?: string;
  buybox_seller?: string;
  badges?: string[];
  rating?: number | null;
  reviews?: number | null;
  monthly_bought?: string;
  bsr_main?: number | null;
  bsr_main_cat?: string;
  bsr_sub?: number | null;
  bsr_sub_cat?: string;
  captured_at?: string;
}

interface HistoryPoint {
  time: string;
  price?: number | null;
  list_price?: number | null;
  coupon?: string;
  bsr_main?: number | null;
  rating?: number | null;
  reviews?: number | null;
  in_stock?: string;
  has_l1?: boolean;
}

interface MonitorItem {
  asin: string;
  marketplace: string;
  title: string;
  note?: string;
  status: string;
  last_error?: string;
  latest?: SnapshotData;
  history: HistoryPoint[];
}

interface MonitorEvent {
  id: string;
  time: string;
  asin: string;
  title: string;
  level: 'L1' | 'L2' | 'L3' | string;
  field: string;
  detail: string;
  source: string;
  status: '未确认' | '已确认' | '已记录' | string;
  ack_at?: string;
}

interface MonitorRun {
  id: string;
  time: string;
  source: string;
  total: number;
  success: number;
  failed: number;
  new_events: number;
}

interface MonitorSettings {
  l1_price_pct: number;
  l2_price_pct: number;
  l2_bsr_pct: number;
  l2_rating_drop: number;
  monitor_buybox: boolean;
  monitor_stock: boolean;
  monitor_badge: boolean;
  monitor_coupon: boolean;
  monitor_list_price: boolean;
}

interface MonitorState {
  items: MonitorItem[];
  events: MonitorEvent[];
  runs: MonitorRun[];
  settings: MonitorSettings;
}

const DEFAULT_SETTINGS: MonitorSettings = {
  l1_price_pct: 10,
  l2_price_pct: 5,
  l2_bsr_pct: 20,
  l2_rating_drop: 0.1,
  monitor_buybox: true,
  monitor_stock: true,
  monitor_badge: true,
  monitor_coupon: true,
  monitor_list_price: true,
};

const MARKETPLACE_OPTS = [
  { value: 'US', label: 'US (amazon.com)' },
  { value: 'CA', label: 'CA (amazon.ca)' },
  { value: 'UK', label: 'UK (amazon.co.uk)' },
  { value: 'DE', label: 'DE (amazon.de)' },
  { value: 'FR', label: 'FR (amazon.fr)' },
  { value: 'IT', label: 'IT (amazon.it)' },
  { value: 'ES', label: 'ES (amazon.es)' },
  { value: 'JP', label: 'JP (amazon.co.jp)' },
];

const CURRENCY_MAP: Record<string, string> = {
  US: '$',
  CA: 'CA$',
  UK: '£',
  DE: '€',
  FR: '€',
  IT: '€',
  ES: '€',
  JP: '¥',
};

function fmtPrice(val: number | null | undefined, mp = 'US'): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '-';
  const sym = CURRENCY_MAP[mp] || '$';
  return `${sym}${Number(val).toFixed(2)}`;
}

function levelTag(level: string) {
  if (level === 'L1') return <Tag color="red" style={{ fontWeight: 600 }}>L1 严重</Tag>;
  if (level === 'L2') return <Tag color="orange" style={{ fontWeight: 600 }}>L2 重要</Tag>;
  return <Tag color="blue">L3 记录</Tag>;
}

/** 90-day SVG Price Trend Chart matching Douyin reference */
function PriceTrendChart({
  history,
  marketplace,
}: {
  history: HistoryPoint[];
  marketplace: string;
}) {
  const pts = useMemo(
    () => (history || []).filter((h) => typeof h.price === 'number' && !Number.isNaN(h.price)).slice(-90),
    [history],
  );
  if (pts.length === 0) {
    return (
      <div style={{ height: 180, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fafafa', borderRadius: 8 }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无价格走势数据，请先点击「立即采集」或导入快照" />
      </div>
    );
  }

  const width = 760;
  const height = 190;
  const padL = 52;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const prices = pts.map((p) => Number(p.price));
  const listPrices = pts.map((p) => (typeof p.list_price === 'number' ? Number(p.list_price) : null)).filter((v): v is number => v !== null);
  const allVals = [...prices, ...listPrices];
  let minV = Math.min(...allVals);
  let maxV = Math.max(...allVals);
  if (maxV - minV < 1) {
    minV = Math.max(0, minV - 1);
    maxV = maxV + 1;
  } else {
    const pad = (maxV - minV) * 0.12;
    minV = Math.max(0, minV - pad);
    maxV = maxV + pad;
  }

  const xAt = (idx: number) => (pts.length === 1 ? padL + innerW / 2 : padL + (idx / (pts.length - 1)) * innerW);
  const yAt = (v: number) => padT + innerH - ((v - minV) / (maxV - minV)) * innerH;

  const pricePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(Number(p.price)).toFixed(1)}`).join(' ');
  const areaPath =
    pts.length > 1
      ? `${pricePath} L${xAt(pts.length - 1).toFixed(1)},${(padT + innerH).toFixed(1)} L${xAt(0).toFixed(1)},${(padT + innerH).toFixed(1)} Z`
      : '';

  const lpPts = pts
    .map((p, i) => (typeof p.list_price === 'number' ? { i, v: Number(p.list_price) } : null))
    .filter((x): x is { i: number; v: number } => x !== null);
  const lpPath = lpPts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xAt(p.i).toFixed(1)},${yAt(p.v).toFixed(1)}`).join(' ');

  const sym = CURRENCY_MAP[marketplace] || '$';
  const yTicks = [minV, (minV + maxV) / 2, maxV];

  return (
    <div style={{ width: '100%', overflowX: 'auto' }}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 195, display: 'block' }}>
        <defs>
          <linearGradient id="cmPriceGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1677ff" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#1677ff" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {yTicks.map((tv, idx) => {
          const y = yAt(tv);
          return (
            <g key={idx}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#f0f0f0" strokeDasharray="3,3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#8c8c8c">
                {sym}
                {tv.toFixed(1)}
              </text>
            </g>
          );
        })}
        {areaPath && <path d={areaPath} fill="url(#cmPriceGrad)" />}
        {lpPts.length > 1 && (
          <path d={lpPath} fill="none" stroke="#bfbfbf" strokeWidth="1.5" strokeDasharray="4,4" />
        )}
        <path d={pricePath} fill="none" stroke="#1677ff" strokeWidth="2.2" strokeLinejoin="round" />
        {pts.map((p, i) => {
          const cx = xAt(i);
          const cy = yAt(Number(p.price));
          return (
            <g key={i}>
              <circle
                cx={cx}
                cy={cy}
                r={p.has_l1 ? 5 : 3}
                fill={p.has_l1 ? '#ff4d4f' : '#1677ff'}
                stroke="#fff"
                strokeWidth="1.5"
              >
                <title>{`${p.time}\n售价: ${fmtPrice(p.price, marketplace)}${p.list_price ? `\n划线价: ${fmtPrice(p.list_price, marketplace)}` : ''}${p.coupon ? `\n优惠券: ${p.coupon}` : ''}`}</title>
              </circle>
            </g>
          );
        })}
        <text x={padL} y={height - 6} fontSize="11" fill="#8c8c8c">
          {pts[0]?.time?.slice(5, 16)}
        </text>
        {pts.length > 1 && (
          <text x={width - padR} y={height - 6} textAnchor="end" fontSize="11" fill="#8c8c8c">
            {pts[pts.length - 1]?.time?.slice(5, 16)}
          </text>
        )}
      </svg>
      <Space size={16} style={{ marginTop: 4, fontSize: 12 }}>
        <Text type="secondary">
          <span style={{ display: 'inline-block', width: 12, height: 2, background: '#1677ff', verticalAlign: 'middle', marginRight: 6 }} />
          到手/售价
        </Text>
        <Text type="secondary">
          <span style={{ display: 'inline-block', width: 12, height: 2, borderTop: '2px dashed #bfbfbf', verticalAlign: 'middle', marginRight: 6 }} />
          划线价
        </Text>
        <Text type="secondary">
          <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: '#ff4d4f', verticalAlign: 'middle', marginRight: 6 }} />
          L1 异动点
        </Text>
      </Space>
    </div>
  );
}

export const CompetitorMonitorPanel: React.FC = () => {
  const [state, setState] = useState<MonitorState>({
    items: [],
    events: [],
    runs: [],
    settings: DEFAULT_SETTINGS,
  });
  const [loading, setLoading] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [topTab, setTopTab] = useState<string>('monitor');
  const [listFilter, setListFilter] = useState<string>('全部');
  const [searchText, setSearchText] = useState('');
  const [selectedAsin, setSelectedAsin] = useState<string>('');
  const [detailTab, setDetailTab] = useState<string>('changes');

  // Add modal
  const [addOpen, setAddOpen] = useState(false);
  const [addAsinsText, setAddAsinsText] = useState('');
  const [addMp, setAddMp] = useState('US');
  const [addNote, setAddNote] = useState('');
  const [addFetchNow, setAddFetchNow] = useState(true);
  const [addSubmitting, setAddSubmitting] = useState(false);

  // Import snapshot modal
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importMp, setImportMp] = useState('US');
  const [importing, setImporting] = useState(false);

  // Settings draft
  const [settingsDraft, setSettingsDraft] = useState<MonitorSettings>(DEFAULT_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const res: MonitorState = await apiFetch('/api/competitor-monitor/state');
      setState(res);
      setSettingsDraft(res.settings || DEFAULT_SETTINGS);
      if (res.items?.length && (!selectedAsin || !res.items.some((i) => i.asin === selectedAsin))) {
        setSelectedAsin(res.items[0].asin);
      }
    } catch (e: any) {
      message.error(`加载竞品监控数据失败: ${e?.message || e}`);
    } finally {
      setLoading(false);
    }
  }, [selectedAsin]);

  useEffect(() => {
    loadState();
  }, []);

  // Precompute per-ASIN unacknowledged counts & L1/L2 flags
  const asinEventStats = useMemo(() => {
    const map: Record<string, { unack: number; hasL1: boolean; total: number }> = {};
    for (const ev of state.events || []) {
      const a = ev.asin;
      if (!map[a]) map[a] = { unack: 0, hasL1: false, total: 0 };
      map[a].total += 1;
      if (ev.status === '未确认') {
        map[a].unack += 1;
        if (ev.level === 'L1') map[a].hasL1 = true;
      }
    }
    return map;
  }, [state.events]);

  const unackEvents = useMemo(
    () => (state.events || []).filter((e) => e.status === '未确认'),
    [state.events],
  );

  const filteredItems = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return (state.items || []).filter((it) => {
      const st = asinEventStats[it.asin] || { unack: 0, hasL1: false, total: 0 };
      if (listFilter === '需关注' && !st.hasL1 && it.status !== '采集受阻') return false;
      if (listFilter === '有告警' && st.total === 0) return false;
      if (listFilter === '待确认' && st.unack === 0) return false;
      if (q) {
        const hay = `${it.asin} ${it.title || ''} ${it.note || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [state.items, asinEventStats, listFilter, searchText]);

  const activeItem = useMemo(() => {
    return (state.items || []).find((i) => i.asin === selectedAsin) || filteredItems[0] || state.items[0] || null;
  }, [state.items, filteredItems, selectedAsin]);

  const activeEvents = useMemo(() => {
    if (!activeItem) return [];
    return (state.events || []).filter((e) => e.asin === activeItem.asin);
  }, [state.events, activeItem]);

  const handleAddAsins = async () => {
    if (!addAsinsText.trim()) {
      message.warning('请输入至少一个 ASIN');
      return;
    }
    setAddSubmitting(true);
    try {
      const res = await apiFetch('/api/competitor-monitor/add', {
        method: 'POST',
        body: JSON.stringify({
          asins: addAsinsText,
          marketplace: addMp,
          note: addNote,
          fetch_now: addFetchNow,
        }),
      });
      setState(res.state);
      if (res.added?.length) {
        setSelectedAsin(res.added[0]);
        const failCount = (res.fetch_results || []).filter((r: any) => !r.ok).length;
        if (failCount > 0) {
          message.warning(`已添加 ${res.added.length} 个竞品，其中 ${failCount} 个实时采集受阻（可稍后重试或导入快照）`);
        } else {
          message.success(`成功添加 ${res.added.length} 个竞品监控`);
        }
      } else {
        message.info('未发现新的有效 ASIN（可能已存在或格式有误）');
      }
      if (res.invalid?.length) {
        message.warning(`忽略无效 ASIN: ${res.invalid.join(', ')}`);
      }
      setAddOpen(false);
      setAddAsinsText('');
      setAddNote('');
    } catch (e: any) {
      message.error(`添加失败: ${e?.message || e}`);
    } finally {
      setAddSubmitting(false);
    }
  };

  const handleCollect = async (asins?: string[]) => {
    setCollecting(true);
    try {
      const res = await apiFetch('/api/competitor-monitor/collect', {
        method: 'POST',
        timeoutMs: 120000,
        body: JSON.stringify({ asins: asins || [] }),
      });
      setState(res.state);
      const run = res.run || {};
      if (run.failed > 0 && run.success === 0) {
        message.warning(`采集完成：${run.failed} 个 ASIN 请求受阻（Amazon 反爬/验证码），建议检查网络或使用「导入快照」`);
      } else {
        message.success(`采集完成：成功 ${run.success || 0} / ${run.total || 0}，新增告警 ${run.new_events || 0} 条`);
      }
    } catch (e: any) {
      message.error(`采集失败: ${e?.message || e}`);
    } finally {
      setCollecting(false);
    }
  };

  const handleAck = async (payload: { event_id?: string; all?: boolean; asin?: string }) => {
    try {
      const res = await apiFetch('/api/competitor-monitor/ack', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setState(res.state);
      message.success(`已确认 ${res.changed || 0} 条告警`);
    } catch (e: any) {
      message.error(`确认失败: ${e?.message || e}`);
    }
  };

  const handleDeleteAsin = async (asin: string) => {
    try {
      const res = await apiFetch('/api/competitor-monitor/delete', {
        method: 'POST',
        body: JSON.stringify({ asin }),
      });
      setState(res.state);
      if (selectedAsin === asin) {
        setSelectedAsin(res.state?.items?.[0]?.asin || '');
      }
      message.success(`已移除竞品 ${asin}`);
    } catch (e: any) {
      message.error(`移除失败: ${e?.message || e}`);
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      const res = await apiFetch('/api/competitor-monitor/settings', {
        method: 'POST',
        body: JSON.stringify({ settings: settingsDraft }),
      });
      setState(res.state);
      message.success('监控阈值与规则已保存');
    } catch (e: any) {
      message.error(`保存失败: ${e?.message || e}`);
    } finally {
      setSavingSettings(false);
    }
  };

  const parseImportAndSubmit = async (rows: any[], sourceLabel: string) => {
    if (!rows.length) {
      message.warning('未解析到有效快照行');
      return;
    }
    setImporting(true);
    try {
      const snapshots = rows
        .map((r) => {
          const asin = String(r.asin || r.ASIN || r['竞品ASIN'] || '').trim().toUpperCase();
          if (!/^[A-Z0-9]{10}$/.test(asin)) return null;
          const numOrNull = (v: any) => {
            if (v === undefined || v === null || v === '') return null;
            const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
            return Number.isFinite(n) ? n : null;
          };
          const rawBadges = r.badges ?? r['黑标'] ?? '';
          const badges = Array.isArray(rawBadges)
            ? rawBadges
            : String(rawBadges || '')
                .split(/[,，;|]/)
                .map((s) => s.trim())
                .filter(Boolean);
          return {
            asin,
            marketplace: String(r.marketplace || r['站点'] || importMp || 'US').toUpperCase(),
            title: String(r.title || r['标题'] || r['商品标题'] || asin).trim(),
            price: numOrNull(r.price ?? r['售价'] ?? r['价格']),
            list_price: numOrNull(r.list_price ?? r['划线价']),
            coupon: String(r.coupon ?? r['优惠券'] ?? '').trim(),
            in_stock: String(r.in_stock ?? r['库存状态'] ?? '有货').trim(),
            buybox_seller: String(r.buybox_seller ?? r['BuyBox'] ?? r['购物车卖家'] ?? '').trim(),
            badges,
            rating: numOrNull(r.rating ?? r['评分']),
            reviews: numOrNull(r.reviews ?? r['评论数']),
            monthly_bought: String(r.monthly_bought ?? r['月销'] ?? '').trim(),
            bsr_main: numOrNull(r.bsr_main ?? r['BSR'] ?? r['大类排名']),
            bsr_main_cat: String(r.bsr_main_cat ?? r['大类目'] ?? '').trim(),
          };
        })
        .filter(Boolean);
      if (!snapshots.length) {
        message.warning('未匹配到包含有效 10 位 ASIN 的数据行');
        return;
      }
      const res = await apiFetch('/api/competitor-monitor/import-snapshots', {
        method: 'POST',
        body: JSON.stringify({ snapshots, source: sourceLabel }),
      });
      setState(res.state);
      message.success(`成功导入 ${res.imported} 条竞品快照，产生 ${res.new_events} 条变更事件`);
      setImportOpen(false);
      setImportText('');
    } catch (e: any) {
      message.error(`导入失败: ${e?.message || e}`);
    } finally {
      setImporting(false);
    }
  };

  const handleUploadExcel = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws);
      await parseImportAndSubmit(rows, `Excel导入(${file.name})`);
    } catch (e: any) {
      message.error(`读取 Excel 失败: ${e?.message || e}`);
    }
    return false;
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const itemRows = (state.items || []).map((it) => {
      const l = it.latest || {};
      const st = asinEventStats[it.asin] || { unack: 0, hasL1: false, total: 0 };
      return {
        ASIN: it.asin,
        站点: it.marketplace,
        商品标题: it.title,
        状态: it.status,
        未确认告警: st.unack,
        售价: l.price ?? '',
        划线价: l.list_price ?? '',
        优惠券: l.coupon || '',
        库存状态: l.in_stock || '',
        BuyBox卖家: l.buybox_seller || '',
        黑标: (l.badges || []).join(', '),
        评分: l.rating ?? '',
        评论数: l.reviews ?? '',
        月销下限: l.monthly_bought || '',
        BSR大类排名: l.bsr_main ?? '',
        BSR类目: l.bsr_main_cat || '',
        最近采集: l.captured_at || '',
        备注: it.note || '',
      };
    });
    const evRows = (state.events || []).map((ev) => ({
      时间: ev.time,
      ASIN: ev.asin,
      级别: ev.level,
      变动字段: ev.field,
      变动详情: ev.detail,
      来源: ev.source,
      状态: ev.status,
      确认时间: ev.ack_at || '',
    }));
    const ws1 = XLSX.utils.json_to_sheet(itemRows.length ? itemRows : [{ 提示: '暂无监控竞品' }]);
    const ws2 = XLSX.utils.json_to_sheet(evRows.length ? evRows : [{ 提示: '暂无告警记录' }]);
    XLSX.utils.book_append_sheet(wb, ws1, '竞品监控总表');
    XLSX.utils.book_append_sheet(wb, ws2, '变更与告警明细');
    XLSX.writeFile(wb, `竞品监控报告_${new Date().toISOString().slice(0, 10)}.xlsx`);
    message.success('已导出竞品监控 Excel');
  };

  // Price delta helper
  const priceDeltaInfo = useMemo(() => {
    if (!activeItem || !activeItem.history || activeItem.history.length < 2) return null;
    const hist = activeItem.history.filter((h) => typeof h.price === 'number');
    if (hist.length < 2) return null;
    const prevP = Number(hist[hist.length - 2].price);
    const currP = Number(hist[hist.length - 1].price);
    if (!prevP) return null;
    const diff = currP - prevP;
    const pct = (diff / prevP) * 100;
    return { diff, pct };
  }, [activeItem]);

  // Overview stats
  const overviewStats = useMemo(() => {
    const items = state.items || [];
    const blocked = items.filter((i) => i.status === '采集受阻').length;
    const l1Unack = unackEvents.filter((e) => e.level === 'L1').length;
    const l2Unack = unackEvents.filter((e) => e.level === 'L2').length;
    return {
      totalItems: items.length,
      activeItems: items.filter((i) => i.status === '监控中').length,
      blocked,
      unackTotal: unackEvents.length,
      l1Unack,
      l2Unack,
      latestRun: state.runs?.[0] || null,
    };
  }, [state.items, state.runs, unackEvents]);

  const eventColumns = [
    {
      title: '时间',
      dataIndex: 'time',
      width: 150,
      render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{v}</Text>,
    },
    {
      title: '级别',
      dataIndex: 'level',
      width: 90,
      render: (v: string) => levelTag(v),
    },
    {
      title: '字段',
      dataIndex: 'field',
      width: 100,
      render: (v: string) => <Tag>{v}</Tag>,
    },
    {
      title: '变化详情',
      dataIndex: 'detail',
      render: (v: string) => <Text strong>{v}</Text>,
    },
    {
      title: '来源',
      dataIndex: 'source',
      width: 100,
      render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{v}</Text>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 110,
      render: (v: string, rec: MonitorEvent) =>
        v === '未确认' ? (
          <Button size="small" type="primary" ghost icon={<CheckOutlined />} onClick={() => handleAck({ event_id: rec.id })}>
            确认
          </Button>
        ) : (
          <Tag color={v === '已确认' ? 'green' : 'default'}>{v}</Tag>
        ),
    },
  ];

  const renderMonitorConsole = () => (
    <Row gutter={14} align="stretch">
      {/* 左侧竞品列表 */}
      <Col xs={24} md={8} lg={7}>
        <Card
          size="small"
          styles={{ body: { padding: 12 } }}
          style={{ borderRadius: 10, height: '100%' }}
        >
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text strong>竞品列表 ({filteredItems.length})</Text>
              <Text type="secondary" style={{ fontSize: 12 }}>按店铺隔离</Text>
            </div>
            <Segmented
              block
              size="small"
              value={listFilter}
              onChange={(v) => setListFilter(String(v))}
              options={['全部', '需关注', '有告警', '待确认']}
            />
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined />}
              placeholder="搜索 ASIN / 标题 / 备注..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
            <div style={{ maxHeight: 620, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredItems.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无匹配竞品" style={{ margin: '24px 0' }} />
              ) : (
                filteredItems.map((it) => {
                  const st = asinEventStats[it.asin] || { unack: 0, hasL1: false, total: 0 };
                  const isActive = activeItem?.asin === it.asin;
                  const latest = it.latest || {};
                  return (
                    <div
                      key={it.asin}
                      onClick={() => setSelectedAsin(it.asin)}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        cursor: 'pointer',
                        border: isActive ? '1.5px solid #1677ff' : '1px solid #f0f0f0',
                        background: isActive ? '#f0f7ff' : '#fff',
                        transition: 'all 0.15s',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <Space size={6}>
                          <Text strong style={{ fontFamily: 'monospace' }}>{it.asin}</Text>
                          <Tag style={{ margin: 0, fontSize: 11 }}>{it.marketplace}</Tag>
                        </Space>
                        <Space size={4}>
                          {st.unack > 0 && <Badge count={st.unack} size="small" />}
                          {it.status === '采集受阻' ? (
                            <Tag color="red" style={{ margin: 0, fontSize: 11 }}>受阻</Tag>
                          ) : st.hasL1 ? (
                            <Tag color="volcano" style={{ margin: 0, fontSize: 11 }}>L1</Tag>
                          ) : null}
                        </Space>
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: '#595959',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          marginBottom: 6,
                        }}
                      >
                        {it.title || it.asin}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                        <Text strong style={{ color: '#1677ff' }}>{fmtPrice(latest.price, it.marketplace)}</Text>
                        <Text type="secondary">
                          {latest.bsr_main ? `BSR #${latest.bsr_main.toLocaleString()}` : '未采集'}
                        </Text>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Space>
        </Card>
      </Col>

      {/* 右侧竞品详情工作台 */}
      <Col xs={24} md={16} lg={17}>
        {!activeItem ? (
          <Card style={{ borderRadius: 10, minHeight: 420, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Empty description="请点击右上角「+ 新增监控」添加竞品 ASIN">
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setAddOpen(true)}>
                新增监控 ASIN
              </Button>
            </Empty>
          </Card>
        ) : (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {/* 头部概览卡片 */}
            <Card size="small" style={{ borderRadius: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
                <div style={{ flex: 1, minWidth: 260 }}>
                  <Space size={8} wrap>
                    <Title level={5} style={{ margin: 0 }}>{activeItem.title || activeItem.asin}</Title>
                    <Tag color="blue" style={{ fontFamily: 'monospace' }}>{activeItem.asin}</Tag>
                    <Tag>{activeItem.marketplace}</Tag>
                    {activeItem.status === '采集受阻' ? (
                      <Tag color="red">采集受阻</Tag>
                    ) : (
                      <Tag color="green">{activeItem.status}</Tag>
                    )}
                    {(activeItem.latest?.badges || []).map((b) => (
                      <Tag key={b} color="gold" style={{ fontWeight: 600 }}>{b}</Tag>
                    ))}
                    {activeItem.latest?.coupon && (
                      <Tag color="magenta">券: {activeItem.latest.coupon}</Tag>
                    )}
                  </Space>
                  {activeItem.note && (
                    <div style={{ marginTop: 4 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>备注: {activeItem.note}</Text>
                    </div>
                  )}
                  {activeItem.last_error && (
                    <Alert
                      type="warning"
                      showIcon
                      style={{ marginTop: 8 }}
                      message={`最近采集受阻: ${activeItem.last_error}（Amazon 反爬限制时可使用顶部「导入快照」补充数据）`}
                    />
                  )}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, color: '#1f1f1f' }}>
                    {fmtPrice(activeItem.latest?.price, activeItem.marketplace)}
                  </div>
                  <Space size={8} style={{ marginTop: 4 }}>
                    {activeItem.latest?.list_price ? (
                      <Text delete type="secondary" style={{ fontSize: 12 }}>
                        {fmtPrice(activeItem.latest.list_price, activeItem.marketplace)}
                      </Text>
                    ) : null}
                    {priceDeltaInfo && Math.abs(priceDeltaInfo.diff) >= 0.01 && (
                      <Tag color={priceDeltaInfo.diff < 0 ? 'red' : 'green'}>
                        {priceDeltaInfo.diff > 0 ? '+' : ''}
                        {priceDeltaInfo.pct.toFixed(1)}%
                      </Tag>
                    )}
                  </Space>
                  <div style={{ marginTop: 8 }}>
                    <Space size={8}>
                      <Button
                        size="small"
                        type="primary"
                        icon={<SyncOutlined spin={collecting} />}
                        loading={collecting}
                        onClick={() => handleCollect([activeItem.asin])}
                      >
                        立即采集
                      </Button>
                      <Popconfirm
                        title={`确定移除竞品 ${activeItem.asin} 吗？`}
                        onConfirm={() => handleDeleteAsin(activeItem.asin)}
                      >
                        <Button size="small" danger icon={<DeleteOutlined />} />
                      </Popconfirm>
                    </Space>
                  </div>
                </div>
              </div>

              {/* 6 项核心指标 KPI */}
              <Row gutter={[10, 10]} style={{ marginTop: 14 }}>
                <Col xs={12} sm={8} md={4}>
                  <div style={{ background: '#fafafa', padding: '8px 10px', borderRadius: 8 }}>
                    <Text type="secondary" style={{ fontSize: 11 }}>评分</Text>
                    <div style={{ fontSize: 16, fontWeight: 600 }}>
                      {activeItem.latest?.rating ? `${activeItem.latest.rating.toFixed(1)} ★` : '-'}
                    </div>
                  </div>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <div style={{ background: '#fafafa', padding: '8px 10px', borderRadius: 8 }}>
                    <Text type="secondary" style={{ fontSize: 11 }}>评论数</Text>
                    <div style={{ fontSize: 16, fontWeight: 600 }}>
                      {activeItem.latest?.reviews !== undefined && activeItem.latest?.reviews !== null
                        ? activeItem.latest.reviews.toLocaleString()
                        : '-'}
                    </div>
                  </div>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <div style={{ background: '#fafafa', padding: '8px 10px', borderRadius: 8 }}>
                    <Text type="secondary" style={{ fontSize: 11 }}>BSR 大类排名</Text>
                    <div style={{ fontSize: 16, fontWeight: 600 }}>
                      {activeItem.latest?.bsr_main ? `#${activeItem.latest.bsr_main.toLocaleString()}` : '-'}
                    </div>
                  </div>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <div style={{ background: '#fafafa', padding: '8px 10px', borderRadius: 8 }}>
                    <Text type="secondary" style={{ fontSize: 11 }}>月销（下限）</Text>
                    <div style={{ fontSize: 16, fontWeight: 600 }}>
                      {activeItem.latest?.monthly_bought || '-'}
                    </div>
                  </div>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <div style={{ background: '#fafafa', padding: '8px 10px', borderRadius: 8 }}>
                    <Text type="secondary" style={{ fontSize: 11 }}>库存 / BuyBox</Text>
                    <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {activeItem.latest?.in_stock || '-'}
                      {activeItem.latest?.buybox_seller ? ` · ${activeItem.latest.buybox_seller}` : ''}
                    </div>
                  </div>
                </Col>
                <Col xs={12} sm={8} md={4}>
                  <div style={{ background: '#fafafa', padding: '8px 10px', borderRadius: 8 }}>
                    <Text type="secondary" style={{ fontSize: 11 }}>最近采集</Text>
                    <div style={{ fontSize: 12, fontWeight: 600 }}>
                      {activeItem.latest?.captured_at ? activeItem.latest.captured_at.slice(5, 16) : '未采集'}
                    </div>
                  </div>
                </Col>
              </Row>
            </Card>

            {/* 90 天价格趋势 */}
            <Card size="small" title="价格趋势（最近 90 次采样）" style={{ borderRadius: 10 }}>
              <PriceTrendChart history={activeItem.history || []} marketplace={activeItem.marketplace} />
            </Card>

            {/* 变化与历史 / 告警记录 */}
            <Card
              size="small"
              style={{ borderRadius: 10 }}
              title={
                <Tabs
                  size="small"
                  activeKey={detailTab}
                  onChange={setDetailTab}
                  style={{ marginBottom: -16 }}
                  items={[
                    { key: 'changes', label: `变化与历史 (${activeEvents.length})` },
                    {
                      key: 'unack',
                      label: `待确认告警 (${activeEvents.filter((e) => e.status === '未确认').length})`,
                    },
                  ]}
                />
              }
              extra={
                activeEvents.some((e) => e.status === '未确认') ? (
                  <Button size="small" onClick={() => handleAck({ asin: activeItem.asin })}>
                    一键确认本 ASIN
                  </Button>
                ) : null
              }
            >
              <Table
                size="small"
                rowKey="id"
                columns={eventColumns}
                dataSource={
                  detailTab === 'unack'
                    ? activeEvents.filter((e) => e.status === '未确认')
                    : activeEvents
                }
                pagination={{ pageSize: 6, size: 'small' }}
                locale={{ emptyText: '暂无变化记录（首次采集仅建档，下次变化后自动生成 L1/L2/L3 事件）' }}
              />
            </Card>

            {/* 底部：采集记录与规则摘要 */}
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Card size="small" title="最近采集记录" style={{ borderRadius: 10 }}>
                  {(state.runs || []).slice(0, 4).length === 0 ? (
                    <Text type="secondary" style={{ fontSize: 12 }}>暂无采集记录</Text>
                  ) : (
                    (state.runs || []).slice(0, 4).map((r) => (
                      <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '4px 0', borderBottom: '1px dashed #f0f0f0' }}>
                        <Text type="secondary">{r.time}</Text>
                        <Text>{r.source} · 成功 {r.success}/{r.total}</Text>
                        <Tag color={r.new_events > 0 ? 'orange' : 'default'} style={{ margin: 0 }}>
                          +{r.new_events} 事件
                        </Tag>
                      </div>
                    ))
                  )}
                </Card>
              </Col>
              <Col xs={24} md={12}>
                <Card size="small" title="当前监控规则摘要" style={{ borderRadius: 10 }}>
                  <Space direction="vertical" size={4} style={{ fontSize: 12 }}>
                    <Text>
                      <Tag color="red">L1</Tag> 价格波动 ≥{state.settings.l1_price_pct}% · BuyBox变更 · 库存翻转 · 黑标得失
                    </Text>
                    <Text>
                      <Tag color="orange">L2</Tag> 价格波动 ≥{state.settings.l2_price_pct}% · 划线价/优惠券变更 · BSR波动 ≥{state.settings.l2_bsr_pct}%
                    </Text>
                    <Text>
                      <Tag color="blue">L3</Tag> 评论数变动 · 小幅价格/BSR日常记录
                    </Text>
                  </Space>
                </Card>
              </Col>
            </Row>
          </Space>
        )}
      </Col>
    </Row>
  );

  const renderOverview = () => (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Row gutter={12}>
        <Col xs={12} md={6}>
          <Card size="small" style={{ borderRadius: 10 }}>
            <Text type="secondary">监控竞品总数</Text>
            <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{overviewStats.totalItems}</div>
            <Text type="secondary" style={{ fontSize: 12 }}>正常 {overviewStats.activeItems} · 受阻 {overviewStats.blocked}</Text>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" style={{ borderRadius: 10 }}>
            <Text type="secondary">待确认 L1 严重告警</Text>
            <div style={{ fontSize: 24, fontWeight: 700, color: '#cf1322', marginTop: 4 }}>{overviewStats.l1Unack}</div>
            <Text type="secondary" style={{ fontSize: 12 }}>含 BuyBox / 断货 / 黑标 / 大幅调价</Text>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" style={{ borderRadius: 10 }}>
            <Text type="secondary">待确认 L2 重要告警</Text>
            <div style={{ fontSize: 24, fontWeight: 700, color: '#d46b08', marginTop: 4 }}>{overviewStats.l2Unack}</div>
            <Text type="secondary" style={{ fontSize: 12 }}>含 划线价 / 优惠券 / BSR异动</Text>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" style={{ borderRadius: 10 }}>
            <Text type="secondary">最近一次采集</Text>
            <div style={{ fontSize: 16, fontWeight: 600, marginTop: 8 }}>
              {overviewStats.latestRun ? overviewStats.latestRun.time : '暂无'}
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {overviewStats.latestRun
                ? `${overviewStats.latestRun.source} (${overviewStats.latestRun.success}/${overviewStats.latestRun.total})`
                : '请点击批量采集'}
            </Text>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title={`全店待处理告警 (${unackEvents.length})`}
        style={{ borderRadius: 10 }}
        extra={
          unackEvents.length > 0 ? (
            <Button size="small" type="primary" onClick={() => handleAck({ all: true })}>
              全部标为已确认
            </Button>
          ) : null
        }
      >
        <Table
          size="small"
          rowKey="id"
          dataSource={unackEvents}
          columns={[
            {
              title: 'ASIN',
              dataIndex: 'asin',
              width: 120,
              render: (a: string) => (
                <a
                  onClick={() => {
                    setSelectedAsin(a);
                    setTopTab('monitor');
                  }}
                >
                  {a}
                </a>
              ),
            },
            ...eventColumns,
          ]}
          pagination={{ pageSize: 8 }}
          locale={{ emptyText: '当前没有待确认的 L1/L2 告警' }}
        />
      </Card>
    </Space>
  );

  const renderAlertsTab = () => (
    <Card
      size="small"
      title={`全部变更与告警日志 (${state.events.length})`}
      style={{ borderRadius: 10 }}
      extra={
        unackEvents.length > 0 ? (
          <Button size="small" type="primary" onClick={() => handleAck({ all: true })}>
            全部确认 ({unackEvents.length})
          </Button>
        ) : null
      }
    >
      <Table
        size="small"
        rowKey="id"
        dataSource={state.events}
        columns={[
          {
            title: 'ASIN',
            dataIndex: 'asin',
            width: 120,
            render: (a: string) => (
              <a
                onClick={() => {
                  setSelectedAsin(a);
                  setTopTab('monitor');
                }}
              >
                {a}
              </a>
            ),
          },
          ...eventColumns,
        ]}
        pagination={{ pageSize: 15 }}
      />
    </Card>
  );

  const renderAnalysisTab = () => {
    const compareCols = [
      {
        title: 'ASIN',
        dataIndex: 'asin',
        width: 120,
        render: (a: string) => (
          <a onClick={() => { setSelectedAsin(a); setTopTab('monitor'); }}>{a}</a>
        ),
      },
      { title: '站点', dataIndex: 'marketplace', width: 70 },
      {
        title: '标题',
        dataIndex: 'title',
        ellipsis: true,
      },
      {
        title: '售价',
        width: 90,
        render: (_: any, r: MonitorItem) => fmtPrice(r.latest?.price, r.marketplace),
      },
      {
        title: '划线价',
        width: 90,
        render: (_: any, r: MonitorItem) => fmtPrice(r.latest?.list_price, r.marketplace),
      },
      {
        title: '优惠券',
        width: 110,
        render: (_: any, r: MonitorItem) => r.latest?.coupon ? <Tag color="magenta">{r.latest.coupon}</Tag> : '-',
      },
      {
        title: '黑标',
        width: 140,
        render: (_: any, r: MonitorItem) =>
          (r.latest?.badges || []).length ? (
            <Space size={4} wrap>{(r.latest?.badges || []).map((b) => <Tag key={b} color="gold">{b}</Tag>)}</Space>
          ) : '-',
      },
      {
        title: '评分 / 评论',
        width: 130,
        render: (_: any, r: MonitorItem) =>
          r.latest?.rating ? `${r.latest.rating.toFixed(1)}★ (${(r.latest.reviews || 0).toLocaleString()})` : '-',
      },
      {
        title: 'BSR 排名',
        width: 110,
        render: (_: any, r: MonitorItem) =>
          r.latest?.bsr_main ? `#${r.latest.bsr_main.toLocaleString()}` : '-',
      },
      {
        title: '库存',
        width: 90,
        render: (_: any, r: MonitorItem) => r.latest?.in_stock || '-',
      },
    ];
    return (
      <Card size="small" title="竞品横向对比矩阵" style={{ borderRadius: 10 }}>
        <Table
          size="small"
          rowKey="asin"
          dataSource={state.items}
          columns={compareCols}
          pagination={{ pageSize: 15 }}
          scroll={{ x: 960 }}
        />
      </Card>
    );
  };

  const renderSettingsTab = () => (
    <Card size="small" title="告警阈值与监控开关设置" style={{ borderRadius: 10, maxWidth: 680 }}>
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        <Row gutter={16}>
          <Col span={12}>
            <Text>L1 严重价格波动阈值 (%)</Text>
            <InputNumber
              style={{ width: '100%', marginTop: 4 }}
              min={1}
              max={100}
              value={settingsDraft.l1_price_pct}
              onChange={(v) => setSettingsDraft({ ...settingsDraft, l1_price_pct: Number(v || 10) })}
            />
          </Col>
          <Col span={12}>
            <Text>L2 重要价格波动阈值 (%)</Text>
            <InputNumber
              style={{ width: '100%', marginTop: 4 }}
              min={1}
              max={100}
              value={settingsDraft.l2_price_pct}
              onChange={(v) => setSettingsDraft({ ...settingsDraft, l2_price_pct: Number(v || 5) })}
            />
          </Col>
        </Row>
        <Row gutter={16}>
          <Col span={12}>
            <Text>L2 BSR 排名波动阈值 (%)</Text>
            <InputNumber
              style={{ width: '100%', marginTop: 4 }}
              min={1}
              max={200}
              value={settingsDraft.l2_bsr_pct}
              onChange={(v) => setSettingsDraft({ ...settingsDraft, l2_bsr_pct: Number(v || 20) })}
            />
          </Col>
          <Col span={12}>
            <Text>L2 评分下降告警阈值 (星)</Text>
            <InputNumber
              style={{ width: '100%', marginTop: 4 }}
              min={0.1}
              max={2}
              step={0.1}
              value={settingsDraft.l2_rating_drop}
              onChange={(v) => setSettingsDraft({ ...settingsDraft, l2_rating_drop: Number(v || 0.1) })}
            />
          </Col>
        </Row>
        <Space wrap size={20}>
          <Space>
            <Switch checked={settingsDraft.monitor_buybox} onChange={(c) => setSettingsDraft({ ...settingsDraft, monitor_buybox: c })} />
            <Text>监控 BuyBox 归属</Text>
          </Space>
          <Space>
            <Switch checked={settingsDraft.monitor_stock} onChange={(c) => setSettingsDraft({ ...settingsDraft, monitor_stock: c })} />
            <Text>监控库存翻转</Text>
          </Space>
          <Space>
            <Switch checked={settingsDraft.monitor_badge} onChange={(c) => setSettingsDraft({ ...settingsDraft, monitor_badge: c })} />
            <Text>监控黑标得失</Text>
          </Space>
          <Space>
            <Switch checked={settingsDraft.monitor_coupon} onChange={(c) => setSettingsDraft({ ...settingsDraft, monitor_coupon: c })} />
            <Text>监控优惠券</Text>
          </Space>
          <Space>
            <Switch checked={settingsDraft.monitor_list_price} onChange={(c) => setSettingsDraft({ ...settingsDraft, monitor_list_price: c })} />
            <Text>监控划线价</Text>
          </Space>
        </Space>
        <div>
          <Button type="primary" loading={savingSettings} onClick={handleSaveSettings}>
            保存监控设置
          </Button>
        </div>
      </Space>
    </Card>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* 顶部栏 */}
      <Card size="small" style={{ borderRadius: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <Space size={14} wrap>
            <Space size={8}>
              <RadarChartOutlined style={{ fontSize: 20, color: '#1677ff' }} />
              <Title level={5} style={{ margin: 0 }}>竞品监控</Title>
            </Space>
            <Segmented
              value={topTab}
              onChange={(v) => setTopTab(String(v))}
              options={[
                { label: '总览', value: 'overview' },
                { label: '监控', value: 'monitor' },
                {
                  label: (
                    <Space size={4}>
                      <span>告警</span>
                      {unackEvents.length > 0 && <Badge count={unackEvents.length} size="small" />}
                    </Space>
                  ),
                  value: 'alerts',
                },
                { label: '分析', value: 'analysis' },
                { label: '设置', value: 'settings' },
              ]}
            />
          </Space>
          <Space size={8} wrap>
            <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={loadState}>
              刷新
            </Button>
            <Button size="small" icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>
              导入快照
            </Button>
            <Button size="small" icon={<DownloadOutlined />} onClick={handleExportExcel}>
              导出 Excel
            </Button>
            <Button
              size="small"
              icon={<SyncOutlined spin={collecting} />}
              loading={collecting}
              disabled={!state.items.length}
              onClick={() => handleCollect()}
            >
              批量采集
            </Button>
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setAddOpen(true)}>
              + 新增监控
            </Button>
          </Space>
        </div>
      </Card>

      {topTab === 'overview' && renderOverview()}
      {topTab === 'monitor' && renderMonitorConsole()}
      {topTab === 'alerts' && renderAlertsTab()}
      {topTab === 'analysis' && renderAnalysisTab()}
      {topTab === 'settings' && renderSettingsTab()}

      {/* 新增监控弹窗 */}
      <Modal
        title="新增竞品 ASIN 监控"
        open={addOpen}
        onCancel={() => setAddOpen(false)}
        onOk={handleAddAsins}
        confirmLoading={addSubmitting}
        okText="添加并保存"
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <div>
            <Text strong>竞品 ASIN（支持换行/逗号/空格批量输入）</Text>
            <TextArea
              rows={4}
              style={{ marginTop: 6, fontFamily: 'monospace' }}
              placeholder={'B0D1234567\nB0C9876543'}
              value={addAsinsText}
              onChange={(e) => setAddAsinsText(e.target.value)}
            />
          </div>
          <Row gutter={12}>
            <Col span={12}>
              <Text strong>目标站点</Text>
              <Select
                style={{ width: '100%', marginTop: 4 }}
                value={addMp}
                onChange={setAddMp}
                options={MARKETPLACE_OPTS}
              />
            </Col>
            <Col span={12}>
              <Text strong>分组/备注（可选）</Text>
              <Input
                style={{ marginTop: 4 }}
                placeholder="如：核心竞品-IP16磁吸壳"
                value={addNote}
                onChange={(e) => setAddNote(e.target.value)}
              />
            </Col>
          </Row>
          <Checkbox checked={addFetchNow} onChange={(e) => setAddFetchNow(e.target.checked)}>
            添加后立即实时采集 Amazon 商品页（价格/划线价/优惠券/BSR/黑标）
          </Checkbox>
        </Space>
      </Modal>

      {/* 导入快照弹窗 */}
      <Modal
        title="导入竞品快照（Excel 或 JSON/TSV）"
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        onOk={async () => {
          const txt = importText.trim();
          if (!txt) {
            message.warning('请上传 Excel 或粘贴 JSON 数组');
            return;
          }
          try {
            const parsed = JSON.parse(txt);
            await parseImportAndSubmit(Array.isArray(parsed) ? parsed : [parsed], 'JSON导入');
          } catch {
            message.error('文本导入请提供有效 JSON 数组，或直接点击上方按钮上传 Excel 文件');
          }
        }}
        confirmLoading={importing}
        okText="导入粘贴数据"
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message="支持上传包含 ASIN、售价、划线价、优惠券、库存状态、BuyBox、黑标、评分、评论数、BSR 列的 Excel/CSV 文件。"
          />
          <Space>
            <Text>默认站点:</Text>
            <Select size="small" value={importMp} onChange={setImportMp} options={MARKETPLACE_OPTS} style={{ width: 160 }} />
            <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={handleUploadExcel}>
              <Button icon={<UploadOutlined />} type="primary" loading={importing}>
                选择 Excel / CSV 导入
              </Button>
            </Upload>
          </Space>
          <div>
            <Text type="secondary" style={{ fontSize: 12 }}>或粘贴 JSON 快照数组：</Text>
            <TextArea
              rows={5}
              style={{ marginTop: 4, fontFamily: 'monospace' }}
              placeholder='[{"asin":"B0D1234567","price":19.99,"list_price":25.99,"coupon":"20% off","in_stock":"有货","bsr_main":1250}]'
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
          </div>
        </Space>
      </Modal>
    </div>
  );
};

export default CompetitorMonitorPanel;
