import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  DownloadOutlined,
  ReloadOutlined,
  SearchOutlined,
  TrophyOutlined,
} from '@ant-design/icons';

const { Text, Title } = Typography;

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

interface BsrRow {
  date: string;
  model: string;
  brand: string;
  style: string;
  repAsin: string;
  variantCount: number;
  fulfillable: number;
  totalStock: number;
  price: string;
  mainCat: string;
  mainRank: number | null;
  mainDelta: string;
  subCat: string;
  subRank: number | null;
  subDelta: string;
  status: string;
}

function renderDeltaTag(delta: string) {
  if (!delta) return <Text type="secondary">-</Text>;
  if (delta.includes('↑')) return <Tag color="green">{delta}</Tag>;
  if (delta.includes('↓')) return <Tag color="red">{delta}</Tag>;
  return <Tag>{delta}</Tag>;
}

export default function BsrMonitorPanel() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dates, setDates] = useState<string[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [allRows, setAllRows] = useState<BsrRow[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OK' | 'NO_BSR'>('ALL');
  const [selectedModel, setSelectedModel] = useState<string>('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/bsr-monitor/state');
      const dList: string[] = res.dates || [];
      setDates(dList);
      setAllRows(res.rows || []);
      setSelectedDate((prev) => (prev && dList.includes(prev) ? prev : res.activeDate || dList[0] || ''));
    } catch (e: any) {
      setError(e?.message || '加载 BSR 数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const dailyRows = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return allRows
      .filter((r) => !selectedDate || r.date === selectedDate)
      .filter((r) => {
        if (statusFilter === 'OK' && r.status !== 'OK') return false;
        if (statusFilter === 'NO_BSR' && r.status === 'OK') return false;
        if (!kw) return true;
        return (
          r.model.toLowerCase().includes(kw) ||
          r.repAsin.toLowerCase().includes(kw) ||
          r.style.toLowerCase().includes(kw)
        );
      });
  }, [allRows, selectedDate, search, statusFilter]);

  const stats = useMemo(() => {
    const dateRows = allRows.filter((r) => !selectedDate || r.date === selectedDate);
    const ranked = dateRows.filter((r) => r.mainRank != null);
    const bestMain = ranked.length ? Math.min(...ranked.map((r) => r.mainRank!)) : null;
    const subRanked = dateRows.filter((r) => r.subRank != null);
    const bestSub = subRanked.length ? Math.min(...subRanked.map((r) => r.subRank!)) : null;
    return {
      total: dateRows.length,
      rankedCount: ranked.length,
      noBsrCount: dateRows.length - ranked.length,
      bestMain,
      bestSub,
    };
  }, [allRows, selectedDate]);

  const modelOptions = useMemo(() => {
    const set = Array.from(new Set(allRows.map((r) => r.model).filter(Boolean)));
    return set.map((m) => ({ label: m, value: m }));
  }, [allRows]);

  useEffect(() => {
    if (!selectedModel && modelOptions.length > 0) {
      setSelectedModel(modelOptions[0].value);
    }
  }, [modelOptions, selectedModel]);

  const historyRows = useMemo(() => {
    return allRows
      .filter((r) => !selectedModel || r.model === selectedModel)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [allRows, selectedModel]);

  const handleExportCsv = () => {
    if (!dailyRows.length) {
      message.warning('当前没有可导出的数据');
      return;
    }
    const header = ['日期', '机型', '品牌', '款式', '代表ASIN', '可售库存', '总库存', '售价', '大类BSR', '大类变化', '小类BSR', '小类变化', '状态'];
    const lines = [
      header.join(','),
      ...dailyRows.map((r) =>
        [
          r.date, r.model, r.brand, r.style, r.repAsin,
          r.fulfillable, r.totalStock, r.price,
          r.mainRank ?? '', r.mainDelta, r.subRank ?? '', r.subDelta, r.status,
        ].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `UPBestKS_机型BSR_${selectedDate || 'latest'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const columns: any[] = [
    {
      title: '机型',
      dataIndex: 'model',
      key: 'model',
      fixed: 'left',
      width: 170,
      render: (v: string, r: BsrRow) => (
        <Space direction="vertical" size={0}>
          <Text strong>{v}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>{r.brand} · {r.style}</Text>
        </Space>
      ),
    },
    {
      title: '代表 ASIN',
      dataIndex: 'repAsin',
      key: 'repAsin',
      width: 120,
      render: (v: string) => (
        <a href={`https://www.amazon.com/dp/${v}`} target="_blank" rel="noreferrer">
          {v}
        </a>
      ),
    },
    {
      title: '库存(可售/总)',
      key: 'stock',
      width: 110,
      sorter: (a: BsrRow, b: BsrRow) => a.totalStock - b.totalStock,
      render: (_: any, r: BsrRow) => `${r.fulfillable} / ${r.totalStock}`,
    },
    {
      title: '售价',
      dataIndex: 'price',
      key: 'price',
      width: 75,
      render: (v: string) => (v ? `$${v}` : '-'),
    },
    {
      title: '大类 BSR',
      dataIndex: 'mainRank',
      key: 'mainRank',
      width: 110,
      sorter: (a: BsrRow, b: BsrRow) => (a.mainRank ?? 99999999) - (b.mainRank ?? 99999999),
      render: (v: number | null) => (v != null ? <Text strong>#{v.toLocaleString()}</Text> : <Text type="secondary">-</Text>),
    },
    {
      title: '大类较前日',
      dataIndex: 'mainDelta',
      key: 'mainDelta',
      width: 110,
      render: renderDeltaTag,
    },
    {
      title: '小类 BSR (Flip Cases)',
      dataIndex: 'subRank',
      key: 'subRank',
      width: 140,
      sorter: (a: BsrRow, b: BsrRow) => (a.subRank ?? 99999999) - (b.subRank ?? 99999999),
      render: (v: number | null) => (v != null ? <Tag color="blue">#{v.toLocaleString()}</Tag> : <Text type="secondary">-</Text>),
    },
    {
      title: '小类较前日',
      dataIndex: 'subDelta',
      key: 'subDelta',
      width: 110,
      render: renderDeltaTag,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (v: string) =>
        v === 'OK' ? <Tag color="success">OK</Tag> : <Tag color="default">{v || 'NO_BSR'}</Tag>,
    },
  ];

  return (
    <div style={{ padding: 16 }}>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <Space>
            <TrophyOutlined style={{ fontSize: 22, color: '#faad14' }} />
            <div>
              <Title level={4} style={{ margin: 0 }}>UPBestKS 机型 BSR 每日监控</Title>
              <Text type="secondary" style={{ fontSize: 12 }}>
                数据来源：西柚 MCP (US) · 每天 12:00 自动同步 17 个机型代表 ASIN（34 credits/天）
              </Text>
            </div>
          </Space>
          <Space wrap>
            <Select
              value={selectedDate || undefined}
              onChange={setSelectedDate}
              placeholder="选择日期"
              style={{ width: 140 }}
              options={dates.map((d) => ({ label: d, value: d }))}
            />
            <Button icon={<DownloadOutlined />} onClick={handleExportCsv}>
              导出 CSV
            </Button>
            <Button type="primary" icon={<ReloadOutlined />} loading={loading} onClick={loadData}>
              刷新同步
            </Button>
          </Space>
        </div>

        {error && <Alert type="error" showIcon message={error} />}

        <Row gutter={12}>
          <Col xs={12} sm={6}>
            <Card size="small">
              <Statistic title="监控机型数" value={stats.total} suffix="款" />
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small">
              <Statistic title="有 BSR 排名" value={stats.rankedCount} valueStyle={{ color: '#3f8600' }} suffix={`/ ${stats.total}`} />
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small">
              <Statistic title="最佳大类 BSR" value={stats.bestMain ?? '-'} prefix={stats.bestMain ? '#' : ''} />
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small">
              <Statistic title="最佳小类 BSR" value={stats.bestSub ?? '-'} prefix={stats.bestSub ? '#' : ''} valueStyle={{ color: '#1677ff' }} />
            </Card>
          </Col>
        </Row>

        <Tabs
          defaultActiveKey="daily"
          items={[
            {
              key: 'daily',
              label: `当日机型排行 (${selectedDate || '-'})`,
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Space wrap>
                    <Input
                      allowClear
                      prefix={<SearchOutlined />}
                      placeholder="搜索机型或 ASIN..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      style={{ width: 220 }}
                    />
                    <Select
                      value={statusFilter}
                      onChange={setStatusFilter}
                      style={{ width: 140 }}
                      options={[
                        { label: '全部机型', value: 'ALL' },
                        { label: '仅看有排名', value: 'OK' },
                        { label: '仅看无 BSR', value: 'NO_BSR' },
                      ]}
                    />
                  </Space>
                  <Table
                    size="small"
                    rowKey={(r) => `${r.date}-${r.repAsin}`}
                    loading={loading}
                    dataSource={dailyRows}
                    columns={columns}
                    pagination={false}
                    scroll={{ x: 960 }}
                  />
                </Space>
              ),
            },
            {
              key: 'history',
              label: '单机型每日历史记录',
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Space>
                    <Text>选择机型：</Text>
                    <Select
                      showSearch
                      value={selectedModel || undefined}
                      onChange={setSelectedModel}
                      style={{ width: 240 }}
                      options={modelOptions}
                    />
                  </Space>
                  <Table
                    size="small"
                    rowKey={(r) => `${r.date}-${r.repAsin}`}
                    loading={loading}
                    dataSource={historyRows}
                    columns={[
                      { title: '日期', dataIndex: 'date', key: 'date', width: 110 },
                      ...columns.filter((c) => c.key !== 'model'),
                    ]}
                    pagination={{ pageSize: 30 }}
                    scroll={{ x: 960 }}
                  />
                </Space>
              ),
            },
          ]}
        />
      </Space>
    </div>
  );
}
