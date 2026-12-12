import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Input,
  InputNumber,
  Row,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  DatabaseOutlined,
  DollarOutlined,
  DownloadOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  SyncOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { callServerToolQueued } from '../mcpCallQueue';
import { CyberBarChart, CyberRadarRing } from './CyberHudCharts';

const { Title, Text } = Typography;

interface ErpCockpitPanelProps {
  mcpApp: any;
  storeId: string;
  storeName: string;
  isDark?: boolean;
  onNavigateModule?: (key: string) => void;
}

function parseToolJson(res: any): any {
  const txt = res?.content?.[0]?.text;
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

export default function ErpCockpitPanel({ mcpApp, storeId, storeName, isDark, onNavigateModule }: ErpCockpitPanelProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [linkage, setLinkage] = useState<any>(null);
  const [profit, setProfit] = useState<any>(null);
  const [productsData, setProductsData] = useState<any>(null);
  const [workspaceData, setWorkspaceData] = useState<any>(null);
  const [audits, setAudits] = useState<any[]>([]);
  const [edits, setEdits] = useState<Record<string, Record<string, number | null>>>({});

  const effectiveStore = storeId === 'default' ? 'UPBestKS' : storeId;

  const loadAll = useCallback(async () => {
    if (!mcpApp) return;
    setLoading(true);
    try {
      const [linkRes, profitRes, prodRes, wsRes, auditRes] = await Promise.all([
        callServerToolQueued(mcpApp, { name: 'erp_stock_ad_linkage', arguments: { store_id: effectiveStore, danger_days: 15, overstock_days: 90 } }),
        callServerToolQueued(mcpApp, { name: 'erp_profit_summary', arguments: { store_id: effectiveStore, days: 30 } }),
        callServerToolQueued(mcpApp, { name: 'erp_sync_product_master', arguments: { store_id: effectiveStore, action: 'list', limit: 300 } }),
        callServerToolQueued(mcpApp, { name: 'erp_workspace_summary', arguments: { store_id: effectiveStore } }),
        callServerToolQueued(mcpApp, { name: 'erp_action_audit', arguments: { store_id: effectiveStore, action: 'list' } }),
      ]);
      const lJson = parseToolJson(linkRes);
      const pJson = parseToolJson(profitRes);
      const mJson = parseToolJson(prodRes);
      const wJson = parseToolJson(wsRes);
      const aJson = parseToolJson(auditRes);
      if (lJson) setLinkage(lJson);
      if (pJson) setProfit(pJson);
      if (mJson) setProductsData(mJson);
      if (wJson) setWorkspaceData(wJson);
      if (aJson?.rows) setAudits(aJson.rows);
    } catch (err: any) {
      message.error(`加载 ERP 驾驶舱失败: ${err?.message || err}`);
    } finally {
      setLoading(false);
    }
  }, [mcpApp, effectiveStore]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSyncMaster = async () => {
    if (!mcpApp) return;
    setLoading(true);
    try {
      const res = await callServerToolQueued(mcpApp, {
        name: 'erp_sync_product_master',
        arguments: { store_id: effectiveStore, action: 'sync' },
      });
      const json = parseToolJson(res);
      message.success(`主数据同步完成：共 ${json?.total ?? 0} 个 SKU（新增 ${json?.inserted ?? 0}）`);
      await loadAll();
    } catch (err: any) {
      message.error(`同步失败: ${err?.message || err}`);
      setLoading(false);
    }
  };

  const handleSaveEdits = async () => {
    if (!mcpApp) return;
    const items = Object.entries(edits).map(([sku_key, patch]) => ({ sku_key, ...patch }));
    if (!items.length) return;
    setSaving(true);
    try {
      await callServerToolQueued(mcpApp, {
        name: 'erp_sync_product_master',
        arguments: { store_id: effectiveStore, action: 'upsert', items },
      });
      message.success(`已保存 ${items.length} 条产品成本配置`);
      setEdits({});
      await loadAll();
    } catch (err: any) {
      message.error(`保存失败: ${err?.message || err}`);
    } finally {
      setSaving(false);
    }
  };

  const handleQueueAction = async (row: any, actionType: string) => {
    if (!mcpApp) return;
    try {
      await callServerToolQueued(mcpApp, {
        name: 'erp_action_audit',
        arguments: {
          store_id: effectiveStore,
          action: 'record',
          module: 'stock-ad-linkage',
          action_type: actionType,
          target_key: `${row.campaign} | ${row.sku}`,
          summary: `${row.action}（可售 ${row.fbaDays} 天，花费 $${row.adSpend}）`,
          payload: row,
        },
      });
      message.success(`已加入待执行清单：${row.campaign}`);
      const auditRes = await callServerToolQueued(mcpApp, { name: 'erp_action_audit', arguments: { store_id: effectiveStore, action: 'list' } });
      const aJson = parseToolJson(auditRes);
      if (aJson?.rows) setAudits(aJson.rows);
    } catch (err: any) {
      message.error(`加入失败: ${err?.message || err}`);
    }
  };

  const handleMarkExecuted = async (actionId: string) => {
    if (!mcpApp) return;
    await callServerToolQueued(mcpApp, {
      name: 'erp_action_audit',
      arguments: { store_id: effectiveStore, action: 'mark_executed', action_id: actionId },
    });
    message.success('已标记为已执行');
    const auditRes = await callServerToolQueued(mcpApp, { name: 'erp_action_audit', arguments: { store_id: effectiveStore, action: 'list' } });
    const aJson = parseToolJson(auditRes);
    if (aJson?.rows) setAudits(aJson.rows);
  };

  const handleExportAuditCsv = async () => {
    if (!mcpApp) return;
    const res = await callServerToolQueued(mcpApp, {
      name: 'erp_action_audit',
      arguments: { store_id: effectiveStore, action: 'export_csv' },
    });
    const json = parseToolJson(res);
    if (json?.exportPath) {
      message.success(`已导出 ${json.count} 条至：${json.exportPath}`);
    }
  };

  const updateField = (skuKey: string, field: string, value: number | null) => {
    setEdits((prev) => ({
      ...prev,
      [skuKey]: { ...(prev[skuKey] || {}), [field]: value },
    }));
  };

  const filteredProducts = useMemo(() => {
    const rows = productsData?.rows || [];
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r: any) =>
      [r.sku, r.msku, r.asin, r.product_name].some((v) => String(v || '').toLowerCase().includes(q)),
    );
  }, [productsData, search]);

  const cardBg = isDark
    ? 'linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #1e3a8a 100%)'
    : 'linear-gradient(135deg, #1677ff 0%, #2563eb 55%, #3b82f6 100%)';

  const kpiCardStyle = isDark ? undefined : { borderColor: '#dbeafe', background: '#ffffff' };

  const pendingEditCount = Object.keys(edits).length;

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={16}>
      <Card
        bordered={false}
        style={{ background: cardBg, borderRadius: 12, color: '#fff' }}
        styles={{ body: { padding: '20px 24px' } }}
      >
        <Row align="middle" justify="space-between" gutter={[16, 12]}>
          <Col>
            <Space direction="vertical" size={2}>
              <Space size={8}>
                <Title level={4} style={{ margin: 0, color: '#fff' }}>
                  Discover amzn · 全能运营 ERP 驾驶舱
                </Title>
                <Tag color="gold">{storeName || effectiveStore}</Tag>
              </Space>
              <Text style={{ color: 'rgba(255,255,255,0.78)', fontSize: 13 }}>
                基于标准化数据底座（analytics.db）打通「产品主档 × 库存可售天数 × 广告联动控速 × 单 SKU 精确净利」
              </Text>
            </Space>
          </Col>
          <Col>
            <Space wrap>
              <Button style={{ background: 'rgba(255,255,255,0.16)', borderColor: 'rgba(255,255,255,0.38)', color: '#fff' }} icon={<SyncOutlined />} loading={loading} onClick={handleSyncMaster}>
                从报表同步主档
              </Button>
              <Button style={{ background: '#ffffff', color: '#1677ff', borderColor: '#ffffff', fontWeight: 600 }} icon={<ReloadOutlined />} loading={loading} onClick={() => void loadAll()}>
                刷新驾驶舱
              </Button>
            </Space>
          </Col>
        </Row>
      </Card>

      <Row gutter={[12, 12]}>
        <Col xs={12} md={8} xl={4}>
          <Card size="small" hoverable style={kpiCardStyle}>
            <Statistic title="产品主档 SKU" value={productsData?.total ?? 0} prefix={<DatabaseOutlined style={{ color: '#1677ff' }} />} />
          </Card>
        </Col>
        <Col xs={12} md={8} xl={4}>
          <Card size="small" hoverable style={kpiCardStyle}>
            <Statistic
              title="待补成本 SKU"
              value={productsData?.missingCostCount ?? 0}
              valueStyle={{ color: (productsData?.missingCostCount ?? 0) > 0 ? '#d48806' : '#389e0d' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={8} xl={4}>
          <Card size="small" hoverable style={kpiCardStyle}>
            <Statistic
              title="30天预估净利"
              value={profit?.estimatedNetProfit ?? 0}
              precision={2}
              prefix="$"
              valueStyle={{ color: (profit?.estimatedNetProfit ?? 0) >= 0 ? '#389e0d' : '#cf1322' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={8} xl={4}>
          <Card size="small" hoverable style={kpiCardStyle}>
            <Statistic title="30天销售额" value={profit?.totalRevenue ?? 0} precision={2} prefix="$" valueStyle={{ color: '#1d4ed8' }} />
          </Card>
        </Col>
        <Col xs={12} md={8} xl={4}>
          <Card size="small" hoverable style={kpiCardStyle}>
            <Statistic
              title="断货烧钱冲突"
              value={linkage?.throttleCount ?? 0}
              prefix={<WarningOutlined />}
              valueStyle={{ color: (linkage?.throttleCount ?? 0) > 0 ? '#cf1322' : '#389e0d' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={8} xl={4}>
          <Card size="small" hoverable style={kpiCardStyle}>
            <Statistic
              title="积压待推机会"
              value={linkage?.boostCount ?? 0}
              prefix={<ThunderboltOutlined />}
              valueStyle={{ color: '#1677ff' }}
            />
          </Card>
        </Col>
      </Row>

      {/* 全息遥测可视化仪表盘 */}
      {(() => {
        const mods = workspaceData?.modules || [];
        const readyMods = mods.filter((m: any) => m.status === 'ready').length;
        const readyPct = mods.length > 0 ? Math.round((readyMods / mods.length) * 100) : 0;
        const totalRev = Number(profit?.totalRevenue ?? 0);
        const netProfit = Number(profit?.estimatedNetProfit ?? 0);
        const marginPct = totalRev > 0 ? Math.max(0, Math.min(100, Math.round((netProfit / totalRev) * 100))) : 0;
        const throttleCnt = Number(linkage?.throttleCount ?? 0);
        const boostCnt = Number(linkage?.boostCount ?? 0);
        const totalAlerts = Math.max(1, throttleCnt + boostCnt);
        const healthPct = throttleCnt === 0 && boostCnt === 0 ? 100 : Math.round(((totalAlerts - throttleCnt) / totalAlerts) * 100);
        return (
          <Row gutter={[12, 12]} style={{ marginBottom: 14 }}>
            <Col xs={12} sm={8} xl={4}>
              <CyberRadarRing
                label="模块就绪度"
                valueText={`${readyPct}%`}
                subText={`${readyMods}/${mods.length} 就绪`}
                percent={readyPct}
                color="#00d4ff"
                accentColor="#6366f1"
              />
            </Col>
            <Col xs={12} sm={8} xl={4}>
              <CyberRadarRing
                label="库存风控健康"
                valueText={`${healthPct}%`}
                subText={`${throttleCnt} 冲突`}
                percent={healthPct}
                color={throttleCnt > 0 ? '#ffb020' : '#10f5a0'}
                accentColor={throttleCnt > 0 ? '#ff4d6d' : '#00d4ff'}
              />
            </Col>
            <Col xs={12} sm={8} xl={4}>
              <CyberRadarRing
                label="30天净利率"
                valueText={`${marginPct}%`}
                subText={netProfit >= 0 ? '盈利运行' : '需控费'}
                percent={marginPct}
                color={netProfit >= 0 ? '#10f5a0' : '#ff4d6d'}
                accentColor="#00d4ff"
              />
            </Col>
            <Col xs={24} xl={12}>
              <CyberBarChart
                title="COMMAND TELEMETRY · 核心经营与风控对比"
                items={[
                  { label: '30天总销售额 (USD)', value: totalRev, display: `$${totalRev.toLocaleString(undefined, { maximumFractionDigits: 0 })}`, color: '#00d4ff' },
                  { label: '30天预估净利 (USD)', value: Math.max(0, netProfit), display: `$${netProfit.toLocaleString(undefined, { maximumFractionDigits: 0 })}`, color: netProfit >= 0 ? '#10f5a0' : '#ff4d6d' },
                  { label: '断货烧钱活动 (需降速)', value: throttleCnt, display: `${throttleCnt} 个`, color: '#ff4d6d' },
                  { label: '高库龄积压机会 (待推)', value: boostCnt, display: `${boostCnt} 个`, color: '#818cf8' },
                ]}
              />
            </Col>
          </Row>
        );
      })()}

      <Card size="small" style={{ borderRadius: 10, ...(kpiCardStyle || {}) }}>
        <Tabs
          defaultActiveKey="workspace"
          items={[
            {
              key: 'workspace',
              label: (
                <Space size={6}>
                  <DatabaseOutlined />
                  <span>全工作台页面汇总 ({(workspaceData?.modules || []).filter((m: any) => m.status === 'ready').length}/{(workspaceData?.modules || []).length})</span>
                </Space>
              ),
              children: (
                <Row gutter={[12, 12]}>
                  {(workspaceData?.modules || []).map((mod: any) => (
                    <Col xs={24} sm={12} md={8} xl={6} key={mod.key}>
                      <Card
                        size="small"
                        hoverable
                        style={{
                          borderColor: mod.status === 'ready' ? 'rgba(0, 212, 255, 0.36)' : 'rgba(56, 189, 248, 0.14)',
                          background: mod.status === 'ready'
                            ? 'linear-gradient(155deg, rgba(12, 28, 56, 0.86) 0%, rgba(8, 17, 36, 0.9) 100%)'
                            : 'rgba(8, 15, 30, 0.65)',
                          height: '100%',
                        }}
                      >
                        <Space direction="vertical" size={4} style={{ width: '100%' }}>
                          <Row justify="space-between" align="middle">
                            <Text strong style={{ color: '#e6f1ff' }}>{mod.title}</Text>
                            <Tag color={mod.status === 'ready' ? 'cyan' : 'default'}>
                              {mod.status === 'ready' ? '已就绪' : '暂无数据'}
                            </Tag>
                          </Row>
                          <Text strong style={{ fontSize: 13 }}>{mod.metric}</Text>
                          <Text type="secondary" style={{ fontSize: 12 }}>{mod.detail}</Text>
                          <Row justify="space-between" align="middle" style={{ marginTop: 4 }}>
                            <Text type="secondary" style={{ fontSize: 11 }}>更新：{mod.updatedAt}</Text>
                            {onNavigateModule && (
                              <Button
                                type="link"
                                size="small"
                                style={{ padding: 0, height: 'auto', fontSize: 12 }}
                                icon={<ArrowRightOutlined />}
                                onClick={() => onNavigateModule(mod.key)}
                              >
                                进入
                              </Button>
                            )}
                          </Row>
                        </Space>
                      </Card>
                    </Col>
                  ))}
                </Row>
              ),
            },
            {
              key: 'linkage',
              label: (
                <Space size={6}>
                  <ThunderboltOutlined />
                  <span>库存 × 广告联动 ({(linkage?.throttleCount ?? 0) + (linkage?.boostCount ?? 0)})</span>
                </Space>
              ),
              children: !linkage?.available ? (
                <Empty description="当前店铺 analytics.db 尚未同时入库库存与广告报表，请先在「库存销售分析」上传报表。" />
              ) : (
                <Space direction="vertical" style={{ width: '100%' }} size={16}>
                  <Alert
                    type="warning"
                    showIcon
                    message="断货防线联动规则：可售天数 = FBA可售 ÷ 日均销量（不计入已售出转运）。可售天数 ≤ 15 天且仍在产生广告花费的活动建议降速。"
                  />
                  <Card size="small" title={`断货高危仍在烧钱的广告活动 (${linkage.throttleCount})`}>
                    <Table
                      size="small"
                      rowKey={(r: any) => `${r.campaign}-${r.adGroup}-${r.sku}-${r.asin}`}
                      dataSource={linkage.throttleAlerts || []}
                      pagination={{ pageSize: 10 }}
                      scroll={{ x: 960 }}
                      columns={[
                        { title: 'Portfolio', dataIndex: 'portfolio', width: 120 },
                        { title: 'Campaign', dataIndex: 'campaign', width: 210 },
                        { title: 'Ad Group', dataIndex: 'adGroup', width: 150 },
                        { title: 'SKU', dataIndex: 'sku', width: 170 },
                        { title: 'FBA可售', dataIndex: 'fbaAvailable', width: 85, align: 'right' },
                        {
                          title: '可售天数',
                          dataIndex: 'fbaDays',
                          width: 90,
                          align: 'right',
                          render: (v: number) => <Tag color="red">{v} 天</Tag>,
                        },
                        { title: '广告花费', dataIndex: 'adSpend', width: 95, align: 'right', render: (v: number) => `$${v.toFixed(2)}` },
                        { title: 'ACOS', dataIndex: 'acos', width: 85, align: 'right', render: (v: number | null) => (v == null ? '-' : `${(v * 100).toFixed(1)}%`) },
                        { title: '联动建议', dataIndex: 'action', width: 220, render: (v: string) => <Tag color="volcano">{v}</Tag> },
                        {
                          title: '操作',
                          width: 115,
                          render: (_: any, r: any) => (
                            <Button size="small" type="primary" ghost icon={<PlusOutlined />} onClick={() => void handleQueueAction(r, 'throttle_budget')}>
                              待执行
                            </Button>
                          ),
                        },
                      ]}
                    />
                  </Card>
                  <Card size="small" title={`高库龄积压待推清仓机会 (${linkage.boostCount})`}>
                    <Table
                      size="small"
                      rowKey={(r: any) => `boost-${r.campaign}-${r.adGroup}-${r.sku}-${r.asin}`}
                      dataSource={linkage.boostOpportunities || []}
                      pagination={{ pageSize: 8 }}
                      scroll={{ x: 960 }}
                      columns={[
                        { title: 'Campaign', dataIndex: 'campaign', width: 210 },
                        { title: 'SKU', dataIndex: 'sku', width: 170 },
                        { title: 'FBA可售', dataIndex: 'fbaAvailable', width: 85, align: 'right' },
                        { title: '可售天数', dataIndex: 'fbaDays', width: 95, align: 'right', render: (v: number) => <Tag color="blue">{v} 天</Tag> },
                        { title: '广告花费', dataIndex: 'adSpend', width: 95, align: 'right', render: (v: number) => `$${v.toFixed(2)}` },
                        { title: '联动建议', dataIndex: 'action', width: 200, render: (v: string) => <Tag color="processing">{v}</Tag> },
                        {
                          title: '操作',
                          width: 115,
                          render: (_: any, r: any) => (
                            <Button size="small" icon={<PlusOutlined />} onClick={() => void handleQueueAction(r, 'boost_budget')}>
                              待执行
                            </Button>
                          ),
                        },
                      ]}
                    />
                  </Card>
                </Space>
              ),
            },
            {
              key: 'profit',
              label: (
                <Space size={6}>
                  <DollarOutlined />
                  <span>单 SKU 精确利润</span>
                </Space>
              ),
              children: !profit?.available ? (
                <Empty description="暂无入库销售数据，请先导入赛狐销售报表。" />
              ) : (
                <Space direction="vertical" style={{ width: '100%' }} size={12}>
                  <Space wrap>
                    <Tag color="blue">统计周期：近 {profit.days} 天（截至 {profit.lastDate}）</Tag>
                    <Tag color="geekblue">TACoS：{profit.tacos == null ? '-' : `${(profit.tacos * 100).toFixed(1)}%`}</Tag>
                    <Tag color={profit.withCostCount === profit.skuCount ? 'green' : 'orange'}>
                      已配置采购成本：{profit.withCostCount} / {profit.skuCount} SKU
                    </Tag>
                  </Space>
                  <Table
                    size="small"
                    rowKey={(r: any) => `${r.sku}-${r.asin}`}
                    dataSource={profit.rows || []}
                    pagination={{ pageSize: 15 }}
                    scroll={{ x: 880 }}
                    columns={[
                      { title: 'SKU', dataIndex: 'sku', width: 180 },
                      { title: 'ASIN', dataIndex: 'asin', width: 120 },
                      { title: '销量', dataIndex: 'units', width: 80, align: 'right' },
                      { title: '销售额', dataIndex: 'revenue', width: 100, align: 'right', render: (v: number) => `$${v.toFixed(2)}` },
                      { title: '广告花费', dataIndex: 'adSpend', width: 100, align: 'right', render: (v: number) => `$${v.toFixed(2)}` },
                      { title: '采购+头程', dataIndex: 'cogs', width: 100, align: 'right', render: (v: number) => `$${v.toFixed(2)}` },
                      { title: 'FBA+佣金', dataIndex: 'platformFees', width: 100, align: 'right', render: (v: number) => `$${v.toFixed(2)}` },
                      {
                        title: '预估净利',
                        dataIndex: 'netProfit',
                        width: 110,
                        align: 'right',
                        render: (v: number) => <Tag color={v >= 0 ? 'green' : 'red'}>${v.toFixed(2)}</Tag>,
                      },
                      {
                        title: '成本状态',
                        dataIndex: 'hasCost',
                        width: 95,
                        render: (v: boolean) => (v ? <Tag color="green">已维护</Tag> : <Tag color="orange">缺成本</Tag>),
                      },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: 'master',
              label: (
                <Space size={6}>
                  <DatabaseOutlined />
                  <span>产品主数据与成本中心 ({productsData?.total ?? 0})</span>
                </Space>
              ),
              children: (
                <Space direction="vertical" style={{ width: '100%' }} size={12}>
                  <Row justify="space-between" gutter={[12, 8]}>
                    <Col flex="auto">
                      <Input.Search
                        placeholder="搜索 SKU / MSKU / ASIN / 品名"
                        allowClear
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        style={{ maxWidth: 340 }}
                      />
                    </Col>
                    <Col>
                      <Button
                        type="primary"
                        icon={<SaveOutlined />}
                        disabled={!pendingEditCount}
                        loading={saving}
                        onClick={handleSaveEdits}
                      >
                        保存变更 ({pendingEditCount})
                      </Button>
                    </Col>
                  </Row>
                  <Table
                    size="small"
                    rowKey="sku_key"
                    dataSource={filteredProducts}
                    pagination={{ pageSize: 12 }}
                    scroll={{ x: 980 }}
                    columns={[
                      { title: 'SKU', dataIndex: 'sku', width: 180 },
                      { title: 'ASIN', dataIndex: 'asin', width: 120 },
                      { title: '品名', dataIndex: 'product_name', width: 180, ellipsis: true },
                      {
                        title: '采购成本($)',
                        dataIndex: 'unit_cost',
                        width: 115,
                        render: (v: number | null, r: any) => (
                          <InputNumber
                            size="small"
                            min={0}
                            step={0.1}
                            value={edits[r.sku_key]?.unit_cost !== undefined ? edits[r.sku_key].unit_cost : v}
                            onChange={(val) => updateField(r.sku_key, 'unit_cost', val)}
                            style={{ width: 95 }}
                          />
                        ),
                      },
                      {
                        title: '头程运费($)',
                        dataIndex: 'shipping_cost',
                        width: 115,
                        render: (v: number | null, r: any) => (
                          <InputNumber
                            size="small"
                            min={0}
                            step={0.1}
                            value={edits[r.sku_key]?.shipping_cost !== undefined ? edits[r.sku_key].shipping_cost : v}
                            onChange={(val) => updateField(r.sku_key, 'shipping_cost', val)}
                            style={{ width: 95 }}
                          />
                        ),
                      },
                      {
                        title: 'FBA配送费($)',
                        dataIndex: 'fba_fee',
                        width: 115,
                        render: (v: number | null, r: any) => (
                          <InputNumber
                            size="small"
                            min={0}
                            step={0.1}
                            value={edits[r.sku_key]?.fba_fee !== undefined ? edits[r.sku_key].fba_fee : v}
                            onChange={(val) => updateField(r.sku_key, 'fba_fee', val)}
                            style={{ width: 95 }}
                          />
                        ),
                      },
                      {
                        title: '交期(天)',
                        dataIndex: 'lead_time_days',
                        width: 95,
                        render: (v: number | null, r: any) => (
                          <InputNumber
                            size="small"
                            min={1}
                            step={1}
                            value={edits[r.sku_key]?.lead_time_days !== undefined ? edits[r.sku_key].lead_time_days : v}
                            onChange={(val) => updateField(r.sku_key, 'lead_time_days', val)}
                            style={{ width: 78 }}
                          />
                        ),
                      },
                      {
                        title: 'MOQ',
                        dataIndex: 'moq',
                        width: 90,
                        render: (v: number | null, r: any) => (
                          <InputNumber
                            size="small"
                            min={1}
                            step={10}
                            value={edits[r.sku_key]?.moq !== undefined ? edits[r.sku_key].moq : v}
                            onChange={(val) => updateField(r.sku_key, 'moq', val)}
                            style={{ width: 75 }}
                          />
                        ),
                      },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: 'audit',
              label: (
                <Space size={6}>
                  <CheckCircleOutlined />
                  <span>待执行与审计 ({audits.filter((a) => a.status === 'pending').length})</span>
                </Space>
              ),
              children: (
                <Space direction="vertical" style={{ width: '100%' }} size={12}>
                  <Row justify="space-between" align="middle">
                    <Text type="secondary">所有联动调价/控速动作均保留审计记录，可导出清单至桌面 `AMZ否词导出`。</Text>
                    <Button type="primary" icon={<DownloadOutlined />} disabled={!audits.length} onClick={() => void handleExportAuditCsv()}>
                      导出执行清单 CSV
                    </Button>
                  </Row>
                  <Table
                    size="small"
                    rowKey="actionId"
                    dataSource={audits}
                    pagination={{ pageSize: 10 }}
                    scroll={{ x: 900 }}
                    columns={[
                      { title: '目标活动 / SKU', dataIndex: 'targetKey', width: 240 },
                      { title: '动作类型', dataIndex: 'actionType', width: 120, render: (v: string) => <Tag color={v === 'throttle_budget' ? 'volcano' : 'blue'}>{v}</Tag> },
                      { title: '建议说明', dataIndex: 'summary', width: 260 },
                      { title: '状态', dataIndex: 'status', width: 95, render: (v: string) => <Tag color={v === 'executed' ? 'green' : 'gold'}>{v === 'executed' ? '已执行' : '待执行'}</Tag> },
                      { title: '创建时间', dataIndex: 'createdAt', width: 150 },
                      {
                        title: '操作',
                        width: 110,
                        render: (_: any, r: any) =>
                          r.status === 'pending' ? (
                            <Button size="small" type="link" onClick={() => void handleMarkExecuted(r.actionId)}>
                              标记已执行
                            </Button>
                          ) : (
                            <Text type="secondary">已完成</Text>
                          ),
                      },
                    ]}
                  />
                </Space>
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
