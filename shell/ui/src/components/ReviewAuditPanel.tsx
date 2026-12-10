import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Input,
  Modal,
  Progress,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ExclamationCircleOutlined,
  FileExcelOutlined,
  ReloadOutlined,
  SearchOutlined,
  StarFilled,
  WarningOutlined,
} from '@ant-design/icons';
import fallbackSnapshot from './reviewAuditFallback.json';

const { Text, Title, Paragraph } = Typography;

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

interface ModelStat {
  key: string;
  model: string;
  parentAsin: string;
  rating: number;
  reviewCount: number;
  sales30d: number;
  collectedCount: number;
  star13Count: number;
  star4Count: number;
  star5Count: number;
  issueSkus: string;
  totalIssues: number;
  issues: Record<string, number>;
}

interface CategoryStat {
  name: string;
  count: number;
  ratio: number;
  cumRatio: number;
}

interface ReviewItem {
  key: string;
  seq: number;
  model: string;
  parentAsin: string;
  childAsin: string;
  sku: string;
  star: number;
  reviewType: string;
  tags: string;
  summaryCn: string;
  titleEn: string;
  bodyEn: string;
}

interface ReviewAuditState {
  supported: boolean;
  exists?: boolean;
  storeId: string;
  fileName?: string;
  filePath?: string;
  updatedAt?: string;
  message?: string;
  summary: {
    totalModels?: number;
    ratedModels?: number;
    avgRating?: number;
    minRating?: number;
    maxRating?: number;
    totalReviews?: number;
    totalSales30d?: number;
    totalCollected?: number;
    star5Count?: number;
    star4Count?: number;
    star13Count?: number;
    totalIssues?: number;
    top3Ratio?: number;
    lowRatingCount?: number;
  };
  models: ModelStat[];
  categories: CategoryStat[];
  reviews: ReviewItem[];
}

interface Props {
  storeId: string;
  storeName?: string;
}

function ratingColor(r: number): string {
  if (r >= 4.6) return 'green';
  if (r >= 4.5) return 'blue';
  if (r > 0 && r <= 4.3) return 'red';
  return 'orange';
}

function starColor(s: number): string {
  if (s <= 2) return 'red';
  if (s === 3) return 'orange';
  return 'gold';
}

