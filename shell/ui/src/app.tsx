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
        void refreshStores();
        void refreshCloudStatus();
        message.success(`工作台服务已重启（已重载 ${Array.isArray(res.reloadedModules) ? res.reloadedModules.length : 0} 个后端模块）`);
      } else {
        message.error(res?.error || '重启服务失败');
      }
    } catch (err: any) {
      message.error(`重启服务失败: ${err?.message || err}`);
    } finally {
      setRestartingServices(false);
    }
  }, [refreshCloudStatus, refreshStores]);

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
    return <div style={{ padding: 24, color: '#888' }}>正在启动 Discover amzn 工作台...</div>;
  }

  const groups = ['工作台主页', '广告工具', '经营与选品'];

  return (
    <ErrorBoundary>
      <ConfigProvider
        theme={{
          algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
          token: {
            colorPrimary: '#1677ff',
            colorBgLayout: isDark ? undefined : '#f4f8ff',
            colorBorderSecondary: isDark ? undefined : '#dbeafe',
            borderRadius: 8,
            fontSize: 13,
          },
          components: {
            Table: {
              cellPaddingBlockSM: 7,
              cellPaddingInlineSM: 10,
              headerBg: isDark ? undefined : '#eff6ff',
              headerColor: isDark ? undefined : '#1e3a8a',
            },
            Card: {
              paddingLG: 16,
            },
          },
        }}
      >
        <div style={{ display: 'flex', minHeight: '100vh', width: '100%', background: isDark ? 'var(--neg-bg)' : '#f4f8ff' }}>
          {/* 左侧集成侧边栏 */}
          <aside
            style={{
              width: collapsed ? 62 : 216,
              flexShrink: 0,
              background: isDark ? 'var(--neg-surface)' : '#ffffff',
              borderRight: isDark ? '1px solid var(--neg-border)' : '1px solid #dbeafe',
              display: 'flex',
              flexDirection: 'column',
              transition: 'width 0.18s ease',
              position: 'sticky',
              top: 0,
              height: '100vh',
              overflowY: 'auto',
              zIndex: 20,
            }}
          >
            {/* 品牌头 */}
            <Flex
              align="center"
              justify={collapsed ? 'center' : 'space-between'}
              style={{
                padding: collapsed ? '12px 6px' : '12px 14px',
                borderBottom: '1px solid var(--neg-border)',
              }}
            >
              {!collapsed && (
                <Flex align="center" gap={8}>
                  <svg viewBox="0 0 64 64" width={28} height={28} style={{ flexShrink: 0, display: 'block' }}>
                    <defs>
                      <linearGradient id="brandBgGrad" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stopColor="#1677ff" />
                        <stop offset="60%" stopColor="#2563eb" />
                        <stop offset="100%" stopColor="#3b82f6" />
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
                    <Text strong style={{ fontSize: 14, display: 'block', lineHeight: 1.2 }}>Discover amzn</Text>
                    <Text type="secondary" style={{ fontSize: 10 }}>全能运营工作台</Text>
                  </div>
                </Flex>
              )}
              <Button
                type="text"
                size="small"
                icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                onClick={() => setCollapsed((c) => !c)}
              />
            </Flex>

            {/* 全局店铺切换区 */}
            <div style={{ padding: collapsed ? '8px 6px' : '10px 10px 8px', borderBottom: '1px solid var(--neg-border)' }}>
              {collapsed ? (
                <Tooltip title={`当前店铺: ${currentStoreObj?.name || activeStoreId}`} placement="right">
                  <Button
                    size="small"
                    type="text"
                    icon={<ShopOutlined />}
                    style={{ width: '100%' }}
                    onClick={() => setCollapsed(false)}
                  />
                </Tooltip>
              ) : (
                <Flex vertical gap={6}>
                  <Flex align="center" justify="space-between">
                    <Space size={4}>
                      <ShopOutlined style={{ color: '#2563eb', fontSize: 12 }} />
                      <Text type="secondary" style={{ fontSize: 11, fontWeight: 600 }}>当前店铺 (数据隔离)</Text>
                    </Space>
                    <Button
                      size="small"
                      type="link"
                      style={{ padding: 0, height: 'auto', fontSize: 11 }}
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
            <div style={{ flex: 1, padding: collapsed ? '8px 6px' : '10px 10px' }}>
              {groups.map((grp) => {
                const items = MODULES.filter((m) => m.group === grp);
                return (
                  <div key={grp} style={{ marginBottom: 14 }}>
                    {!collapsed && (
                      <Text
                        type="secondary"
                        style={{ fontSize: 11, fontWeight: 600, padding: '0 8px', marginBottom: 6, display: 'block' }}
                      >
                        {grp}
                      </Text>
                    )}
                    <Flex vertical gap={3}>
                      {items.map((item) => {
                        const isActive = activeKey === item.key;
                        const btn = (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => selectModule(item.key)}
                            style={{
                              width: '100%',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: collapsed ? 'center' : 'space-between',
                              gap: 8,
                              padding: collapsed ? '9px 0' : '8px 10px',
                              border: 'none',
                              borderRadius: 8,
                              cursor: 'pointer',
                              background: isActive ? 'rgba(37, 99, 235, 0.12)' : 'transparent',
                              color: isActive ? '#2563eb' : 'inherit',
                              fontWeight: isActive ? 600 : 500,
                              fontSize: 13,
                              transition: 'all 0.15s ease',
                              textAlign: 'left',
                            }}
                          >
                            <Flex align="center" gap={9}>
                              <span style={{ fontSize: 15, display: 'inline-flex' }}>{item.icon}</span>
                              {!collapsed && <span>{item.label}</span>}
                            </Flex>
                            {!collapsed && item.badge && (
                              <Tag color="blue" style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 5px' }}>
                                {item.badge}
                              </Tag>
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

            {/* 底部助手、云同步状态与备份按钮 */}
            <Flex vertical gap={6} style={{ padding: collapsed ? '8px 6px' : '10px 10px', borderTop: '1px solid var(--neg-border)' }}>
              <Tooltip title={cloudSyncTooltip} placement="right">
                <Tag color={cloudSyncColor} style={{ margin: 0, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {collapsed ? '云' : cloudSyncLabel}
                </Tag>
              </Tooltip>
              <Tooltip title={driveBackupTooltip} placement="right">
                <Tag color={driveBackupColor} style={{ margin: 0, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {collapsed ? '盘' : driveBackupLabel}
                </Tag>
              </Tooltip>
              {collapsed ? (
                <>
                  <Tooltip title="Gemini AI 助手（分析/检查）" placement="right">
                    <Button
                      size="small"
                      type="primary"
                      icon={<RobotOutlined />}
                      style={{ width: '100%' }}
                      onClick={() => setAiDrawerOpen(true)}
                    />
                  </Tooltip>
                  <Tooltip title="立即同步业务数据并生成 ZIP 快照；实时同步由后台持续运行" placement="right">
                    <Button
                      size="small"
                      type="primary"
                      ghost
                      loading={fullBackingUp}
                      icon={<CloudUploadOutlined />}
                      style={{ width: '100%' }}
                      onClick={() => { void handleFullBackup(); }}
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
                  >
                    Gemini AI 助手
                  </Button>
                  <Button
                    size="small"
                    type="primary"
                    ghost
                    block
                    loading={fullBackingUp}
                    icon={<CloudUploadOutlined />}
                    onClick={() => { void handleFullBackup(); }}
                  >
                    立即同步与备份
                  </Button>
                  <Button
                    size="small"
                    block
                    loading={restartingServices}
                    icon={<ReloadOutlined />}
                    onClick={() => { void handleRestartServices(); }}
                  >
                    重启工作台服务
                  </Button>
                </>
              )}
            </Flex>
          </aside>

          {/* 右侧主内容区 */}
          <main style={{ flex: 1, minWidth: 0, padding: '10px 14px', overflowX: 'hidden' }}>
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
