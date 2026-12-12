import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, ConfigProvider, Drawer, Flex, Input, Modal, Select, Space, Tag, Tooltip, Typography, message, theme as antdTheme } from 'antd';
import {
  AppstoreOutlined,
  BarChartOutlined,
  CalendarOutlined,
  ClearOutlined,
  ClockCircleOutlined,
  CloudUploadOutlined,
  CompassOutlined,
  DatabaseOutlined,
  LineChartOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MessageOutlined,
  PlusOutlined,
  RadarChartOutlined,
  ReloadOutlined,
  RobotOutlined,
  ScheduleOutlined,
  SendOutlined,
  ShopOutlined,
  StarOutlined,
  StopOutlined,
  TrophyOutlined,
} from '@ant-design/icons';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import NegKeywordTool from './index';
import RoasMerge from './roas/index';
import SubPluginHost from './components/SubPluginHost';
import { callServerToolQueued } from './mcpCallQueue';
import AbaRankPanel from './components/AbaRankPanel';
import DaypartingV33Panel from './components/DaypartingV33Panel';
import ReviewAuditPanel from './components/ReviewAuditPanel';
import ErpCockpitPanel from './components/ErpCockpitPanel';
import BsrMonitorPanel from './components/BsrMonitorPanel';
import CompetitorMonitorPanel from './components/CompetitorMonitorPanel';
import { setGlobalStoreState } from './shims/erpShims';

const { Text } = Typography;

declare global {
  interface Window {
    __MCP_API_FETCH__?: (path: string, options?: RequestInit & { timeoutMs?: number }) => Promise<any>;
  }
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 20, color: '#cf1322', background: '#fff2f0', border: '1px solid #ffccc7', borderRadius: 8, margin: 16 }}>
          <h4 style={{ marginTop: 0 }}>页面渲染异常</h4>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{this.state.error.stack || this.state.error.message}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

type ModuleKey =
  | 'planner'
  | 'erp-cockpit'
  | 'neg'
  | 'dayparting'
  | 'roas'
  | 'ad-scout'
  | 'sales-hub'
  | 'weekly-planner'
  | 'erp-workbench'
  | 'product-hub'
  | 'xydc'
  | 'aba-rank'
  | 'bsr-monitor'
  | 'competitor-monitor'
  | 'review-audit'
  | 'monthly-report';

interface SidebarModule {
  key: ModuleKey;
  label: string;
  group: string;
  icon: React.ReactNode;
  subPluginId?: string;
  badge?: string;
}

interface StoreMeta {
  id: string;
  name: string;
  marketplace: string;
}

interface CloudSyncState {
  enabled?: boolean;
  connected?: boolean;
  provider?: string;
  last_success?: string;
  last_error?: string;
  uploaded?: number;
  downloaded?: number;
  conflict_count?: number;
  conflicts?: Array<{ store: string; module: string; path: string; reason: string }>;
  url_configured?: boolean;
  drive_backup?: {
    enabled?: boolean;
    connected?: boolean;
    pending?: number;
    last_success?: string;
    last_error?: string;
  };
}

const MODULES: SidebarModule[] = [
  { key: 'planner', label: '运营计划', group: '工作台主页', icon: <CalendarOutlined />, subPluginId: 'amz-ops-planner', badge: '主' },
  { key: 'erp-cockpit', label: 'ERP 经营驾驶舱', group: '工作台主页', icon: <RadarChartOutlined />, badge: 'ERP' },
  { key: 'neg', label: '否词助手', group: '广告工具', icon: <StopOutlined /> },
  { key: 'dayparting', label: '分时调价优化', group: '广告工具', icon: <ClockCircleOutlined /> },
  { key: 'roas', label: '搜索词劣词优化', group: '广告工具', icon: <BarChartOutlined /> },
  { key: 'ad-scout', label: '广告数据汇总', group: '广告工具', icon: <RadarChartOutlined />, subPluginId: 'upbestks-ad-scout' },
  { key: 'weekly-planner', label: '周广告复盘优化', group: '广告工具', icon: <ScheduleOutlined />, subPluginId: 'upbestks-weekly-planner' },
  { key: 'sales-hub', label: '销售采购与补货', group: '经营与选品', icon: <LineChartOutlined />, subPluginId: 'upbestks-sales-hub' },
  { key: 'erp-workbench', label: '库存销售分析', group: '经营与选品', icon: <DatabaseOutlined />, subPluginId: 'upbestks-erp-workbench' },
  { key: 'product-hub', label: '产品库', group: '经营与选品', icon: <AppstoreOutlined />, subPluginId: 'upbestks-product-hub' },
  { key: 'xydc', label: '西柚竞品分析', group: '经营与选品', icon: <CompassOutlined />, subPluginId: 'xydc-asin-analyzer' },
  { key: 'aba-rank', label: '搜索词排名统计', group: '经营与选品', icon: <LineChartOutlined />, badge: '新' },
  { key: 'bsr-monitor', label: '机型 BSR 监控', group: '经营与选品', icon: <TrophyOutlined />, badge: '新' },
  { key: 'competitor-monitor', label: '竞品监控', group: '经营与选品', icon: <RadarChartOutlined />, badge: '新' },
  { key: 'review-audit', label: '评价与差评统计', group: '经营与选品', icon: <StarOutlined />, badge: '新' },
  { key: 'monthly-report', label: '月报汇总', group: '经营与选品', icon: <BarChartOutlined />, subPluginId: 'upbestks-monthly-report', badge: '新' },
];