export default function ReviewAuditPanel({ storeId, storeName }: Props) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<ReviewAuditState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usingFallback, setUsingFallback] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');

  // 底表筛选状态
  const [modelFilter, setModelFilter] = useState<string>('ALL');
  const [starFilter, setStarFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [tagFilter, setTagFilter] = useState<string>('ALL');
  const [searchText, setSearchText] = useState('');
  const [detailReview, setDetailReview] = useState<ReviewItem | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setUsingFallback(false);
    try {
      const qs = new URLSearchParams({ store_id: storeId || 'UPBestKS' });
      const res = await apiFetch(`/api/review-audit/state?${qs.toString()}`);
      setData(res);
    } catch (e: any) {
      const msg = e?.message || String(e);
      if (msg.includes('404') && (!storeId || storeId === 'UPBestKS')) {
        setData(fallbackSnapshot as unknown as ReviewAuditState);
        setUsingFallback(true);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const summary = data?.summary || {};
  const models = data?.models || [];
  const categories = data?.categories || [];
  const reviews = data?.reviews || [];

  const top10Models = useMemo(
    () => [...models].sort((a, b) => b.totalIssues - a.totalIssues || a.rating - b.rating).slice(0, 10),
    [models],
  );

  const lowRatingModels = useMemo(
    () => [...models].filter((m) => m.rating > 0 && m.rating <= 4.4).sort((a, b) => a.rating - b.rating || b.totalIssues - a.totalIssues),
    [models],
  );

  const modelOptions = useMemo(() => {
    const set = new Set<string>(models.map((m) => m.model));
    reviews.forEach((r) => { if (r.model) set.add(r.model); });
    return Array.from(set);
  }, [models, reviews]);

  const filteredReviews = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return reviews.filter((r) => {
      if (modelFilter !== 'ALL' && r.model !== modelFilter) return false;
      if (starFilter === '1-3' && r.star > 3) return false;
      if (starFilter === '4' && r.star !== 4) return false;
      if (typeFilter !== 'ALL' && r.reviewType !== typeFilter) return false;
      if (tagFilter !== 'ALL' && !r.tags.includes(tagFilter)) return false;
      if (q) {
        const hay = `${r.model} ${r.sku} ${r.parentAsin} ${r.childAsin} ${r.tags} ${r.summaryCn} ${r.titleEn} ${r.bodyEn}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reviews, modelFilter, starFilter, typeFilter, tagFilter, searchText]);

  if (error) {
    return (
      <Card>
        <Alert
          type="error"
          showIcon
          message="加载评价与差评统计失败"
          description={error}
          action={<Button size="small" onClick={() => void loadData()}>重试</Button>}
        />
      </Card>
    );
  }

  if (data && !data.supported) {
    return (
      <Card>
        <Empty
          description={data.message || '当前店铺暂未接入评价与差评统计数据'}
        />
      </Card>
    );
  }

  if (data && data.exists === false) {
    return (
      <Card>
        <Alert
          type="warning"
          showIcon
          message="未找到差评统计文件"
          description={data.message}
          action={<Button size="small" onClick={() => void loadData()}>重新扫描</Button>}
        />
      </Card>
    );
  }

  const maxCatCount = categories.length ? Math.max(...categories.map((c) => c.count), 1) : 1;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* 顶部标题与数据源栏 */}
      <Card size="small" styles={{ body: { padding: '10px 14px' } }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Space wrap size={8}>
            <Title level={5} style={{ margin: 0 }}>
              <StarFilled style={{ color: '#faad14', marginRight: 6 }} />
              评价与差评统计看板
            </Title>
            <Tag color="geekblue">{storeName || storeId}</Tag>
            {data?.fileName && (
              <Tag icon={<FileExcelOutlined />} color="green">
                {data.fileName}
              </Tag>
            )}
            {data?.updatedAt && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                更新于 {data.updatedAt}
              </Text>
            )}
            {usingFallback && (
              <Tag color="orange">离线快照（重启 Discover amzn 插件后自动实时读取 Excel）</Tag>
            )}
          </Space>
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={() => void loadData()}
          >
            刷新最新表格
          </Button>
        </div>
      </Card>

      {/* KPI 汇总卡片 */}
      <Row gutter={[10, 10]}>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="全店实际评分数"
              value={summary.totalReviews ?? 0}
              suffix="条"
              valueStyle={{ fontSize: 22, fontWeight: 700 }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              覆盖 {summary.totalModels ?? 0} 个父ASIN · 近30天销量 {summary.totalSales30d ?? 0} 件
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="全店平均评分"
              value={summary.avgRating ?? 0}
              precision={2}
              suffix="星"
              valueStyle={{ fontSize: 22, fontWeight: 700, color: '#2563eb' }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              最高 {summary.maxRating ?? 0} / 最低 {summary.minRating ?? 0} · 低分预警(≤4.4) {summary.lowRatingCount ?? 0} 款
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="采集评价分布"
              value={summary.totalCollected ?? 0}
              suffix="条"
              valueStyle={{ fontSize: 22, fontWeight: 700, color: '#059669' }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              5星 {summary.star5Count ?? 0} · 4星 {summary.star4Count ?? 0} · 1-3星 {summary.star13Count ?? 0}
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="累计痛点标记数"
              value={summary.totalIssues ?? 0}
              suffix="次"
              valueStyle={{ fontSize: 22, fontWeight: 700, color: '#dc2626' }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              Top 3 痛点占比 {((summary.top3Ratio ?? 0) * 100).toFixed(1)}%
            </Text>
          </Card>
        </Col>
      </Row>

      {/* 主体多视图 Tabs */}
      <Card size="small" styles={{ body: { padding: '8px 14px 14px' } }}>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'overview',
              label: '📊 差评可视化总览',
              children: (
                <Row gutter={[12, 12]}>
                  {/* 左侧：全量痛点类别排行 */}
                  <Col xs={24} lg={13}>
                    <Card
                      size="small"
                      title="一、全量痛点类别排行（按标记次数降序）"
                      styles={{ body: { padding: '10px 12px' } }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {categories.map((cat, idx) => {
                          const pct = Math.round((cat.count / maxCatCount) * 100);
                          const color = idx < 3 ? '#dc2626' : idx < 6 ? '#ea580c' : '#2563eb';
                          return (
                            <div key={cat.name}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 2 }}>
                                <span>
                                  <Text strong style={{ marginRight: 6, color: idx < 3 ? '#dc2626' : undefined }}>
                                    {idx + 1}. {cat.name}
                                  </Text>
                                </span>
                                <Space size={8}>
                                  <Tag color={idx < 3 ? 'red' : 'default'} style={{ margin: 0 }}>
                                    {cat.count} 次
                                  </Tag>
                                  <Text type="secondary" style={{ fontSize: 11, width: 46, textAlign: 'right', display: 'inline-block' }}>
                                    {(cat.ratio * 100).toFixed(1)}%
                                  </Text>
                                  <Text type="secondary" style={{ fontSize: 11, width: 58, textAlign: 'right', display: 'inline-block' }}>
                                    累计 {(cat.cumRatio * 100).toFixed(0)}%
                                  </Text>
                                </Space>
                              </div>
                              <Progress percent={pct} showInfo={false} size="small" strokeColor={color} />
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  </Col>

                  {/* 右侧：低分预警机型 + 问题标记 Top 10 */}
                  <Col xs={24} lg={11}>
                    <Space direction="vertical" style={{ width: '100%' }} size={12}>
                      <Card
                        size="small"
                        title={
                          <Space size={6}>
                            <WarningOutlined style={{ color: '#dc2626' }} />
                            <span>低分预警机型（实际评分 ≤ 4.4）</span>
                          </Space>
                        }
                        styles={{ body: { padding: 8 } }}
                      >
                        <Table
                          size="small"
                          pagination={false}
                          dataSource={lowRatingModels}
                          columns={[
                            {
                              title: '机型',
                              dataIndex: 'model',
                              render: (v: string, r: ModelStat) => (
                                <Button
                                  type="link"
                                  size="small"
                                  style={{ padding: 0, fontWeight: 600 }}
                                  onClick={() => { setModelFilter(v); setActiveTab('reviews'); }}
                                >
                                  {v}
                                </Button>
                              ),
                            },
                            {
                              title: '评分',
                              dataIndex: 'rating',
                              width: 72,
                              render: (v: number) => <Tag color={ratingColor(v)}>{v.toFixed(1)} ★</Tag>,
                            },
                            { title: '评分数', dataIndex: 'reviewCount', width: 68 },
                            {
                              title: '问题标记',
                              dataIndex: 'totalIssues',
                              width: 76,
                              render: (v: number) => <Tag color={v > 0 ? 'red' : 'default'}>{v} 次</Tag>,
                            },
                          ]}
                        />
                      </Card>

                      <Card
                        size="small"
                        title="问题标记数 Top 10 机型"
                        styles={{ body: { padding: 8 } }}
                      >
                        <Table
                          size="small"
                          pagination={false}
                          dataSource={top10Models}
                          columns={[
                            {
                              title: '机型',
                              dataIndex: 'model',
                              render: (v: string) => (
                                <Button
                                  type="link"
                                  size="small"
                                  style={{ padding: 0 }}
                                  onClick={() => { setModelFilter(v); setActiveTab('reviews'); }}
                                >
                                  {v}
                                </Button>
                              ),
                            },
                            {
                              title: '评分',
                              dataIndex: 'rating',
                              width: 68,
                              render: (v: number) => <Tag color={ratingColor(v)}>{v.toFixed(1)}</Tag>,
                            },
                            { title: '1-3星', dataIndex: 'star13Count', width: 56 },
                            { title: '4星', dataIndex: 'star4Count', width: 52 },
                            {
                              title: '标记数',
                              dataIndex: 'totalIssues',
                              width: 68,
                              render: (v: number) => <Text strong style={{ color: v >= 5 ? '#dc2626' : undefined }}>{v}</Text>,
                            },
                          ]}
                        />
                      </Card>
                    </Space>
                  </Col>
                </Row>
              ),
            },
            {
              key: 'models',
              label: `📋 机型评分与痛点明细 (${models.length})`,
              children: (
                <Table
                  size="small"
                  loading={loading}
                  dataSource={models}
                  pagination={false}
                  scroll={{ x: 1050 }}
                  columns={[
                    {
                      title: '机型型号',
                      dataIndex: 'model',
                      fixed: 'left',
                      width: 170,
                      render: (v: string) => (
                        <Button
                          type="link"
                          size="small"
                          style={{ padding: 0, fontWeight: 600 }}
                          onClick={() => { setModelFilter(v); setActiveTab('reviews'); }}
                        >
                          {v}
                        </Button>
                      ),
                    },
                    { title: '父ASIN', dataIndex: 'parentAsin', width: 115 },
                    {
                      title: '旗舰店评分',
                      dataIndex: 'rating',
                      width: 96,
                      sorter: (a: ModelStat, b: ModelStat) => a.rating - b.rating,
                      render: (v: number) => <Tag color={ratingColor(v)}>{v.toFixed(1)} ★</Tag>,
                    },
                    {
                      title: '评分数',
                      dataIndex: 'reviewCount',
                      width: 76,
                      sorter: (a: ModelStat, b: ModelStat) => a.reviewCount - b.reviewCount,
                    },
                    {
                      title: '30天销量',
                      dataIndex: 'sales30d',
                      width: 84,
                      sorter: (a: ModelStat, b: ModelStat) => a.sales30d - b.sales30d,
                    },
                    {
                      title: '采集数',
                      dataIndex: 'collectedCount',
                      width: 72,
                    },
                    {
                      title: '1-3星',
                      dataIndex: 'star13Count',
                      width: 68,
                      render: (v: number) => (v > 0 ? <Tag color="red">{v}</Tag> : 0),
                    },
                    {
                      title: '4星',
                      dataIndex: 'star4Count',
                      width: 62,
                    },
                    {
                      title: '问题标记合计',
                      dataIndex: 'totalIssues',
                      width: 105,
                      defaultSortOrder: 'descend',
                      sorter: (a: ModelStat, b: ModelStat) => a.totalIssues - b.totalIssues,
                      render: (v: number) => <Text strong style={{ color: v >= 5 ? '#dc2626' : undefined }}>{v}</Text>,
                    },
                    {
                      title: '核心痛点分布',
                      dataIndex: 'issues',
                      width: 280,
                      render: (issues: Record<string, number>) => {
                        const entries = Object.entries(issues || {}).sort((a, b) => b[1] - a[1]);
                        if (!entries.length) return <Text type="secondary">—</Text>;
                        return (
                          <Space size={[4, 4]} wrap>
                            {entries.map(([k, cnt]) => (
                              <Tag key={k} color={cnt >= 2 ? 'red' : 'orange'} style={{ margin: 0, fontSize: 11 }}>
                                {k} ×{cnt}
                              </Tag>
                            ))}
                          </Space>
                        );
                      },
                    },
                    {
                      title: '问题涉及 SKU',
                      dataIndex: 'issueSkus',
                      width: 240,
                      ellipsis: true,
                      render: (v: string) => <Tooltip title={v}><span>{v}</span></Tooltip>,
                    },
                  ]}
                />
              ),
            },
            {
              key: 'reviews',
              label: `📝 1-4星评价归类底表 (${reviews.length})`,
              children: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <Space wrap size={8}>
                    <Input
                      allowClear
                      size="small"
                      prefix={<SearchOutlined />}
                      placeholder="搜索 SKU / ASIN / 痛点 / 英文评价..."
                      style={{ width: 240 }}
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                    />
                    <Select
                      size="small"
                      style={{ width: 170 }}
                      value={modelFilter}
                      onChange={setModelFilter}
                      options={[
                        { value: 'ALL', label: '全部机型' },
                        ...modelOptions.map((m) => ({ value: m, label: m })),
                      ]}
                    />
                    <Select
                      size="small"
                      style={{ width: 120 }}
                      value={starFilter}
                      onChange={setStarFilter}
                      options={[
                        { value: 'ALL', label: '全部星级' },
                        { value: '1-3', label: '1-3 星差评' },
                        { value: '4', label: '4 星评价' },
                      ]}
                    />
                    <Select
                      size="small"
                      style={{ width: 110 }}
                      value={typeFilter}
                      onChange={setTypeFilter}
                      options={[
                        { value: 'ALL', label: '全部类型' },
                        { value: 'VP', label: 'VP (直购)' },
                        { value: 'VN', label: 'VN (Vine)' },
                      ]}
                    />
                    <Select
                      size="small"
                      style={{ width: 190 }}
                      value={tagFilter}
                      onChange={setTagFilter}
                      options={[
                        { value: 'ALL', label: '全部痛点标签' },
                        ...categories.map((c) => ({ value: c.name, label: `${c.name} (${c.count})` })),
                      ]}
                    />
                    {(modelFilter !== 'ALL' || starFilter !== 'ALL' || typeFilter !== 'ALL' || tagFilter !== 'ALL' || searchText) && (
                      <Button
                        size="small"
                        onClick={() => {
                          setModelFilter('ALL');
                          setStarFilter('ALL');
                          setTypeFilter('ALL');
                          setTagFilter('ALL');
                          setSearchText('');
                        }}
                      >
                        重置筛选
                      </Button>
                    )}
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      共 {filteredReviews.length} 条
                    </Text>
                  </Space>

                  <Table
                    size="small"
                    loading={loading}
                    dataSource={filteredReviews}
                    pagination={{ pageSize: 20, showSizeChanger: true }}
                    scroll={{ x: 1050 }}
                    columns={[
                      { title: '#', dataIndex: 'seq', width: 50 },
                      { title: '机型', dataIndex: 'model', width: 145, render: (v: string) => <Text strong>{v}</Text> },
                      { title: 'SKU', dataIndex: 'sku', width: 185, ellipsis: true },
                      {
                        title: '星级',
                        dataIndex: 'star',
                        width: 68,
                        render: (v: number) => <Tag color={starColor(v)}>{v} ★</Tag>,
                      },
                      {
                        title: '类型',
                        dataIndex: 'reviewType',
                        width: 64,
                        render: (v: string) => <Tag color={v === 'VP' ? 'blue' : 'purple'}>{v}</Tag>,
                      },
                      {
                        title: '归类问题标签',
                        dataIndex: 'tags',
                        width: 220,
                        render: (v: string) => {
                          const parts = String(v || '').split(/[；;]/).map((s) => s.trim()).filter(Boolean);
                          return (
                            <Space size={[4, 4]} wrap>
                              {parts.map((p) => (
                                <Tag
                                  key={p}
                                  color={p.includes('无负面') ? 'green' : 'volcano'}
                                  style={{ margin: 0, fontSize: 11 }}
                                >
                                  {p}
                                </Tag>
                              ))}
                            </Space>
                          );
                        },
                      },
                      {
                        title: '核心痛点中文提炼',
                        dataIndex: 'summaryCn',
                        width: 260,
                      },
                      {
                        title: '英文原文',
                        dataIndex: 'titleEn',
                        width: 110,
                        render: (_: any, rec: ReviewItem) => (
                          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setDetailReview(rec)}>
                            查看原文
                          </Button>
                        ),
                      },
                    ]}
                  />
                </div>
              ),
            },
          ]}
        />
      </Card>

      {/* 英文评价原文弹窗 */}
      <Modal
        open={!!detailReview}
        onCancel={() => setDetailReview(null)}
        footer={null}
        width={640}
        title={
          detailReview ? (
            <Space>
              <Tag color={starColor(detailReview.star)}>{detailReview.star} ★</Tag>
              <Tag color={detailReview.reviewType === 'VP' ? 'blue' : 'purple'}>{detailReview.reviewType}</Tag>
              <span>{detailReview.model}</span>
              <Text type="secondary" style={{ fontSize: 12 }}>{detailReview.childAsin}</Text>
            </Space>
          ) : null
        }
      >
        {detailReview && (
          <Space direction="vertical" style={{ width: '100%' }} size={10}>
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>SKU：{detailReview.sku}</Text>
            </div>
            <Alert
              type={detailReview.tags.includes('无负面') ? 'success' : 'warning'}
              showIcon
              icon={<ExclamationCircleOutlined />}
              message={detailReview.tags}
              description={detailReview.summaryCn}
            />
            <Card size="small" title={detailReview.titleEn || '(No Title)'}>
              <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                {detailReview.bodyEn || '(No Content)'}
              </Paragraph>
            </Card>
          </Space>
        )}
      </Modal>
    </div>
  );
}
