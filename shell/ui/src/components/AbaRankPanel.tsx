import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Input,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  FileExcelOutlined,
  InboxOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  RocketOutlined,
  SearchOutlined,
  SettingOutlined,
} from '@ant-design/icons';

const { Text, Title } = Typography;
const { Dragger } = Upload;

async function apiFetch(path: string, options?: RequestInit & { timeoutMs?: number }) {
  if (typeof window !== 'undefined' && typeof (window as any).__MCP_API_FETCH__ === 'function') {
    return (window as any).__MCP_API_FETCH__(path, options);
  }
  const timeoutMs = options?.timeoutMs ?? 120000;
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

interface RankRow {
  row: number;
  type: string;
  b1: number;
  b2: number;
  b3: number;
  b4: number;
  b5: number;
  b6: number;
  bestKw: string;
  bestRank: number;
  heatScore: number;
  totalTerms: number;
  heatRank: number | string;
  lastHeat: number;
  lastTotalTerms: number;
  lastRank: number;
  rankChange: string;
  estTotalVol: number;
  trafficRank: number | string;
}

interface DetailRow {
  row: number;
  abaRank: number;
  keyword: string;
  model: string;
  bucket: string;
  status: string;
  hit: string;
  estVol: number;
}

interface AbaRankState {
  sourcePath: string;
  sourceExists: boolean;
  sourceMtime: string;
  targetPath: string;
  targetExists: boolean;
  targetMtime: string;
  summary: {
    totalModels: number;
    activeModels: number;
    matchedTerms: number;
    unmatchedTerms: number;
    totalTerms: number;
  };
  ranks: RankRow[];
  detailPreview: DetailRow[];
  importResult?: {
    source: string;
    matchedTerms: number;
    unmatchedTerms: number;
    activeModels: number;
    backupPath: string;
    excelRecalc: boolean;
    elapsedMs: number;
  };
}

interface ModelRuleItem {
  model: string;
  phrases: string[];
  phraseCount: number;
}

interface AbaRulesState {
  models: ModelRuleItem[];
  excludeKeywords: string[];
  iphoneOnlyShort: string[];
  samsungOnlyShort: string[];
}

function AbaRankPanel() {
  const [state, setState] = useState<AbaRankState | null>(null);
  const [rules, setRules] = useState<AbaRulesState | null>(null);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [sourcePath, setSourcePath] = useState('');
  const [targetPath, setTargetPath] = useState('');
  const [searchText, setSearchText] = useState('');
  const [onlyActive, setOnlyActive] = useState(true);
  const [detailFilter, setDetailFilter] = useState('');
  const [ruleFilter, setRuleFilter] = useState('');
  const [lastImportMsg, setLastImportMsg] = useState<string>('');

  // 机型匹配词编辑弹窗
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingOldModel, setEditingOldModel] = useState<string | null>(null);
  const [editingModelName, setEditingModelName] = useState('');
  const [editingPhrasesText, setEditingPhrasesText] = useState('');
  const [editingIphoneShort, setEditingIphoneShort] = useState(false);
  const [savingRule, setSavingRule] = useState(false);

  // 排除词编辑弹窗
  const [exclModalOpen, setExclModalOpen] = useState(false);
  const [exclText, setExclText] = useState('');

  // 未匹配词快捷绑定弹窗
  const [bindModalOpen, setBindModalOpen] = useState(false);
  const [bindModel, setBindModel] = useState('');
  const [bindPhrase, setBindPhrase] = useState('');

  const loadRules = useCallback(async () => {
    try {
      const data: AbaRulesState = await apiFetch('/api/aba-rank/rules');
      setRules(data);
    } catch (e: any) {
      message.error(`加载机型匹配规则失败: ${e?.message || e}`);
    }
  }, []);

  const loadState = useCallback(async (sPath?: string, tPath?: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (tPath) qs.set('target_path', tPath);
      if (sPath) qs.set('source_path', sPath);
      const qstr = qs.toString() ? `?${qs.toString()}` : '';
      const data: AbaRankState = await apiFetch(`/api/aba-rank/state${qstr}`);
      setState(data);
      if (!sPath) setSourcePath(data.sourcePath);
      if (!tPath) setTargetPath(data.targetPath);
    } catch (e: any) {
      message.error(`加载排名数据失败: ${e?.message || e}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
    void loadRules();
  }, [loadState, loadRules]);

  const handleImport = async (fileBase64?: string, fileName?: string) => {
    setImporting(true);
    try {
      const res: AbaRankState = await apiFetch('/api/aba-rank/import', {
        method: 'POST',
        timeoutMs: 180000,
        body: JSON.stringify({
          source_path: sourcePath || undefined,
          target_path: targetPath || undefined,
          file_base64: fileBase64 || undefined,
          file_name: fileName || undefined,
          run_excel_recalc: true,
        }),
      });
      setState(res);
      if (res.importResult) {
        const ir = res.importResult;
        const msg = `导入「${ir.source}」完成（${(ir.elapsedMs / 1000).toFixed(1)}s）：匹配 ${ir.matchedTerms} 词 / 覆盖 ${ir.activeModels} 个机型，旧数据已归档至「上周数据」并自动重排热度榜`;
        setLastImportMsg(msg);
        message.success(msg);
      }
    } catch (e: any) {
      message.error(`导入失败: ${e?.message || e}`);
    } finally {
      setImporting(false);
    }
  };

  const handleOpenExcel = async () => {
    try {
      await apiFetch('/api/aba-rank/open-excel', {
        method: 'POST',
        body: JSON.stringify({ target_path: targetPath || undefined }),
      });
      message.success('已在系统默认程序中打开 Excel 总表');
    } catch (e: any) {
      message.error(`打开失败: ${e?.message || e}`);
    }
  };

  const openEditRule = (item?: ModelRuleItem) => {
    if (item) {
      setEditingOldModel(item.model);
      setEditingModelName(item.model);
      setEditingPhrasesText(item.phrases.join('\n'));
    } else {
      setEditingOldModel(null);
      setEditingModelName('');
      setEditingPhrasesText('');
    }
    setEditingIphoneShort(false);
    setEditModalOpen(true);
  };

  const handleSaveRule = async () => {
    const m = editingModelName.trim();
    if (!m) {
      message.warning('请输入机型名称（如 IP19ProMax）');
      return;
    }
    const phrases = editingPhrasesText
      .split(/[\n,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (phrases.length === 0) {
      message.warning('请至少填写一个识别匹配词');
      return;
    }
    setSavingRule(true);
    try {
      const updated: AbaRulesState = await apiFetch('/api/aba-rank/rules/model', {
        method: 'POST',
        body: JSON.stringify({
          model: m,
          old_model: editingOldModel,
          phrases,
          is_iphone_short: editingIphoneShort,
        }),
      });
      setRules(updated);
      setEditModalOpen(false);
      message.success(`已保存机型「${m}」的 ${phrases.length} 个匹配词（重新导入 ABA 文件即可生效）`);
    } catch (e: any) {
      message.error(`保存失败: ${e?.message || e}`);
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async (model: string) => {
    try {
      const updated: AbaRulesState = await apiFetch('/api/aba-rank/rules/delete', {
        method: 'POST',
        body: JSON.stringify({ model }),
      });
      setRules(updated);
      message.success(`已删除机型「${model}」`);
    } catch (e: any) {
      message.error(`删除失败: ${e?.message || e}`);
    }
  };

  const handleSaveExcludes = async () => {
    const list = exclText
      .split(/[\n,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    setSavingRule(true);
    try {
      const updated: AbaRulesState = await apiFetch('/api/aba-rank/rules/excludes', {
        method: 'POST',
        body: JSON.stringify({ exclude_keywords: list }),
      });
      setRules(updated);
      setExclModalOpen(false);
      message.success(`已更新 ${list.length} 个非手机排除词`);
    } catch (e: any) {
      message.error(`保存排除词失败: ${e?.message || e}`);
    } finally {
      setSavingRule(false);
    }
  };

  const handleBindSubmit = async () => {
    const m = bindModel.trim();
    const p = bindPhrase.trim().toLowerCase();
    if (!m || !p) {
      message.warning('请选择或输入机型，并确认匹配词');
      return;
    }
    const existing = rules?.models.find((x) => x.model === m);
    const merged = Array.from(new Set([...(existing?.phrases || []), p]));
    setSavingRule(true);
    try {
      const updated: AbaRulesState = await apiFetch('/api/aba-rank/rules/model', {
        method: 'POST',
        body: JSON.stringify({ model: m, phrases: merged }),
      });
      setRules(updated);
      setBindModalOpen(false);
      message.success(`已将「${p}」绑定到机型「${m}」，重新导入后生效`);
    } catch (e: any) {
      message.error(`绑定失败: ${e?.message || e}`);
    } finally {
      setSavingRule(false);
    }
  };

  const filteredRanks = useMemo(() => {
    const list = state?.ranks || [];
    const q = searchText.trim().toLowerCase();
    return list.filter((r) => {
      if (onlyActive && r.totalTerms <= 0) return false;
      if (!q) return true;
      return r.type.toLowerCase().includes(q) || r.bestKw.toLowerCase().includes(q);
    });
  }, [state, searchText, onlyActive]);

  const filteredDetails = useMemo(() => {
    const list = state?.detailPreview || [];
    const q = detailFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (d) =>
        (d.keyword || '').toLowerCase().includes(q) ||
        (d.model || '').toLowerCase().includes(q) ||
        (d.status || '').toLowerCase().includes(q)
    );
  }, [state, detailFilter]);

  const filteredRules = useMemo(() => {
    const list = rules?.models || [];
    const q = ruleFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (item) =>
        item.model.toLowerCase().includes(q) ||
        item.phrases.some((p) => p.toLowerCase().includes(q))
    );
  }, [rules, ruleFilter]);

  const topModel = state?.ranks?.[0];

  const rankColumns: any[] = [
    {
      title: '排名',
      dataIndex: 'heatRank',
      width: 66,
      fixed: 'left',
      align: 'center',
      render: (v: any) =>
        v ? (
          <Tag color={Number(v) <= 3 ? 'gold' : Number(v) <= 10 ? 'blue' : 'default'} style={{ margin: 0, fontWeight: 700 }}>
            #{v}
          </Tag>
        ) : (
          '—'
        ),
    },
    {
      title: '变化',
      dataIndex: 'rankChange',
      width: 72,
      align: 'center',
      render: (v: string) => {
        if (!v || v === '—') return <Text type="secondary">—</Text>;
        if (v === 'New') return <Tag color="purple" style={{ margin: 0 }}>New</Tag>;
        if (v.startsWith('↑')) return <Text style={{ color: '#16a34a', fontWeight: 600 }}>{v}</Text>;
        if (v.startsWith('↓')) return <Text style={{ color: '#dc2626', fontWeight: 600 }}>{v}</Text>;
        return v;
      },
    },
    {
      title: '机型 (type)',
      dataIndex: 'type',
      width: 145,
      fixed: 'left',
      render: (v: string) => <Text strong>{v}</Text>,
    },
    {
      title: '新热度指数',
      dataIndex: 'heatScore',
      width: 105,
      align: 'right',
      sorter: (a: RankRow, b: RankRow) => a.heatScore - b.heatScore,
      render: (v: number) => <Text strong style={{ color: '#2563eb' }}>{v.toFixed(1)}</Text>,
    },
    {
      title: '全词预估搜索量',
      dataIndex: 'estTotalVol',
      width: 130,
      align: 'right',
      sorter: (a: RankRow, b: RankRow) => a.estTotalVol - b.estTotalVol,
      render: (v: number) => (v ? v.toLocaleString() : '0'),
    },
    {
      title: '总词数',
      dataIndex: 'totalTerms',
      width: 78,
      align: 'right',
      sorter: (a: RankRow, b: RankRow) => a.totalTerms - b.totalTerms,
    },
    {
      title: 'Best_Kw',
      dataIndex: 'bestKw',
      width: 210,
      ellipsis: true,
    },
    {
      title: 'Best_Rank',
      dataIndex: 'bestRank',
      width: 96,
      align: 'right',
      sorter: (a: RankRow, b: RankRow) => (a.bestRank || 999999) - (b.bestRank || 999999),
      render: (v: number) => (v ? `#${v.toLocaleString()}` : '—'),
    },
    { title: '1-1万', dataIndex: 'b1', width: 68, align: 'right' },
    { title: '1-3万', dataIndex: 'b2', width: 68, align: 'right' },
    { title: '3-5万', dataIndex: 'b3', width: 68, align: 'right' },
    { title: '5-7万', dataIndex: 'b4', width: 68, align: 'right' },
    { title: '7-10万', dataIndex: 'b5', width: 72, align: 'right' },
    { title: '10-20万', dataIndex: 'b6', width: 76, align: 'right' },
    {
      title: '上周排名',
      dataIndex: 'lastRank',
      width: 82,
      align: 'right',
      render: (v: number) => (v ? `#${v}` : '—'),
    },
  ];

  const detailColumns: any[] = [
    { title: 'ABA排名', dataIndex: 'abaRank', width: 90, align: 'right', render: (v: number) => `#${v?.toLocaleString()}` },
    { title: '搜索词', dataIndex: 'keyword', width: 250, ellipsis: true },
    {
      title: '匹配型号',
      dataIndex: 'model',
      width: 140,
      render: (v: string) => (v && v !== '—' ? <Tag color="blue">{v}</Tag> : <Text type="secondary">—</Text>),
    },
    { title: '排名区间', dataIndex: 'bucket', width: 120 },
    {
      title: '匹配状态',
      dataIndex: 'status',
      width: 125,
      render: (v: string) => <Tag color={v === '唯一匹配' ? 'green' : 'default'}>{v}</Tag>,
    },
    { title: '命中型号词', dataIndex: 'hit', width: 125 },
    {
      title: '预估搜索量',
      dataIndex: 'estVol',
      width: 105,
      align: 'right',
      render: (v: number) => (v ? v.toLocaleString() : '0'),
    },
    {
      title: '操作',
      width: 110,
      render: (_: any, rec: DetailRow) =>
        rec.status !== '唯一匹配' ? (
          <Button
            size="small"
            type="link"
            icon={<LinkOutlined />}
            onClick={() => {
              setBindModel('');
              setBindPhrase(rec.keyword.replace(/\b(case|cases|phone|cover|with|for)\b/gi, '').replace(/\s+/g, ' ').trim());
              setBindModalOpen(true);
            }}
          >
            绑定机型
          </Button>
        ) : null,
    },
  ];

  const ruleColumns: any[] = [
    {
      title: '机型 (type)',
      dataIndex: 'model',
      width: 170,
      render: (v: string) => <Text strong>{v}</Text>,
    },
    {
      title: '识别匹配词',
      dataIndex: 'phrases',
      render: (list: string[]) =>
        list && list.length > 0 ? (
          <Space size={[4, 4]} wrap>
            {list.map((p) => (
              <Tag key={p} color="blue" style={{ margin: 0 }}>
                {p}
              </Tag>
            ))}
          </Space>
        ) : (
          <Text type="secondary">暂无匹配词（点击编辑添加）</Text>
        ),
    },
    {
      title: '词数',
      dataIndex: 'phraseCount',
      width: 70,
      align: 'center',
    },
    {
      title: '操作',
      width: 150,
      render: (_: any, item: ModelRuleItem) => (
        <Space size={4}>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEditRule(item)}>
            编辑
          </Button>
          <Popconfirm
            title={`确认删除机型「${item.model}」？`}
            onConfirm={() => void handleDeleteRule(item.model)}
          >
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Card size="small">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
          <div>
            <Title level={5} style={{ margin: 0 }}>
              美国站 ABA 搜索词机型热度排行
            </Title>
            <Text type="secondary" style={{ fontSize: 12 }}>
              导入 ABA 搜索词文件 → 自动归档旧数据至「上周数据」→ 匹配生成机型词表并按逐词连续流量自动重排 SearchTermRank
            </Text>
          </div>
          <Space wrap>
            <Button
              icon={<RocketOutlined />}
              loading={importing}
              onClick={() => void handleImport()}
            >
              一键导入默认 ABA 文件
            </Button>
            <Button icon={<FileExcelOutlined />} onClick={() => void handleOpenExcel()}>
              打开 Excel 总表
            </Button>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadState(sourcePath, targetPath)}>
              刷新
            </Button>
          </Space>
        </div>

        <Dragger
          accept=".xlsx"
          showUploadList={false}
          disabled={importing}
          beforeUpload={(file) => {
            const reader = new FileReader();
            reader.onload = () => {
              void handleImport(String(reader.result || ''), file.name);
            };
            reader.readAsDataURL(file);
            return false;
          }}
          style={{ padding: '6px 0' }}
        >
          <p className="ant-upload-drag-icon" style={{ marginBottom: 4 }}>
            <InboxOutlined />
          </p>
          <p className="ant-upload-text" style={{ fontSize: 14, marginBottom: 2 }}>
            {importing ? '正在解析 ABA 搜索词并更新排名总表，请稍候...' : '点击或拖拽 ABA 搜索词文件 (.xlsx) 到此处导入并自动更新排名'}
          </p>
          <p className="ant-upload-hint" style={{ fontSize: 12 }}>
            自动将旧榜归档至「上周数据」、按机型匹配词生成分布、并重算 SearchTermRank 新热度排名
          </p>
        </Dragger>

        <Row gutter={10} style={{ marginTop: 10 }}>
          <Col xs={24} md={12}>
            <Input
              size="small"
              addonBefore="默认 ABA 源"
              value={sourcePath}
              onChange={(e) => setSourcePath(e.target.value)}
              suffix={
                state?.sourceExists ? (
                  <Tag color="green" style={{ margin: 0 }}>就绪 {state.sourceMtime}</Tag>
                ) : (
                  <Tag color="red" style={{ margin: 0 }}>未找到</Tag>
                )
              }
            />
          </Col>
          <Col xs={24} md={12}>
            <Input
              size="small"
              addonBefore="目标排名表"
              value={targetPath}
              onChange={(e) => setTargetPath(e.target.value)}
              suffix={
                state?.targetExists ? (
                  <Tag color="blue" style={{ margin: 0 }}>更新于 {state.targetMtime}</Tag>
                ) : (
                  <Tag color="red" style={{ margin: 0 }}>未找到</Tag>
                )
              }
            />
          </Col>
        </Row>

        {lastImportMsg && (
          <Alert type="success" showIcon message={lastImportMsg} style={{ marginTop: 10 }} closable onClose={() => setLastImportMsg('')} />
        )}
      </Card>

      <Row gutter={10}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="有词覆盖机型"
              value={state?.summary.activeModels ?? 0}
              suffix={`/ ${state?.summary.totalModels ?? 0}`}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="已匹配搜索词"
              value={state?.summary.matchedTerms ?? 0}
              suffix={`/ ${state?.summary.totalTerms ?? 0}`}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="榜首机型"
              value={topModel?.type || '—'}
              valueStyle={{ fontSize: 18, color: '#2563eb' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="榜首热度指数"
              value={topModel?.heatScore ?? 0}
              precision={1}
              suffix={topModel ? `(${(topModel.estTotalVol / 10000).toFixed(1)}万)` : ''}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small">
        <Tabs
          items={[
            {
              key: 'rank',
              label: `机型热度排行 (${filteredRanks.length})`,
              children: (
                <div>
                  <Space style={{ marginBottom: 10 }} wrap>
                    <Input
                      allowClear
                      prefix={<SearchOutlined />}
                      placeholder="搜索机型或 Best_Kw..."
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      style={{ width: 240 }}
                    />
                    <Button
                      size="small"
                      type={onlyActive ? 'primary' : 'default'}
                      onClick={() => setOnlyActive((v) => !v)}
                    >
                      {onlyActive ? '仅显示有词机型' : `显示全部 ${state?.summary.totalModels ?? ''} 个机型`}
                    </Button>
                  </Space>
                  <Table
                    size="small"
                    rowKey="type"
                    loading={loading || importing}
                    dataSource={filteredRanks}
                    columns={rankColumns}
                    scroll={{ x: 1350, y: 500 }}
                    pagination={{ pageSize: 50, showSizeChanger: true }}
                  />
                </div>
              ),
            },
            {
              key: 'detail',
              label: `搜索词分布预览 (前400条)`,
              children: (
                <div>
                  <Input
                    allowClear
                    prefix={<SearchOutlined />}
                    placeholder="过滤搜索词、匹配型号或状态..."
                    value={detailFilter}
                    onChange={(e) => setDetailFilter(e.target.value)}
                    style={{ width: 280, marginBottom: 10 }}
                  />
                  <Table
                    size="small"
                    rowKey="row"
                    loading={loading || importing}
                    dataSource={filteredDetails}
                    columns={detailColumns}
                    scroll={{ x: 1060, y: 500 }}
                    pagination={{ pageSize: 50 }}
                  />
                </div>
              ),
            },
            {
              key: 'rules',
              label: `机型匹配词编辑 (${rules?.models.length ?? 0})`,
              children: (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                    <Input
                      allowClear
                      prefix={<SearchOutlined />}
                      placeholder="搜索机型或匹配词（如 18 pro max）..."
                      value={ruleFilter}
                      onChange={(e) => setRuleFilter(e.target.value)}
                      style={{ width: 280 }}
                    />
                    <Space>
                      <Button
                        icon={<SettingOutlined />}
                        onClick={() => {
                          setExclText((rules?.excludeKeywords || []).join(', '));
                          setExclModalOpen(true);
                        }}
                      >
                        排除词 ({rules?.excludeKeywords.length ?? 0})
                      </Button>
                      <Button type="primary" icon={<PlusOutlined />} onClick={() => openEditRule()}>
                        新增机型识别
                      </Button>
                    </Space>
                  </div>
                  <Table
                    size="small"
                    rowKey="model"
                    dataSource={filteredRules}
                    columns={ruleColumns}
                    scroll={{ y: 500 }}
                    pagination={{ pageSize: 50, showSizeChanger: true }}
                  />
                </div>
              ),
            },
          ]}
        />
      </Card>

      {/* 新增/编辑机型匹配词弹窗 */}
      <Modal
        title={editingOldModel ? `编辑机型识别：${editingOldModel}` : '新增机型识别'}
        open={editModalOpen}
        onCancel={() => setEditModalOpen(false)}
        onOk={() => void handleSaveRule()}
        confirmLoading={savingRule}
        okText="保存"
        cancelText="取消"
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <div>
            <Text strong>机型名称 (写入 SearchTermRank 的 type 列)</Text>
            <Input
              placeholder="例如：IP19ProMax 或 S27Ultra"
              value={editingModelName}
              onChange={(e) => setEditingModelName(e.target.value)}
              style={{ marginTop: 4 }}
            />
          </div>
          <div>
            <Text strong>识别匹配词（每行一个或逗号分隔，自动忽略大小写）</Text>
            <Input.TextArea
              rows={5}
              placeholder={'例如：\n19 pro max\n19 promax\n19pro max'}
              value={editingPhrasesText}
              onChange={(e) => setEditingPhrasesText(e.target.value)}
              style={{ marginTop: 4 }}
            />
          </div>
          <Checkbox
            checked={editingIphoneShort}
            onChange={(e) => setEditingIphoneShort(e.target.checked)}
          >
            属于 iPhone 纯数字/短词（自动排除含 samsung / galaxy / pixel / moto 的词）
          </Checkbox>
        </Space>
      </Modal>

      {/* 排除词弹窗 */}
      <Modal
        title="编辑非手机排除词"
        open={exclModalOpen}
        onCancel={() => setExclModalOpen(false)}
        onOk={() => void handleSaveExcludes()}
        confirmLoading={savingRule}
        okText="保存"
        cancelText="取消"
      >
        <Text type="secondary" style={{ fontSize: 12 }}>
          包含以下关键词的搜索词将被直接跳过，不参与任何手机型号匹配（逗号或换行分隔）：
        </Text>
        <Input.TextArea
          rows={6}
          value={exclText}
          onChange={(e) => setExclText(e.target.value)}
          style={{ marginTop: 8 }}
        />
      </Modal>

      {/* 未匹配词快捷绑定弹窗 */}
      <Modal
        title="绑定搜索词到机型"
        open={bindModalOpen}
        onCancel={() => setBindModalOpen(false)}
        onOk={() => void handleBindSubmit()}
        confirmLoading={savingRule}
        okText="绑定"
        cancelText="取消"
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <div>
            <Text strong>目标机型（可选择已有机型或直接输入新机型名）</Text>
            <Select
              showSearch
              style={{ width: '100%', marginTop: 4 }}
              placeholder="选择或搜索机型..."
              value={bindModel || undefined}
              onChange={(v) => setBindModel(v)}
              onSearch={(v) => {
                if (v && !rules?.models.some((x) => x.model === v)) setBindModel(v);
              }}
              options={(rules?.models || []).map((m) => ({ label: m.model, value: m.model }))}
            />
            <Input
              size="small"
              placeholder="或直接输入新机型名称..."
              value={bindModel}
              onChange={(e) => setBindModel(e.target.value)}
              style={{ marginTop: 6 }}
            />
          </div>
          <div>
            <Text strong>识别匹配词</Text>
            <Input
              value={bindPhrase}
              onChange={(e) => setBindPhrase(e.target.value)}
              placeholder="输入要识别的型号关键词"
              style={{ marginTop: 4 }}
            />
          </div>
        </Space>
      </Modal>
    </div>
  );
}

export default React.memo(AbaRankPanel);