function RootApp() {
  const [isDark, setIsDark] = useState(false);
  const [ready, setReady] = useState(false);
  const [activeKey, setActiveKey] = useState<ModuleKey>('planner');
  const [mountedKeys, setMountedKeys] = useState<ModuleKey[]>(['planner']);
  const [collapsed, setCollapsed] = useState(false);
  const mcpAppRef = useRef<McpApp | null>(null);

  // 全局店铺管理
  const [stores, setStores] = useState<StoreMeta[]>([]);
  const [activeStoreId, setActiveStoreId] = useState<string>('default');
  const [storeVersion, setStoreVersion] = useState(0);
  const [storeSwitching, setStoreSwitching] = useState(false);
  const [newStoreOpen, setNewStoreOpen] = useState(false);
  const [newStoreId, setNewStoreId] = useState('');
  const [newStoreName, setNewStoreName] = useState('');
  const [newStoreMkt, setNewStoreMkt] = useState('US');
  const [newStoreCopyFrom, setNewStoreCopyFrom] = useState('default');
  const [fullBackingUp, setFullBackingUp] = useState(false);
  const [restartingServices, setRestartingServices] = useState(false);
  const [cloudSync, setCloudSync] = useState<CloudSyncState | null>(null);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessages, setAiMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string; model?: string }>>([]);
  const [aiModuleContexts, setAiModuleContexts] = useState<Record<string, {
    context: string;
    sourceLabel: string;
    hasUploadedData: boolean;
    storeId: string;
  }>>({});
  const activeStoreIdRef = useRef(activeStoreId);
  const publishedStoreSignatureRef = useRef('');
  const storeRefreshInFlightRef = useRef(false);
  const aiRequestIdRef = useRef(0);
  activeStoreIdRef.current = activeStoreId;

  const selectModule = (key: ModuleKey) => {
    setActiveKey(key);
    setMountedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  };

  const handleRestartServices = useCallback(async () => {
    if (!window.__MCP_API_FETCH__) return;
    setRestartingServices(true);
    try {
      const res = await window.__MCP_API_FETCH__('/api/system/restart', {
        method: 'POST',
        body: JSON.stringify({}),
        timeoutMs: 30000,
      });
      if (res?.ok) {
        setStoreVersion((v) => v + 1);
        message.success(`工作台服务已重启（已重载 ${Array.isArray(res.reloadedModules) ? res.reloadedModules.length : 0} 个后端模块）`);
      } else {
        message.error(res?.error || '重启服务失败');
      }
    } catch (err: any) {
      message.error(`重启服务失败: ${err?.message || err}`);
    } finally {
      setRestartingServices(false);
    }
  }, []);

  const handleFullBackup = useCallback(async () => {
    if (!window.__MCP_API_FETCH__) return;
    setFullBackingUp(true);
    try {
      const res = await window.__MCP_API_FETCH__('/api/backup/full', {
        method: 'POST',
        body: JSON.stringify({}),
        timeoutMs: 120000,
      });
      const cloud = res?.cloud_sync || {};
      const gd = res?.gdrive || {};
      const zipPath = res?.zip_path || '';
      Modal.info({
        title: '数据同步与备份结果',
        width: 560,
        content: (
          <Flex vertical gap={8} style={{ marginTop: 8, fontSize: 13 }}>
            <div>
              <strong>业务数据云端：</strong>
              {cloud.enabled && cloud.connected ? (
                <Tag color={cloud.conflict_count ? 'orange' : 'green'}>
                  {cloud.conflict_count ? `发现 ${cloud.conflict_count} 个冲突` : `已连接 · 上传 ${cloud.uploaded || 0} · 下载 ${cloud.downloaded || 0}`}
                </Tag>
              ) : (
                <Tag color="orange">{cloud.last_error || '尚未连接服务器'}</Tag>
              )}
            </div>
            <div>
              <strong>GitHub：</strong>
              <Text>仅保存应用代码；店铺数据不会写入公开仓库。</Text>
            </div>
            <div>
              <strong>备份压缩包：</strong>
              <Text copyable style={{ fontSize: 12 }}>{zipPath || '未生成'}</Text>
              {res?.zip_size_mb ? <Text type="secondary"> ({res.zip_size_mb} MB)</Text> : null}
            </div>
            <div>
              <strong>Google 云盘：</strong>
              {gd.ok ? (
                <Tag color="green">已上传 ({gd.file_id || 'Discover_amzn_全量备份'})</Tag>
              ) : (
                <Tag color="orange">已生成压缩包，待云盘授权上传 ({gd.message || '需在对话中上传'})</Tag>
              )}
            </div>
          </Flex>
        ),
      });
    } catch (err: any) {
      message.error(`全量备份失败: ${err?.message || err}`);
    } finally {
      setFullBackingUp(false);
    }
  }, []);

  useEffect(() => {
    if (!ready || !window.__MCP_API_FETCH__) return;
    let mounted = true;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      try {
        const status = await window.__MCP_API_FETCH__!('/api/cloud-sync/status');
        if (mounted) setCloudSync((previous) =>
          JSON.stringify(previous) === JSON.stringify(status || null) ? previous : (status || null));
      } catch {
        if (mounted) setCloudSync((previous) => previous ? { ...previous, connected: false } : null);
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 30000);
    return () => { mounted = false; window.clearInterval(timer); };
  }, [ready]);

  const loadGlobalStores = useCallback(async () => {
    if (!window.__MCP_API_FETCH__ || storeRefreshInFlightRef.current) return;
    storeRefreshInFlightRef.current = true;
    try {
      const st = await window.__MCP_API_FETCH__('/api/stores');
      if (Array.isArray(st?.stores)) {
        setStores((previous) => JSON.stringify(previous) === JSON.stringify(st.stores) ? previous : st.stores);
        const sid = st.active_store_id || st.stores[0]?.id || 'default';
        if (sid !== activeStoreIdRef.current) {
          activeStoreIdRef.current = sid;
          aiRequestIdRef.current += 1;
          setActiveStoreId(sid);
          setAiModuleContexts({});
          setAiMessages([]);
          setAiInput('');
          setAiLoading(false);
          setStoreVersion((v) => v + 1);
        }
        const signature = JSON.stringify([sid, st.stores]);
        if (signature !== publishedStoreSignatureRef.current) {
          publishedStoreSignatureRef.current = signature;
          setGlobalStoreState({ activeStoreId: sid, stores: st.stores });
        }
      }
    } catch {
      // ignore
    } finally {
      storeRefreshInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadGlobalStores();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [ready, loadGlobalStores]);

  const handleGlobalSwitchStore = useCallback(async (targetId: string) => {
    if (!targetId || targetId === activeStoreId || !window.__MCP_API_FETCH__) return;
    setStoreSwitching(true);
    try {
      const res = await window.__MCP_API_FETCH__('/api/stores/switch', {
        method: 'POST',
        body: JSON.stringify({ store_id: targetId }),
      });
      if (Array.isArray(res?.stores)) setStores(res.stores);
      const nextId = res?.active_store_id || targetId;
      aiRequestIdRef.current += 1;
      setActiveStoreId(nextId);
      setAiModuleContexts({});
      setAiMessages([]);
      setAiInput('');
      setAiLoading(false);
      setGlobalStoreState({ activeStoreId: nextId, stores: res?.stores });
      setStoreVersion((v) => v + 1);
      message.success(`全局已切换到店铺「${res?.active_store?.name || nextId}」，各模块数据已按店铺隔离加载`);
    } catch (err: any) {
      message.error(`切换店铺失败: ${err?.message || err}`);
    } finally {
      setStoreSwitching(false);
    }
  }, [activeStoreId]);

  const handleGlobalCreateStore = useCallback(async () => {
    const sid = newStoreId.trim() || newStoreName.trim();
    if (!sid) {
      message.warning('请输入店铺 ID 或名称');
      return;
    }
    if (!window.__MCP_API_FETCH__) return;
    setStoreSwitching(true);
    try {
      const res = await window.__MCP_API_FETCH__('/api/stores/create', {
        method: 'POST',
        body: JSON.stringify({
          store_id: sid,
          name: newStoreName.trim() || sid,
          marketplace: newStoreMkt,
          copy_from: newStoreCopyFrom || 'default',
        }),
      });
      if (Array.isArray(res?.stores)) setStores(res.stores);
      const nextId = res?.active_store_id || sid;
      aiRequestIdRef.current += 1;
      setActiveStoreId(nextId);
      setAiModuleContexts({});
      setAiMessages([]);
      setAiInput('');
      setAiLoading(false);
      setGlobalStoreState({ activeStoreId: nextId, stores: res?.stores });
      setStoreVersion((v) => v + 1);
      setNewStoreOpen(false);
      setNewStoreId('');
      setNewStoreName('');
      message.success(`已创建并切换到店铺「${res?.active_store?.name || nextId}」`);
    } catch (err: any) {
      message.error(`新增店铺失败: ${err?.message || err}`);
    } finally {
      setStoreSwitching(false);
    }
  }, [newStoreId, newStoreName, newStoreMkt, newStoreCopyFrom]);

  useEffect(() => {
    let mounted = true;
    const mcpApp = new McpApp({ name: 'Discover amzn', version: '2.0.0' }, {});
    mcpAppRef.current = mcpApp;

    window.__MCP_API_FETCH__ = async (path: string, options?: RequestInit & { timeoutMs?: number }) => {
      const method = (options?.method || 'GET').toUpperCase();
      let body: any = undefined;
      if (options?.body && typeof options.body === 'string') {
        try {
          body = JSON.parse(options.body);
        } catch {
          body = options.body;
        }
      } else if (options?.body !== undefined) {
        body = options.body;
      }

      const timeoutMs = Math.max(120000, Number(options?.timeoutMs) || 180000);
      const res: any = await callServerToolQueued(mcpApp, {
        name: 'app_api_request',
        arguments: { method, path, body },
      }, { timeoutMs });
      if (res?.isError) {
        const errText = res?.content?.[0]?.text || 'MCP tool call failed';
        throw new Error(errText);
      }
      if (res?.structuredContent && 'data' in res.structuredContent) {
        return res.structuredContent.data;
      }
      const txt = res?.content?.[0]?.text;
      return txt ? JSON.parse(txt) : {};
    };

    const applyInitialModule = (mod?: string) => {
      if (!mod) return;
      const hit = MODULES.find((m) => m.key === mod);
      if (hit && mounted) {
        setActiveKey(hit.key);
        setMountedKeys((prev) => (prev.includes(hit.key) ? prev : [...prev, hit.key]));
      }
    };

    mcpApp.ontoolinput = ({ arguments: args }: any) => {
      applyInitialModule(args?.module);
    };

    mcpApp.ontoolresult = (result: any) => {
      applyInitialModule(result?.structuredContent?.module);
    };

    mcpApp.onhostcontextchanged = (ctx: any) => {
      if (ctx?.theme) {
        applyDocumentTheme(ctx.theme);
        if (mounted) setIsDark(ctx.theme === 'dark');
      }
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    mcpApp
      .connect()
      .then(() => {
        const ctx: any = mcpApp.getHostContext();
        if (ctx?.theme) {
          applyDocumentTheme(ctx.theme);
          if (mounted) setIsDark(ctx.theme === 'dark');
        }
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        void loadGlobalStores();
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setReady(true);
      });

    return () => {
      mounted = false;
    };
  }, [loadGlobalStores]);

  useEffect(() => {
    const handleAiModuleContext = (event: Event) => {
      const detail = (event as CustomEvent<{
        moduleKey: string;
        context: string;
        sourceLabel?: string;
        hasUploadedData?: boolean;
      }>).detail;
      if (!detail?.moduleKey || !detail.context) return;
      setAiModuleContexts((previous) => ({
        ...previous,
        [detail.moduleKey]: {
          context: detail.context.slice(0, 8000),
          sourceLabel: detail.sourceLabel || '当前模块摘要',
          hasUploadedData: Boolean(detail.hasUploadedData),
          storeId: activeStoreIdRef.current,
        },
      }));
    };
    window.addEventListener('discover-amzn:ai-context', handleAiModuleContext);
    return () => window.removeEventListener('discover-amzn:ai-context', handleAiModuleContext);
  }, []);

  const currentStoreObj = stores.find((s) => s.id === activeStoreId);
  const cloudSyncTarget = cloudSync?.provider === 'google-apps-script' ? 'Google Drive' : '云端';
  const cloudSyncLabel = !cloudSync?.enabled
    ? `${cloudSyncTarget}未配置`
    : !cloudSync.connected
      ? `${cloudSyncTarget}连接中断`
      : cloudSync.conflict_count
        ? `${cloudSyncTarget}冲突 ${cloudSync.conflict_count}`
        : `${cloudSyncTarget}同步正常`;
  const cloudSyncColor = !cloudSync?.enabled ? 'default' : !cloudSync.connected ? 'red' : cloudSync.conflict_count ? 'orange' : 'green';
  const cloudSyncTooltip = !cloudSync?.enabled
    ? '部署云端同步后，在插件根目录 .env 配置服务地址和同步令牌'
    : cloudSync.last_error || (cloudSync.conflict_count
      ? (cloudSync.conflicts || []).slice(0, 3).map((item) => `${item.store}/${item.module}/${item.path}`).join('；')
      : `${cloudSyncTarget} · 最近同步：${cloudSync.last_success || '等待首次同步'}`);
  const driveBackup = cloudSync?.drive_backup;
  const driveBackupLabel = !driveBackup?.enabled
    ? 'Drive备份未配置'
    : driveBackup.last_error
      ? 'Drive备份异常'
      : (driveBackup.pending || 0) > 0
        ? `Drive备份排队 ${driveBackup.pending}`
        : driveBackup.connected
          ? 'Drive备份正常'
          : 'Drive备份已启用';
  const driveBackupColor = !driveBackup?.enabled
    ? 'default'
    : driveBackup.last_error
      ? 'red'
      : (driveBackup.pending || 0) > 0
        ? 'gold'
        : driveBackup.connected
          ? 'green'
          : 'blue';
  const driveBackupTooltip = !driveBackup?.enabled
    ? '尚未配置 Apps Script Drive 备份；运行 cloud/google-apps-script/configure-google-drive.ps1 完成授权'
    : driveBackup.last_error || `否词报告的异步 Drive 快照 · 最近成功：${driveBackup.last_success || '等待首次报告'}`;
  const activeModObj = MODULES.find((m) => m.key === activeKey);
  const moduleAiContext = aiModuleContexts[activeKey];
  const activeAiContext = moduleAiContext?.storeId === activeStoreId ? moduleAiContext : undefined;

  const aiQuickPrompts = activeKey === 'neg'
    ? [
      '读取当前否词规则配置和竞品品牌清单',
      '检查竞品品牌拦截开关与品牌清单是否一致',
      '根据我提供的竞品品牌提出规则修改预览',
    ]
    : activeKey === 'dayparting'
    ? activeAiContext?.hasUploadedData
      ? [
        '对比 CSV 实测表现与当前倍率，找出值得复核的时段',
        '按四个时段比较 ROAS、CVR 和样本量，提出小步调整建议',
        '检查当前档位、折扣和周日系数是否与实测数据冲突',
      ]
      : [
        '审查当前 v33 7×24 倍率矩阵的主要风险',
        '说明六档策略和四个时段的适用条件',
        '告诉我还需要哪些数据才能做实测优化',
      ]
    : [
      `分析当前「${activeModObj?.label || activeKey}」的数据与核心问题`,
      '检查当前店铺配置与规则是否有错误或遗漏',
      '给出下一步可执行的优化行动清单',
    ];

  const sendAiMessage = useCallback(async (overrideText?: string) => {
    const content = (overrideText ?? aiInput).trim();
    if (!content || aiLoading || !window.__MCP_API_FETCH__) return;
    const requestId = ++aiRequestIdRef.current;
    const requestStoreId = activeStoreId;
    const nextMsgs = [...aiMessages, { role: 'user' as const, content }];
    setAiMessages(nextMsgs);
    if (!overrideText) setAiInput('');
    setAiLoading(true);
    try {
      const res = await window.__MCP_API_FETCH__('/api/gemini-chat', {
        method: 'POST',
        body: JSON.stringify({
          module: activeKey,
          moduleLabel: activeModObj?.label || activeKey,
          storeId: activeStoreId,
          storeName: currentStoreObj?.name || activeStoreId,
          marketplace: currentStoreObj?.marketplace || 'US',
          messages: nextMsgs,
          extraContext: activeAiContext?.context || '',
        }),
        timeoutMs: 60000,
      });
      if (res?.error) throw new Error(res.error);
      if (requestId !== aiRequestIdRef.current || requestStoreId !== activeStoreIdRef.current) return;
      setAiMessages((prev) => [
        ...prev,
        { role: 'assistant', content: res?.reply || '（无返回内容）', model: res?.model },
      ]);

      const actionPreview = res?.action_preview;
      if (actionPreview?.preview_id && Array.isArray(actionPreview.diff) && actionPreview.diff.length > 0) {
        const formatValue = (value: unknown) => {
          const text = Array.isArray(value)
            ? (value.length ? value.join('、') : '（空列表）')
            : typeof value === 'boolean'
              ? (value ? '开启' : '关闭')
              : String(value ?? '');
          return text.length > 1800 ? `${text.slice(0, 1800)}…（内容过长，已截断）` : text;
        };
        Modal.confirm({
          title: '确认 Gemini 提议的否词配置变更',
          width: 620,
          okText: '确认并保存',
          cancelText: '取消',
          content: (
            <Flex vertical gap={10} style={{ marginTop: 8, maxHeight: '55vh', overflowY: 'auto' }}>
              <Text type="secondary">
                变更尚未写入。预览 5 分钟内有效；确认后保存到否词规则配置，并立即清除相关匹配缓存。
              </Text>
              {actionPreview.diff.map((item: any) => (
                <div key={item.key} style={{ border: '1px solid var(--neg-border)', borderRadius: 8, padding: 10 }}>
                  <Text strong>{item.label || item.key}</Text>
                  <div style={{ marginTop: 6, overflowWrap: 'anywhere' }}>
                    <Text type="secondary">当前：</Text>{formatValue(item.before)}
                  </div>
                  <div style={{ marginTop: 4, overflowWrap: 'anywhere' }}>
                    <Text type="secondary">修改为：</Text>{formatValue(item.after)}
                  </div>
                </div>
              ))}
              <Text type="secondary">Gemini API Key、Token 和账号凭据不属于可读取或修改的配置。</Text>
            </Flex>
          ),
          onOk: async () => {
            if (requestStoreId !== activeStoreIdRef.current) {
              message.warning('店铺已切换，请回到原店铺重新生成配置预览。');
              throw new Error('店铺已切换');
            }
            try {
              const applied = await window.__MCP_API_FETCH__!('/api/gemini-config/apply', {
                method: 'POST',
                body: JSON.stringify({ preview_id: actionPreview.preview_id }),
              });
              if (applied?.error || applied?.status !== 'ok') throw new Error(applied?.error || '配置保存失败');
              const updatedKeys = Array.isArray(applied.updated) ? applied.updated : [];
              window.dispatchEvent(new CustomEvent('discover-amzn:neg-config-updated', { detail: { updated: updatedKeys } }));
              message.success(`已保存 Gemini 确认的 ${Array.isArray(applied.updated) ? applied.updated.length : 0} 项配置`);
              setAiMessages((prev) => [
                ...prev,
                { role: 'assistant', content: '配置已按你确认的预览保存。后续规则分类会使用新配置；如果修改了竞品品牌清单，当前已导入的数据可点击「重新分类」应用新规则。', model: res?.model },
              ]);
            } catch (err: any) {
              message.error(`配置未保存：${err?.message || err}`);
              throw err;
            }
          },
          onCancel: () => {
            void window.__MCP_API_FETCH__!('/api/gemini-config/cancel', {
              method: 'POST',
              body: JSON.stringify({ preview_id: actionPreview.preview_id }),
            }).catch(() => {});
            setAiMessages((prev) => [
              ...prev,
              { role: 'assistant', content: '已取消这次配置变更，现有设置保持不变。', model: res?.model },
            ]);
          },
        });
      }
    } catch (err: any) {
      if (requestId === aiRequestIdRef.current && requestStoreId === activeStoreIdRef.current) {
        message.error(`Gemini 助手请求失败: ${err?.message || err}`);
      }
    } finally {
      if (requestId === aiRequestIdRef.current) setAiLoading(false);
    }
  }, [activeKey, activeModObj?.label, activeAiContext?.context, activeStoreId, aiInput, aiLoading, aiMessages, currentStoreObj?.marketplace, currentStoreObj?.name]);

  if (!ready || !mcpAppRef.current) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 18,
          background:
            'radial-gradient(circle at 50% 42%, rgba(0, 212, 255, 0.14), transparent 38%), radial-gradient(circle at 20% 80%, rgba(99, 102, 241, 0.16), transparent 42%), #050914',
          fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif',
        }}
      >
        <div style={{ position: 'relative', width: 76, height: 76, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <style>{`@keyframes daSpin { to { transform: rotate(360deg); } }`}</style>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              border: '2px solid rgba(0, 212, 255, 0.14)',
              borderTopColor: '#00d4ff',
              borderRightColor: '#6366f1',
              animation: 'daSpin 1.6s linear infinite',
              boxShadow: '0 0 22px rgba(0, 212, 255, 0.28)',
            }}
          />
          <div
            style={{
              width: 54,
              height: 54,
              borderRadius: 15,
              background: 'linear-gradient(135deg, #00c6ff 0%, #2563eb 52%, #6366f1 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 0 26px rgba(0, 212, 255, 0.45)',
            }}
          >
            <svg viewBox="0 0 64 64" width={34} height={34} style={{ display: 'block' }}>
              <rect x="15" y="11" width="34" height="6.5" rx="3" fill="#ffffff" />
              <rect x="28.5" y="15.5" width="7" height="17.5" rx="3" fill="#ffffff" />
              <rect x="13" y="47" width="7" height="6" rx="2" fill="#fde047" opacity="0.88" />
              <rect x="23" y="44" width="7" height="9" rx="2" fill="#fde047" opacity="0.92" />
              <rect x="33" y="40" width="7" height="13" rx="2" fill="#fde047" opacity="0.96" />
              <rect x="43" y="35" width="7" height="18" rx="2" fill="#fde047" />
              <path d="M13 43.5 L26 40 L36 36 L49.5 29.5" fill="none" stroke="#fef08a" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M44.5 28.5 L50.5 29 L49 35" fill="none" stroke="#fef08a" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </div>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: '#e6f1ff', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
            Discover AMZN
          </div>
          <div style={{ fontSize: 11.5, color: '#38bdf8', marginTop: 6, letterSpacing: '0.16em', textTransform: 'uppercase' }}>
            Initializing Command Deck...
          </div>
        </div>
      </div>
    );
  }

  const groups = ['工作台主页', '广告工具', '经营与选品'];
  const getBadgeStyle = (badge?: string): React.CSSProperties => {
    if (badge === '主') {
      return {
        background: 'rgba(99, 102, 241, 0.2)',
        color: '#a5b4fc',
        border: '1px solid rgba(129, 140, 248, 0.45)',
        boxShadow: '0 0 8px rgba(99, 102, 241, 0.2)',
      };
    }
    if (badge === 'ERP') {
      return {
        background: 'rgba(16, 245, 160, 0.14)',
        color: '#34f5b5',
        border: '1px solid rgba(16, 245, 160, 0.4)',
        boxShadow: '0 0 8px rgba(16, 245, 160, 0.18)',
      };
    }
    return {
      background: 'rgba(0, 212, 255, 0.14)',
      color: '#5ce1ff',
      border: '1px solid rgba(0, 212, 255, 0.4)',
      boxShadow: '0 0 8px rgba(0, 212, 255, 0.18)',
    };
  };

  const globalStyles = `
    :root {
      --da-bg: #050914;
      --da-surface: rgba(10, 18, 36, 0.84);
      --da-surface-solid: #0a1224;
      --da-surface-soft: rgba(15, 29, 56, 0.72);
      --da-border: rgba(56, 189, 248, 0.18);
      --da-border-strong: rgba(0, 212, 255, 0.42);
      --da-cyan: #00d4ff;
      --da-indigo: #6366f1;
      --da-emerald: #10f5a0;
      --da-text: #e6f1ff;
      --da-text-muted: #8ba3c7;
      --da-shadow-sm: 0 4px 18px -6px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(125, 211, 252, 0.08);
      --da-shadow-md: 0 12px 34px -10px rgba(0, 212, 255, 0.16), 0 0 0 1px rgba(56, 189, 248, 0.14);
      --neg-bg: var(--da-bg);
      --neg-surface: var(--da-surface);
      --neg-sub-surface: rgba(12, 24, 48, 0.84);
      --neg-border: var(--da-border);
      --neg-shadow: var(--da-shadow-sm);
      --neg-text: var(--da-text);
      --neg-text-muted: var(--da-text-muted);
      --neg-row-deny: rgba(255, 77, 109, 0.13);
      --neg-row-deny-hover: rgba(255, 77, 109, 0.23);
      --neg-row-keep: rgba(16, 245, 160, 0.08);
      --neg-row-keep-hover: rgba(16, 245, 160, 0.16);
      --neg-row-review: rgba(255, 176, 32, 0.12);
      --neg-row-review-hover: rgba(255, 176, 32, 0.22);
    }
    @keyframes daPulseGlow {
      0%, 100% { opacity: 0.9; box-shadow: 0 0 0 0 rgba(16, 245, 160, 0.45); }
      50% { opacity: 1; box-shadow: 0 0 0 5px rgba(16, 245, 160, 0); }
    }
    @keyframes daScanLine {
      0% { transform: translateX(-100%); }
      100% { transform: translateX(100%); }
    }
    html, body {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif;
      background-color: #050914 !important;
      background-image:
        radial-gradient(circle at 12% 8%, rgba(0, 212, 255, 0.11), transparent 34%),
        radial-gradient(circle at 88% 12%, rgba(99, 102, 241, 0.13), transparent 38%),
        radial-gradient(circle at 50% 95%, rgba(16, 185, 129, 0.07), transparent 40%),
        linear-gradient(rgba(56, 189, 248, 0.04) 1px, transparent 1px),
        linear-gradient(90deg, rgba(56, 189, 248, 0.04) 1px, transparent 1px) !important;
      background-size: 100% 100%, 100% 100%, 100% 100%, 38px 38px, 38px 38px !important;
      background-attachment: fixed !important;
      color: var(--da-text) !important;
      -webkit-font-smoothing: antialiased;
    }
    * {
      scrollbar-width: thin;
      scrollbar-color: rgba(0, 212, 255, 0.32) rgba(10, 18, 36, 0.4);
    }
    *::-webkit-scrollbar { width: 6px; height: 6px; }
    *::-webkit-scrollbar-track { background: rgba(10, 18, 36, 0.35); }
    *::-webkit-scrollbar-thumb {
      background: linear-gradient(180deg, rgba(0, 212, 255, 0.45), rgba(99, 102, 241, 0.45));
      border-radius: 999px;
    }
    *::-webkit-scrollbar-thumb:hover {
      background: linear-gradient(180deg, rgba(0, 212, 255, 0.8), rgba(99, 102, 241, 0.8));
    }

    /* ===== 指挥栏导航 ===== */
    .da-nav-btn {
      position: relative;
      width: 100%;
      display: flex;
      align-items: center;
      border: 1px solid transparent;
      border-radius: 9px;
      cursor: pointer;
      background: transparent;
      color: #9bb2d4;
      font-weight: 500;
      font-size: 12.8px;
      transition: all 0.18s ease;
      text-align: left;
    }
    .da-nav-btn:hover {
      background: rgba(0, 212, 255, 0.08);
      border-color: rgba(56, 189, 248, 0.22);
      color: #e6f1ff;
    }
    .da-nav-btn.active {
      background: linear-gradient(90deg, rgba(0, 212, 255, 0.18) 0%, rgba(99, 102, 241, 0.14) 100%);
      color: #6ce5ff;
      border-color: rgba(0, 212, 255, 0.42);
      font-weight: 600;
      box-shadow: 0 0 18px -6px rgba(0, 212, 255, 0.45), inset 0 1px 0 rgba(125, 211, 252, 0.18);
    }
    .da-nav-btn.active::before {
      content: '';
      position: absolute;
      left: -1px;
      top: 6px;
      bottom: 6px;
      width: 3px;
      border-radius: 0 3px 3px 0;
      background: linear-gradient(180deg, #00d4ff 0%, #6366f1 100%);
      box-shadow: 0 0 10px rgba(0, 212, 255, 0.8);
    }

    /* ===== 顶部 HUD 状态栏 ===== */
    .da-topbar {
      position: sticky;
      top: 0;
      z-index: 15;
      height: 48px;
      padding: 0 18px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: rgba(7, 13, 28, 0.86);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border-bottom: 1px solid rgba(56, 189, 248, 0.22);
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.42);
      overflow: hidden;
    }
    .da-topbar::after {
      content: '';
      position: absolute;
      bottom: 0;
      left: 0;
      right: 0;
      height: 1px;
      background: linear-gradient(90deg, transparent, rgba(0, 212, 255, 0.75), rgba(99, 102, 241, 0.65), transparent);
      animation: daScanLine 6.5s linear infinite;
      pointer-events: none;
    }
    .da-status-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      display: inline-block;
      flex-shrink: 0;
    }
    .da-status-dot.live {
      background: #10f5a0;
      animation: daPulseGlow 2.2s ease-in-out infinite;
    }
    .da-store-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 3px 11px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 600;
      background: rgba(12, 24, 48, 0.88);
      border: 1px solid rgba(0, 212, 255, 0.34);
      color: #e6f1ff;
      box-shadow: 0 0 12px -4px rgba(0, 212, 255, 0.3);
    }
    .da-sync-chip {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 5px 9px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 500;
      background: rgba(12, 24, 48, 0.72);
      border: 1px solid rgba(56, 189, 248, 0.2);
      color: #a9c0e0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .da-hud-label {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #38bdf8;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .da-hud-label::before {
      content: '';
      width: 5px;
      height: 5px;
      background: #00d4ff;
      transform: rotate(45deg);
      box-shadow: 0 0 6px #00d4ff;
      display: inline-block;
    }

    /* ===== 全站 Ant Design 组件 NeonBlade × shadcn-admin 融合重构 ===== */
    .ant-card {
      position: relative;
      background:
        linear-gradient(rgba(0, 240, 255, 0.55), rgba(0, 240, 255, 0.55)) top left / 10px 1.5px no-repeat,
        linear-gradient(rgba(0, 240, 255, 0.55), rgba(0, 240, 255, 0.55)) top left / 1.5px 10px no-repeat,
        linear-gradient(rgba(124, 58, 237, 0.5), rgba(124, 58, 237, 0.5)) bottom right / 10px 1.5px no-repeat,
        linear-gradient(rgba(124, 58, 237, 0.5), rgba(124, 58, 237, 0.5)) bottom right / 1.5px 10px no-repeat,
        linear-gradient(155deg, rgba(10, 18, 34, 0.88) 0%, rgba(7, 13, 26, 0.92) 100%) !important;
      border: 1px solid rgba(148, 163, 184, 0.18) !important;
      border-radius: 10px !important;
      box-shadow: 0 8px 26px -14px rgba(0, 0, 0, 0.8), inset 0 1px 0 rgba(148, 163, 184, 0.08) !important;
      backdrop-filter: blur(12px);
      transition: border-color 0.2s ease, box-shadow 0.2s ease !important;
    }
    .ant-card:hover {
      border-color: rgba(0, 240, 255, 0.36) !important;
      box-shadow: 0 10px 30px -12px rgba(0, 240, 255, 0.2), inset 0 1px 0 rgba(125, 211, 252, 0.16) !important;
    }
    .ant-card .ant-card-head {
      border-bottom: 1px solid rgba(56, 189, 248, 0.16) !important;
      color: #e6f1ff !important;
    }
    .ant-statistic-content {
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.02em;
    }
    .ant-table-wrapper .ant-table {
      background: rgba(8, 15, 30, 0.8) !important;
      border: 1px solid rgba(56, 189, 248, 0.18);
      border-radius: 10px !important;
      font-variant-numeric: tabular-nums;
      overflow: hidden;
    }
    .ant-table-wrapper .ant-table-thead > tr > th {
      background: linear-gradient(180deg, rgba(16, 33, 66, 0.96) 0%, rgba(11, 23, 48, 0.96) 100%) !important;
      color: #7dd3fc !important;
      border-bottom: 1px solid rgba(0, 212, 255, 0.3) !important;
      font-weight: 600 !important;
      font-size: 12px !important;
      letter-spacing: 0.02em;
    }
    .ant-table-wrapper .ant-table-tbody > tr > td {
      border-bottom: 1px solid rgba(56, 189, 248, 0.1) !important;
      color: #dbeafe;
    }
    .ant-table-wrapper .ant-table-tbody > tr:hover > td {
      background: rgba(0, 212, 255, 0.09) !important;
    }
    .ant-table-wrapper .ant-table-cell-fix-left,
    .ant-table-wrapper .ant-table-cell-fix-right {
      background: rgba(10, 19, 38, 0.96) !important;
    }
    .ant-tabs .ant-tabs-nav::before {
      border-bottom: 1px solid rgba(56, 189, 248, 0.18) !important;
    }
    .ant-tabs .ant-tabs-tab {
      color: #8ba3c7 !important;
      font-weight: 500;
      transition: color 0.18s ease;
    }
    .ant-tabs .ant-tabs-tab:hover {
      color: #7dd3fc !important;
    }
    .ant-tabs .ant-tabs-tab-active .ant-tabs-tab-btn {
      color: #00d4ff !important;
      text-shadow: 0 0 12px rgba(0, 212, 255, 0.45);
      font-weight: 600;
    }
    .ant-tabs .ant-tabs-ink-bar {
      background: linear-gradient(90deg, #00d4ff, #6366f1) !important;
      height: 2.5px !important;
      box-shadow: 0 0 10px rgba(0, 212, 255, 0.75);
    }
    .ant-btn-primary:not(.ant-btn-background-ghost):not(:disabled) {
      background: linear-gradient(135deg, #00e5ff 0%, #2563eb 50%, #7c3aed 100%) !important;
      border: 1px solid rgba(0, 240, 255, 0.48) !important;
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
      color: #ffffff !important;
      box-shadow: 0 0 18px -3px rgba(0, 240, 255, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.28) !important;
    }
    .ant-btn-primary:not(.ant-btn-background-ghost):not(:disabled):hover {
      filter: brightness(1.12);
      box-shadow: 0 0 24px -2px rgba(0, 240, 255, 0.7) !important;
    }
    .ant-btn-default:not(:disabled) {
      background: rgba(12, 24, 48, 0.78) !important;
      border-color: rgba(56, 189, 248, 0.28) !important;
      color: #d6e6ff !important;
    }
    .ant-btn-default:not(:disabled):hover {
      background: rgba(0, 212, 255, 0.12) !important;
      border-color: rgba(0, 212, 255, 0.62) !important;
      color: #7dd3fc !important;
    }
    .ant-input,
    .ant-input-affix-wrapper,
    .ant-input-number,
    .ant-select-selector,
    .ant-picker {
      background: rgba(8, 17, 36, 0.85) !important;
      border-color: rgba(56, 189, 248, 0.24) !important;
      color: #e6f1ff !important;
    }
    .ant-input:focus,
    .ant-input-affix-wrapper-focused,
    .ant-select-focused .ant-select-selector {
      border-color: #00d4ff !important;
      box-shadow: 0 0 0 2px rgba(0, 212, 255, 0.18) !important;
    }
    .ant-modal .ant-modal-content,
    .ant-drawer .ant-drawer-content {
      background: linear-gradient(160deg, rgba(10, 19, 38, 0.96) 0%, rgba(7, 13, 28, 0.98) 100%) !important;
      border: 1px solid rgba(0, 212, 255, 0.32) !important;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.75), 0 0 30px -10px rgba(0, 212, 255, 0.28) !important;
      backdrop-filter: blur(18px);
    }
    .ant-modal .ant-modal-header,
    .ant-drawer .ant-drawer-header {
      background: transparent !important;
      border-bottom: 1px solid rgba(56, 189, 248, 0.2) !important;
    }
    .ant-alert {
      background: rgba(12, 28, 56, 0.7) !important;
      border-color: rgba(0, 212, 255, 0.28) !important;
      border-radius: 10px !important;
    }
    .ant-tag {
      border-radius: 6px;
      font-weight: 500;
    }
    .ant-select-dropdown,
    .ant-dropdown .ant-dropdown-menu,
    .ant-popover .ant-popover-inner {
      background: rgba(10, 19, 38, 0.96) !important;
      border: 1px solid rgba(56, 189, 248, 0.28) !important;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65) !important;
    }
    .ant-pagination .ant-pagination-item-active {
      background: rgba(0, 212, 255, 0.16) !important;
      border-color: #00d4ff !important;
    }
    .ant-pagination .ant-pagination-item-active a {
      color: #00d4ff !important;
    }
    .ant-empty-description {
      color: #6b87ae !important;
    }
    .ant-divider {
      border-color: rgba(56, 189, 248, 0.16) !important;
    }
    .ant-segmented {
      background: rgba(8, 17, 36, 0.85) !important;
      border: 1px solid rgba(56, 189, 248, 0.2);
    }
    .ant-segmented .ant-segmented-item-selected {
      background: linear-gradient(135deg, rgba(0, 212, 255, 0.25), rgba(99, 102, 241, 0.25)) !important;
      color: #6ce5ff !important;
    }
    /* 消除旧组件内联纯白背景块 */
    main div[style*="background: rgb(255, 255, 255)"],
    main div[style*="background:#fff"],
    main div[style*="background: #fff"],
    main div[style*="background:#ffffff"],
    main div[style*="background: #ffffff"],
    main div[style*="background:#f8fafc"],
    main div[style*="background: #f8fafc"] {
      background: rgba(11, 22, 44, 0.82) !important;
      border-color: rgba(56, 189, 248, 0.2) !important;
      color: #e6f1ff !important;
    }
  `;

  return (
    <ErrorBoundary>
      <style>{globalStyles}</style>
      <ConfigProvider
        theme={{
          algorithm: antdTheme.darkAlgorithm,
          token: {
            colorPrimary: '#00d4ff',
            colorInfo: '#38bdf8',
            colorSuccess: '#10f5a0',
            colorWarning: '#ffb020',
            colorError: '#ff4d6d',
            colorBgLayout: '#050914',
            colorBgContainer: '#0a1224',
            colorBgElevated: '#0f1d38',
            colorBorder: 'rgba(56, 189, 248, 0.22)',
            colorBorderSecondary: 'rgba(56, 189, 248, 0.14)',
            colorText: '#e6f1ff',
            colorTextSecondary: '#8ba3c7',
            colorTextHeading: '#f0f7ff',
            borderRadius: 8,
            borderRadiusLG: 12,
            fontSize: 13,
            controlHeightSM: 28,
            fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif',
          },
          components: {
            Table: {
              cellPaddingBlockSM: 8,
              cellPaddingInlineSM: 11,
              headerBg: '#0f2042',
              headerColor: '#7dd3fc',
              rowHoverBg: 'rgba(0, 212, 255, 0.08)',
              borderColor: 'rgba(56, 189, 248, 0.12)',
            },
            Card: {
              paddingLG: 16,
              borderRadiusLG: 12,
            },
            Button: {
              fontWeight: 600,
              borderRadius: 8,
            },
            Modal: {
              borderRadiusLG: 14,
            },
          },
        }}
      >
        <div style={{ display: 'flex', minHeight: '100vh', width: '100%', background: 'transparent' }}>
          {/* 左侧集成指挥栏 */}
          <aside
            style={{
              width: collapsed ? 64 : 232,
              flexShrink: 0,
              background: 'linear-gradient(180deg, rgba(7, 14, 30, 0.92) 0%, rgba(5, 10, 22, 0.94) 100%)',
              borderRight: '1px solid rgba(56, 189, 248, 0.22)',
              display: 'flex',
              flexDirection: 'column',
              transition: 'width 0.22s cubic-bezier(0.22, 1, 0.36, 1)',
              position: 'sticky',
              top: 0,
              height: '100vh',
              overflowY: 'auto',
              zIndex: 20,
              backdropFilter: 'blur(16px)',
              boxShadow: '4px 0 28px rgba(0, 0, 0, 0.55)',
            }}
          >
            {/* 品牌头 */}
            <Flex
              align="center"
              justify={collapsed ? 'center' : 'space-between'}
              style={{
                height: 56,
                padding: collapsed ? '0 8px' : '0 14px',
                borderBottom: '1px solid var(--da-border)',
                flexShrink: 0,
              }}
            >
              {!collapsed && (
                <Flex align="center" gap={10}>
                  <svg viewBox="0 0 64 64" width={30} height={30} style={{ flexShrink: 0, display: 'block', filter: 'drop-shadow(0 4px 8px rgba(37,99,235,0.28))' }}>
                    <defs>
                      <linearGradient id="brandBgGrad" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stopColor="#2563eb" />
                        <stop offset="100%" stopColor="#4f46e5" />
                      </linearGradient>
                    </defs>
                    <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#brandBgGrad)" />
                    <rect x="15" y="11" width="34" height="6.5" rx="3" fill="#ffffff" />
                    <rect x="28.5" y="15.5" width="7" height="17.5" rx="3" fill="#ffffff" />
                    <rect x="13" y="47" width="7" height="6" rx="2" fill="#fde047" opacity="0.88" />
                    <rect x="23" y="44" width="7" height="9" rx="2" fill="#fde047" opacity="0.92" />
                    <rect x="33" y="40" width="7" height="13" rx="2" fill="#fde047" opacity="0.96" />
                    <rect x="43" y="35" width="7" height="18" rx="2" fill="#fde047" />
                    <path d="M13 43.5 L26 40 L36 36 L49.5 29.5" fill="none" stroke="#fef08a" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M44.5 28.5 L50.5 29 L49 35" fill="none" stroke="#fef08a" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <div>
                    <Text strong style={{ fontSize: 14, display: 'block', lineHeight: 1.2, letterSpacing: '-0.02em', color: 'var(--da-text)' }}>
                      Discover amzn
                    </Text>
                    <Text style={{ fontSize: 10.5, color: 'var(--da-text-muted)', display: 'block', marginTop: 1 }}>
                      全能运营工作台 · Pro
                    </Text>
                  </div>
                </Flex>
              )}
              <Tooltip title={collapsed ? '展开侧边栏' : '收起侧边栏'} placement="right">
                <Button
                  type="text"
                  size="small"
                  icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                  onClick={() => setCollapsed((c) => !c)}
                  style={{ color: 'var(--da-text-muted)' }}
                />
              </Tooltip>
            </Flex>

            {/* 全局店铺切换区 */}
            <div
              style={{
                padding: collapsed ? '10px 8px' : '12px 12px 10px',
                borderBottom: '1px solid rgba(56, 189, 248, 0.16)',
                background: 'rgba(10, 20, 42, 0.55)',
              }}
            >
              {collapsed ? (
                <Tooltip title={`当前店铺: ${currentStoreObj?.name || activeStoreId} [${currentStoreObj?.marketplace || 'US'}]`} placement="right">
                  <Button
                    size="small"
                    type="text"
                    icon={<ShopOutlined style={{ color: '#2563eb' }} />}
                    style={{ width: '100%' }}
                    onClick={() => setCollapsed(false)}
                  />
                </Tooltip>
              ) : (
                <Flex vertical gap={7}>
                  <Flex align="center" justify="space-between">
                    <Space size={5}>
                      <ShopOutlined style={{ color: '#2563eb', fontSize: 12 }} />
                      <Text style={{ fontSize: 11, fontWeight: 600, color: 'var(--da-text-muted)', letterSpacing: '0.02em' }}>
                        当前店铺 · 数据隔离
                      </Text>
                    </Space>
                    <Button
                      size="small"
                      type="link"
                      style={{ padding: 0, height: 'auto', fontSize: 11, fontWeight: 600 }}
                      icon={<PlusOutlined />}
                      onClick={() => {
                        setNewStoreCopyFrom(activeStoreId || 'default');
                        setNewStoreOpen(true);
                      }}
                    >
                      新增
                    </Button>
                  </Flex>
                  <Select
                    size="small"
                    style={{ width: '100%' }}
                    loading={storeSwitching}
                    value={activeStoreId}
                    onChange={(val) => { void handleGlobalSwitchStore(val); }}
                    options={stores.map((s) => ({
                      value: s.id,
                      label: `${s.name} [${s.marketplace}]`,
                    }))}
                  />
                </Flex>
              )}
            </div>

            {/* 菜单列表 */}
            <div style={{ flex: 1, padding: collapsed ? '10px 8px' : '12px 10px', overflowY: 'auto' }}>
              {groups.map((grp) => {
                const items = MODULES.filter((m) => m.group === grp);
                return (
                  <div key={grp} style={{ marginBottom: 16 }}>
                    {!collapsed && (
                      <div style={{ padding: '0 8px', marginBottom: 7 }}>
                        <span className="da-hud-label">{grp}</span>
                      </div>
                    )}
                    <Flex vertical gap={2}>
                      {items.map((item) => {
                        const isActive = activeKey === item.key;
                        const btn = (
                          <button
                            key={item.key}
                            type="button"
                            className={`da-nav-btn${isActive ? ' active' : ''}`}
                            onClick={() => selectModule(item.key)}
                            style={{
                              justifyContent: collapsed ? 'center' : 'space-between',
                              gap: 8,
                              padding: collapsed ? '9px 0' : '8px 10px',
                            }}
                          >
                            <Flex align="center" gap={9} style={{ minWidth: 0 }}>
                              <span
                                style={{
                                  fontSize: 15,
                                  display: 'inline-flex',
                                  opacity: isActive ? 1 : 0.78,
                                }}
                              >
                                {item.icon}
                              </span>
                              {!collapsed && (
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {item.label}
                                </span>
                              )}
                            </Flex>
                            {!collapsed && item.badge && (
                              <span
                                style={{
                                  ...getBadgeStyle(item.badge),
                                  fontSize: 10,
                                  fontWeight: 600,
                                  lineHeight: '16px',
                                  padding: '0 6px',
                                  borderRadius: 999,
                                  flexShrink: 0,
                                }}
                              >
                                {item.badge}
                              </span>
                            )}
                          </button>
                        );
                        return collapsed ? (
                          <Tooltip key={item.key} title={item.label} placement="right">
                            {btn}
                          </Tooltip>
                        ) : (
                          btn
                        );
                      })}
                    </Flex>
                  </div>
                );
              })}
            </div>

            {/* 底部助手、云同步状态与操作按钮 */}
            <Flex
              vertical
              gap={7}
              style={{
                padding: collapsed ? '10px 8px' : '12px 12px',
                borderTop: '1px solid rgba(56, 189, 248, 0.18)',
                background: 'rgba(7, 14, 30, 0.72)',
                flexShrink: 0,
              }}
            >
              {!collapsed && (
                <Flex vertical gap={5}>
                  <Tooltip title={cloudSyncTooltip} placement="right">
                    <div className="da-sync-chip">
                      <span
                        className="da-status-dot"
                        style={{
                          background: cloudSyncColor === 'green' ? '#10b981' : cloudSyncColor === 'orange' ? '#f59e0b' : '#94a3b8',
                          boxShadow: cloudSyncColor === 'green' ? '0 0 0 3px rgba(16,185,129,0.18)' : 'none',
                        }}
                      />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{cloudSyncLabel}</span>
                    </div>
                  </Tooltip>
                  <Tooltip title={driveBackupTooltip} placement="right">
                    <div className="da-sync-chip">
                      <span
                        className="da-status-dot"
                        style={{
                          background: driveBackupColor === 'green' ? '#10b981' : driveBackupColor === 'orange' ? '#f59e0b' : '#94a3b8',
                          boxShadow: driveBackupColor === 'green' ? '0 0 0 3px rgba(16,185,129,0.18)' : 'none',
                        }}
                      />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{driveBackupLabel}</span>
                    </div>
                  </Tooltip>
                </Flex>
              )}
              {collapsed ? (
                <>
                  <Tooltip title={`云同步: ${cloudSyncLabel}`} placement="right">
                    <div style={{ display: 'flex', justifyContent: 'center', padding: '2px 0' }}>
                      <span
                        className="da-status-dot"
                        style={{ background: cloudSyncColor === 'green' ? '#10b981' : cloudSyncColor === 'orange' ? '#f59e0b' : '#94a3b8' }}
                      />
                    </div>
                  </Tooltip>
                  <Tooltip title="Gemini AI 助手（分析/检查）" placement="right">
                    <Button
                      size="small"
                      type="primary"
                      icon={<RobotOutlined />}
                      style={{ width: '100%', background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)', border: 'none' }}
                      onClick={() => setAiDrawerOpen(true)}
                    />
                  </Tooltip>
                  <Tooltip title="立即同步业务数据并生成 ZIP 快照" placement="right">
                    <Button
                      size="small"
                      loading={fullBackingUp}
                      icon={<CloudUploadOutlined />}
                      style={{ width: '100%' }}
                      onClick={() => { void handleFullBackup(); }}
                    />
                  </Tooltip>
                  <Tooltip title="重启工作台后端与子插件" placement="right">
                    <Button
                      size="small"
                      loading={restartingServices}
                      icon={<ReloadOutlined />}
                      style={{ width: '100%' }}
                      onClick={() => { void handleRestartServices(); }}
                    />
                  </Tooltip>
                </>
              ) : (
                <>
                  <Button
                    size="small"
                    type="primary"
                    block
                    icon={<RobotOutlined />}
                    onClick={() => setAiDrawerOpen(true)}
                    style={{
                      background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
                      border: 'none',
                      boxShadow: '0 4px 10px -2px rgba(37, 99, 235, 0.35)',
                    }}
                  >
                    Gemini AI 助手
                  </Button>
                  <Flex gap={6}>
                    <Button
                      size="small"
                      loading={fullBackingUp}
                      icon={<CloudUploadOutlined />}
                      onClick={() => { void handleFullBackup(); }}
                      style={{ flex: 1, fontSize: 12 }}
                    >
                      同步备份
                    </Button>
                    <Button
                      size="small"
                      loading={restartingServices}
                      icon={<ReloadOutlined />}
                      onClick={() => { void handleRestartServices(); }}
                      style={{ flex: 1, fontSize: 12 }}
                    >
                      重启服务
                    </Button>
                  </Flex>
                </>
              )}
            </Flex>
          </aside>

          {/* 右侧主内容区 */}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflowX: 'hidden' }}>
            {/* 顶部毛玻璃上下文导航栏 */}
            <header className="da-topbar">
              <Flex align="center" gap={8} style={{ minWidth: 0 }}>
                <Text style={{ fontSize: 12, color: 'var(--da-text-muted)', whiteSpace: 'nowrap' }}>
                  {activeModObj?.group || '工作台'}
                </Text>
                <span style={{ color: 'var(--da-border-strong)', fontSize: 12 }}>/</span>
                <Flex align="center" gap={6} style={{ minWidth: 0 }}>
                  <span style={{ color: '#00d4ff', fontSize: 14, display: 'inline-flex', filter: 'drop-shadow(0 0 6px rgba(0,212,255,0.6))' }}>
                    {activeModObj?.icon}
                  </span>
                  <Text strong style={{ fontSize: 13.5, color: 'var(--da-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {activeModObj?.label || 'Discover amzn'}
                  </Text>
                  {activeModObj?.badge && (
                    <span
                      style={{
                        ...getBadgeStyle(activeModObj.badge),
                        fontSize: 10,
                        fontWeight: 600,
                        lineHeight: '16px',
                        padding: '0 6px',
                        borderRadius: 999,
                      }}
                    >
                      {activeModObj.badge}
                    </span>
                  )}
                </Flex>
              </Flex>
              <Flex align="center" gap={8} style={{ flexShrink: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 700, letterSpacing: '0.1em', color: '#00ffa3', fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, ui-monospace, monospace' }}>
                  <span className="da-status-dot live" />
                  SYS // ONLINE
                </span>
                <span className="da-store-pill">
                  <span className="da-status-dot" style={{ background: '#00d4ff', boxShadow: '0 0 8px #00d4ff' }} />
                  <span>{currentStoreObj?.name || activeStoreId}</span>
                  <span style={{ color: '#7dd3fc', fontWeight: 500 }}>
                    {currentStoreObj?.marketplace || 'US'}
                  </span>
                </span>
                <Tooltip title="打开 Gemini AI 助手">
                  <Button
                    size="small"
                    type="text"
                    icon={<RobotOutlined style={{ color: '#2563eb' }} />}
                    onClick={() => setAiDrawerOpen(true)}
                  />
                </Tooltip>
                <Tooltip title="重启工作台后端与子插件">
                  <Button
                    size="small"
                    type="text"
                    loading={restartingServices}
                    icon={<ReloadOutlined />}
                    onClick={() => { void handleRestartServices(); }}
                  />
                </Tooltip>
              </Flex>
            </header>

            <main style={{ flex: 1, minWidth: 0, padding: '14px 18px', overflowX: 'hidden' }}>
            {MODULES.filter((m) => mountedKeys.includes(m.key)).map((mod) => {
              const visible = activeKey === mod.key;
              if (mod.key === 'neg') {
                return (
                  <div key={`${mod.key}-${storeVersion}`} style={{ display: visible ? 'block' : 'none' }}>
                    <NegKeywordTool
                      mcpApp={mcpAppRef.current}
                      storeId={activeStoreId}
                      marketplace={currentStoreObj?.marketplace || 'US'}
                    />
                  </div>
                );
              }
              if (mod.key === 'dayparting') {
                return (
                  <div key={`${mod.key}-${storeVersion}`} style={{ display: visible ? 'block' : 'none' }}>
                    <DaypartingV33Panel />
                  </div>
                );
              }
              if (mod.key === 'roas') {
                return (
                  <div key={`${mod.key}-${storeVersion}`} style={{ display: visible ? 'block' : 'none' }}>
                    <RoasMerge />
                  </div>
                );
              }
              if (mod.key === 'aba-rank') {
                return (
                  <div key={mod.key} style={{ display: visible ? 'block' : 'none' }}>
                    <AbaRankPanel />
                  </div>
                );
              }
              if (mod.key === 'bsr-monitor') {
                return (
                  <div key={mod.key} style={{ display: visible ? 'block' : 'none' }}>
                    <BsrMonitorPanel />
                  </div>
                );
              }
              if (mod.key === 'competitor-monitor') {
                return (
                  <div key={`${mod.key}-${storeVersion}`} style={{ display: visible ? 'block' : 'none' }}>
                    <CompetitorMonitorPanel />
                  </div>
                );
              }
              if (mod.key === 'erp-cockpit') {
                return (
                  <div key={`${mod.key}-${storeVersion}`} style={{ display: visible ? 'block' : 'none' }}>
                    <ErpCockpitPanel
                      mcpApp={mcpAppRef.current}
                      storeId={activeStoreId}
                      storeName={currentStoreObj?.name || activeStoreId}
                      isDark={isDark}
                      onNavigateModule={(key) => {
                        const target = key as ModuleKey;
                        setActiveKey(target);
                        setMountedKeys((prev) => (prev.includes(target) ? prev : [...prev, target]));
                      }}
                    />
                  </div>
                );
              }
              if (mod.key === 'review-audit') {
                return (
                  <div key={`${mod.key}-${storeVersion}`} style={{ display: visible ? 'block' : 'none' }}>
                    <ReviewAuditPanel
                      storeId={activeStoreId}
                      storeName={currentStoreObj?.name || activeStoreId}
                    />
                  </div>
                );
              }
              // Keep the host instance stable so inactive modules do not reopen MCP sessions on store changes.
              return (
                <div key={mod.key} style={{ display: visible ? 'block' : 'none' }}>
                  <SubPluginHost
                    pluginId={mod.subPluginId!}
                    storeId={activeStoreId}
                    title={mod.label}
                    mcpApp={mcpAppRef.current}
                    isDark={isDark}
                    active={visible}
                  />
                </div>
              );
            })}
            </main>
          </div>
        </div>

        {/* 全局新增店铺弹窗 */}
        <Modal
          title="新增店铺（全平台数据独立隔离）"
          open={newStoreOpen}
          onCancel={() => setNewStoreOpen(false)}
          onOk={() => { void handleGlobalCreateStore(); }}
          confirmLoading={storeSwitching}
          okText="创建并切换"
          cancelText="取消"
        >
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <div>
              <Text style={{ display: 'block', marginBottom: 4 }}>店铺标识 ID（英文/数字/短横线，用于分类目录命名）：</Text>
              <Input
                placeholder="例如：suanpot-uk 或 shop-de"
                value={newStoreId}
                onChange={(e) => setNewStoreId(e.target.value)}
              />
            </div>
            <div>
              <Text style={{ display: 'block', marginBottom: 4 }}>店铺显示名称：</Text>
              <Input
                placeholder="例如：Suanpot 英国站"
                value={newStoreName}
                onChange={(e) => setNewStoreName(e.target.value)}
              />
            </div>
            <div>
              <Text style={{ display: 'block', marginBottom: 4 }}>所属站点：</Text>
              <Select
                style={{ width: '100%' }}
                value={newStoreMkt}
                onChange={setNewStoreMkt}
                options={['US', 'CA', 'UK', 'DE', 'FR', 'IT', 'ES', 'JP', 'AU'].map((m) => ({ value: m, label: m }))}
              />
            </div>
            <div>
              <Text style={{ display: 'block', marginBottom: 4 }}>初始化否词规则来源（复制现有店铺作为起点）：</Text>
              <Select
                style={{ width: '100%' }}
                value={newStoreCopyFrom}
                onChange={setNewStoreCopyFrom}
                options={stores.map((s) => ({ value: s.id, label: `${s.name} (${s.id})` }))}
              />
            </div>
          </Space>
        </Modal>

        {/* 全局 Gemini AI 对话框（全模块通用：分析、检查与问答） */}
        <Drawer
          title={
            <Flex align="center" justify="space-between" style={{ width: '100%' }}>
              <Space size={6}>
                <RobotOutlined style={{ color: '#2563eb' }} />
                <span>Gemini AI 助手</span>
                <Tag color="blue" style={{ margin: 0 }}>{activeModObj?.label || activeKey}</Tag>
                <Tag color="geekblue" style={{ margin: 0 }}>{currentStoreObj?.name || activeStoreId}</Tag>
              </Space>
              <Button
                size="small"
                type="text"
                icon={<ClearOutlined />}
                onClick={() => setAiMessages([])}
                disabled={aiMessages.length === 0}
              >
                清空
              </Button>
            </Flex>
          }
          placement="right"
          width={460}
          mask={false}
          open={aiDrawerOpen}
          onClose={() => setAiDrawerOpen(false)}
          styles={{ body: { display: 'flex', flexDirection: 'column', padding: 12, gap: 10 } }}
        >
          <Flex gap={6} wrap="wrap">
            {aiQuickPrompts.map((q) => (
              <Button
                key={q}
                size="small"
                style={{ fontSize: 11 }}
                disabled={aiLoading}
                onClick={() => { void sendAiMessage(q); }}
              >
                {q}
              </Button>
            ))}
          </Flex>

          <Flex align="center" gap={6} wrap="wrap">
            <Text type="secondary" style={{ fontSize: 11 }}>
              否词助手可读取安全规则配置；修改建议会先展示新旧值，确认后才保存。API Key、Token 等凭据不会发送给 Gemini。
              分时 CSV 只发送本地汇总指标，不发送原始行。
            </Text>
            {activeKey === 'dayparting' && (
              <Tag color={activeAiContext?.hasUploadedData ? 'green' : 'default'} style={{ margin: 0 }}>
                {activeAiContext?.hasUploadedData ? `实测摘要：${activeAiContext.sourceLabel}` : '尚无分时 CSV 实测摘要'}
              </Tag>
            )}
          </Flex>

          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              border: '1px solid var(--neg-border)',
              borderRadius: 8,
              padding: 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              background: isDark ? '#141414' : '#fafafa',
            }}
          >
            {aiMessages.length === 0 ? (
              <Text type="secondary" style={{ fontSize: 12 }}>
                当前会话关联模块「{activeModObj?.label}」和店铺「{currentStoreObj?.name || activeStoreId}」。你可以直接提问、粘贴数据/搜索词；分时 CSV 会先在本地汇总，再把小时和时段指标交给 Gemini 分析。
              </Text>
            ) : (
              aiMessages.map((m, idx) => (
                <div
                  key={idx}
                  style={{
                    alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                    maxWidth: '90%',
                    padding: '8px 10px',
                    borderRadius: 8,
                    fontSize: 13,
                    whiteSpace: 'pre-wrap',
                    lineHeight: 1.55,
                    background: m.role === 'user'
                      ? '#2563eb'
                      : (isDark ? '#1f2937' : '#ffffff'),
                    color: m.role === 'user' ? '#ffffff' : 'inherit',
                    border: m.role === 'user' ? 'none' : '1px solid var(--neg-border)',
                  }}
                >
                  {m.content}
                </div>
              ))
            )}
            {aiLoading && (
              <Text type="secondary" style={{ fontSize: 12 }}>Gemini 正在分析中...</Text>
            )}
          </div>

          <Flex gap={8} align="flex-end">
            <Input.TextArea
              value={aiInput}
              onChange={(e) => setAiInput(e.target.value)}
              placeholder="输入要分析、检查的问题，或粘贴搜索词/数据（Enter 发送，Shift+Enter 换行）"
              autoSize={{ minRows: 2, maxRows: 5 }}
              onPressEnter={(e) => {
                if (!e.shiftKey) {
                  e.preventDefault();
                  void sendAiMessage();
                }
              }}
            />
            <Button
              type="primary"
              icon={<SendOutlined />}
              loading={aiLoading}
              onClick={() => { void sendAiMessage(); }}
            >
              发送
            </Button>
          </Flex>
        </Drawer>
      </ConfigProvider>
    </ErrorBoundary>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<RootApp />);
}
