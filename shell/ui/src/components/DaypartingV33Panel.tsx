import React, { useEffect, useMemo, useState } from 'react';
import {
  Card, Row, Col, Statistic, Tag, Select, Switch, Button, Table, Space,
  Typography, Alert, Upload, message, Tooltip, Segmented,
} from 'antd';
import { CopyOutlined, UploadOutlined, CheckCircleOutlined } from '@ant-design/icons';
import {
  UP_1127_HOURLY,
  ALL_1127_HOURLY,
  UP_14D_HOURLY,
  UP_1205_1217_HOURLY,
  UP_1207_1220_HOURLY,
  UP_1207_1220_WEEKDAYS,
} from './DaypartingPerfData';
import { CyberHourlyWave } from './CyberHudCharts';

const { Text } = Typography;

interface V33DimensionDef {
  key: string;
  label: string;
  hoursLabel: string;
  hours: number[];
  t3Base: number;
  t6Base: number;
  color: string;
  bgColor: string;
  note: string;
}

const V33_DIMENSIONS: V33DimensionDef[] = [
  {
    key: 'early_morning',
    label: '早间降10%',
    hoursLabel: '05:00–07:59 (3h)',
    hours: [5, 6, 7],
    t3Base: 1.02,
    t6Base: 1.02,
    color: '#0284c7',
    bgColor: '#e0f2fe',
    note: 'v50：在18号 1.13 基础上降 10% → 1.02（85折 T1=0.91 / 80折 T3=0.82）削52% TACoS虚耗',
  },
  {
    key: 'day_core',
    label: '上午黄金提5%',
    hoursLabel: '08:00–11:59 (4h)',
    hours: [8, 9, 10, 11],
    t3Base: 1.19,
    t6Base: 1.19,
    color: '#15803d',
    bgColor: '#dcfce7',
    note: 'v49：在18号 1.13 基础上提 5% → 1.19（85折 T1=1.07 / 80折 T3=0.95）',
  },
  {
    key: 'noon',
    label: '午间降5%',
    hoursLabel: '12:00–14:59 (3h)',
    hours: [12, 13, 14],
    t3Base: 1.07,
    t6Base: 1.07,
    color: '#0d9488',
    bgColor: '#ccfbf1',
    note: 'v49：在18号 1.13 基础上降 5% → 1.07（85折 T1=0.96 / 80折 T3=0.86）',
  },
  {
    key: 'aft_early',
    label: '下午初段提至1.04',
    hoursLabel: '15:00–16:59 (2h)',
    hours: [15, 16],
    t3Base: 1.04,
    t6Base: 1.04,
    color: '#2563eb',
    bgColor: '#dbeafe',
    note: 'v50：15–16 实测 TACOS 30.1% 利润垫厚，从 1.00 提至 1.04（85折 T1=0.93 / 80折 T3=0.83）',
  },
  {
    key: 'aft_peak',
    label: '下午高峰17点',
    hoursLabel: '17:00–17:59 (1h)',
    hours: [17],
    t3Base: 1.08,
    t6Base: 1.08,
    color: '#7c3aed',
    bgColor: '#ede9fe',
    note: '沿用18号 v38 基准 1.08（85折 T1=0.97 / 80折 T3=0.86）',
  },
  {
    key: 'evening',
    label: '晚间提至0.95',
    hoursLabel: '18:00–20:59 (3h)',
    hours: [18, 19, 20],
    t3Base: 0.95,
    t6Base: 0.95,
    color: '#b45309',
    bgColor: '#fef3c7',
    note: 'v50：18–20 实测 TACOS 30.8%，从 0.90 提至 0.95（85折 T1=0.85 / 80折 T3=0.76）',
  },
  {
    key: 'night',
    label: '跨零点夜间保护',
    hoursLabel: '21:00–04:59 (8h)',
    hours: [21, 22, 23, 0, 1, 2, 3, 4],
    t3Base: 0.75,
    t6Base: 0.75,
    color: '#475569',
    bgColor: '#e2e8f0',
    note: '沿用18号 v38 基准 0.75（85折 T1=0.67 / 80折 T3=0.60）',
  },
];

const V33_TIERS = [
  { idx: 1, name: '第1档｜强扩量 (ROAS ≥ 2.00)', prop: 1.055, tagColor: 'green' },
  { idx: 2, name: '第2档｜稳扩量 (1.80–2.00)', prop: 1.028, tagColor: 'cyan' },
  { idx: 3, name: '第3档｜基准组 (1.60–1.80)', prop: 1.000, tagColor: 'blue' },
  { idx: 4, name: '第4档｜轻控费 (1.40–1.60)', prop: 0.972, tagColor: 'orange' },
  { idx: 5, name: '第5档｜重控费 (ROAS < 1.40)', prop: 0.910, tagColor: 'red' },
  { idx: 6, name: '第6档｜新品观察 (已对齐 1.8–1.6 第3档)', prop: 1.000, tagColor: 'purple' },
];

type DiscountMode = number | 'v39_hybrid';

const DISCOUNT_OPTIONS: Array<{ value: DiscountMode; label: string }> = [
  { value: 0.85, label: '85折 (85% · 1–2档放量)' },
  { value: 0.8, label: '80折 (80% · 3–4/6档控费)' },
  { value: 0.75, label: '75折 (75% · 第5档止血)' },
  { value: 'v39_hybrid', label: 'v39 90-85 混搭 (历史)' },
  { value: 0.65, label: '65折 (65%)' },
  { value: 0.6, label: '60折 (60%)' },
  { value: 0.55, label: '55折 (55%)' },
  { value: 0.5, label: '50折 (50%)' },
];

const WEEK_ROWS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];

function round2(n: number): number {
  return Math.round((n + 1e-9) * 100) / 100;
}

function getDimForHour(h: number): V33DimensionDef {
  return V33_DIMENSIONS.find((d) => d.hours.includes(h)) ?? V33_DIMENSIONS[3];
}

function getDiscountForDim(dimKey: string, mode: DiscountMode): number {
  if (mode === 'v39_hybrid') {
    return dimKey === 'day_core' || dimKey === 'evening' ? 0.9 : 0.85;
  }
  return mode;
}

function formatDiscountLabel(mode: DiscountMode): string {
  return mode === 'v39_hybrid' ? 'v39 90-85混搭' : `${Math.round(mode * 100)}%`;
}

function parseCsvLine(line: string): string[] {
  const res: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      res.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  res.push(cur);
  return res;
}

interface HourlyPerf {
  impr: number;
  clk: number;
  spd: number;
  ord: number;
  sal: number;
}

export const DaypartingV33Panel: React.FC = () => {
  const [selectedTier, setSelectedTier] = useState<number>(3);
  const [discount, setDiscount] = useState<DiscountMode>(0.85);
  const [sundayEnabled, setSundayEnabled] = useState<boolean>(true);
  const [onlyUpPrefix, setOnlyUpPrefix] = useState<boolean>(true);
  const [perfDataset, setPerfDataset] = useState<'up1207' | 'up1205' | 'up1127' | 'all1127' | 'up14d'>('up1207');
  const [csvAggregates, setCsvAggregates] = useState<{
    all: Record<number, HourlyPerf>;
    up: Record<number, HourlyPerf>;
    allMatched: number;
    upMatched: number;
  } | null>(null);
  const [csvName, setCsvName] = useState<string>('');

  const tierObj = V33_TIERS.find((t) => t.idx === selectedTier) ?? V33_TIERS[2];
  const hourlyPerf = csvAggregates ? (onlyUpPrefix ? csvAggregates.up : csvAggregates.all) : null;
  const csvMatchedRows = csvAggregates ? (onlyUpPrefix ? csvAggregates.upMatched : csvAggregates.allMatched) : 0;

  const matrixRows = useMemo(() => {
    return WEEK_ROWS.map((dayName, dayIdx) => {
      const sunMult = sundayEnabled && dayIdx === 6 ? 0.95 : 1.0;
      const row: Record<string, string | number> = { key: dayIdx, dayName };
      for (let h = 0; h < 24; h++) {
        const dim = getDimForHour(h);
        const base = selectedTier === 6 ? dim.t6Base : dim.t3Base * tierObj.prop;
        row[`h${h}`] = round2(base * sunMult * getDiscountForDim(dim.key, discount));
      }
      return row;
    });
  }, [selectedTier, tierObj.prop, sundayEnabled, discount]);

  const handleCopySparkX = async () => {
    const tsv = matrixRows
      .map((r) => Array.from({ length: 24 }, (_, h) => Number(r[`h${h}`]).toFixed(2)).join('\t'))
      .join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      message.success(`已复制 ${tierObj.name} (${formatDiscountLabel(discount)}) 7×24 矩阵，可直接粘贴至 SparkX`);
    } catch {
      message.error('剪贴板写入失败，请检查浏览器权限');
    }
  };

  const handleCsvUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = String(e.target?.result || '');
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) {
        message.warning('CSV 行数不足');
        return;
      }
      const createEmptyHourly = (): Record<number, HourlyPerf> => {
        const map: Record<number, HourlyPerf> = {};
        for (let h = 0; h < 24; h++) map[h] = { impr: 0, clk: 0, spd: 0, ord: 0, sal: 0 };
        return map;
      };
      const all = createEmptyHourly();
      const up = createEmptyHourly();
      let allMatched = 0;
      let upMatched = 0;
      for (let i = 1; i < lines.length; i++) {
        const r = parseCsvLine(lines[i]);
        if (r.length < 22) continue;
        const hr = parseInt((r[2] || '0').split(':')[0], 10);
        if (Number.isNaN(hr) || hr < 0 || hr > 23) continue;
        const values = {
          impr: parseInt(r[13] || '0', 10) || 0,
          clk: parseInt(r[14] || '0', 10) || 0,
          spd: parseFloat((r[16] || '0').replace(/[$,]/g, '')) || 0,
          ord: parseInt(r[18] || '0', 10) || 0,
          sal: parseFloat((r[21] || '0').replace(/[$,]/g, '')) || 0,
        };
        for (const key of Object.keys(values) as Array<keyof HourlyPerf>) {
          all[hr][key] += values[key];
        }
        allMatched++;
        if ((r[5] || '').startsWith('UP-')) {
          for (const key of Object.keys(values) as Array<keyof HourlyPerf>) {
            up[hr][key] += values[key];
          }
          upMatched++;
        }
      }
      setCsvName(file.name);
      setCsvAggregates({ all, up, allMatched, upMatched });
      message.success(`已解析 ${file.name}（识别 ${allMatched} 条小时记录）`);
    };
    reader.readAsText(file, 'utf-8');
    return false;
  };

  const dimPerfRows = useMemo(() => {
    if (!hourlyPerf) return [];
    const totalSpd = Object.values(hourlyPerf).reduce((a, b) => a + b.spd, 0);
    return V33_DIMENSIONS.map((d) => {
      const agg = d.hours.reduce(
        (acc, h) => ({
          impr: acc.impr + hourlyPerf[h].impr,
          clk: acc.clk + hourlyPerf[h].clk,
          spd: acc.spd + hourlyPerf[h].spd,
          ord: acc.ord + hourlyPerf[h].ord,
          sal: acc.sal + hourlyPerf[h].sal,
        }),
        { impr: 0, clk: 0, spd: 0, ord: 0, sal: 0 }
      );
      return {
        key: d.key,
        label: `${d.label} (${d.hoursLabel})`,
        mult: d.t3Base,
        clk: agg.clk,
        spd: agg.spd,
        spdShare: totalSpd > 0 ? (agg.spd / totalSpd) * 100 : 0,
        cpc: agg.clk > 0 ? agg.spd / agg.clk : 0,
        ord: agg.ord,
        cvr: agg.clk > 0 ? (agg.ord / agg.clk) * 100 : 0,
        sal: agg.sal,
        roas: agg.spd > 0 ? agg.sal / agg.spd : 0,
      };
    });
  }, [hourlyPerf]);

  useEffect(() => {
    const currentDimensions = V33_DIMENSIONS.map((d) => ({
      name: d.label,
      hours: d.hours,
      baseMultiplier: round2((selectedTier === 6 ? d.t6Base : d.t3Base * tierObj.prop) * getDiscountForDim(d.key, discount)),
    }));
    const context = {
      source: csvName ? '本地解析的 Amazon Sponsored Products 分时 CSV 汇总' : 'v39 90-85 混搭冲量版内置倍率参数，尚无 CSV 实测数据',
      dateRange: '未从 CSV 汇总中提取日期，不能据此判断覆盖天数',
      timezone: '未确认；hour 按源 CSV 的小时字段处理，不推断为美西或北京时区',
      metricDefinitions: { cpc: 'spend / clicks', cvrPct: 'orders / clicks × 100', roas: 'sales / spend' },
      csvMatchedRows,
      filter: onlyUpPrefix ? '仅包含广告活动名称以 UP- 开头的行' : '包含全部广告活动行',
      selectedTier: { number: selectedTier, name: tierObj.name, coefficient: tierObj.prop },
      discount,
      sundayMultiplierEnabled: sundayEnabled,
      dimensions: currentDimensions,
      dimensionPerformance: hourlyPerf ? dimPerfRows.map((row) => ({
        period: row.label,
        clicks: row.clk,
        spend: round2(row.spd),
        spendSharePct: round2(row.spdShare),
        cpc: round2(row.cpc),
        orders: row.ord,
        cvrPct: round2(row.cvr),
        sales: round2(row.sal),
        roas: round2(row.roas),
      })) : [],
      hourlyPerformance: hourlyPerf ? Object.entries(hourlyPerf).map(([hour, perf]) => ({
        hour: Number(hour),
        impressions: perf.impr,
        clicks: perf.clk,
        spend: round2(perf.spd),
        orders: perf.ord,
        sales: round2(perf.sal),
      })) : [],
    };

    window.dispatchEvent(new CustomEvent('discover-amzn:ai-context', {
      detail: {
        moduleKey: 'dayparting',
        context: JSON.stringify(context),
        sourceLabel: csvName ? `${csvName} · ${csvMatchedRows} 条` : 'v39 90-85 混搭倍率参数',
        hasUploadedData: Boolean(csvName),
      },
    }));
  }, [csvName, csvMatchedRows, onlyUpPrefix, selectedTier, tierObj.name, tierObj.prop, discount, sundayEnabled, hourlyPerf, dimPerfRows]);

  const matrixColumns = useMemo(() => {
    const cols: Array<Record<string, unknown>> = [
      {
        title: '星期',
        dataIndex: 'dayName',
        key: 'dayName',
        fixed: 'left',
        width: 78,
        render: (v: string) => <Text strong>{v}</Text>,
      },
    ];
    for (let h = 0; h < 24; h++) {
      const dim = getDimForHour(h);
      cols.push({
        title: `${h.toString().padStart(2, '0')}`,
        dataIndex: `h${h}`,
        key: `h${h}`,
        width: 50,
        align: 'center',
        onHeaderCell: () => ({ style: { background: dim.color, color: '#fff', padding: '4px 2px', fontSize: 12 } }),
        onCell: () => ({ style: { background: dim.bgColor, padding: '4px 2px', fontSize: 12 } }),
        render: (val: number) => <span>{Number(val).toFixed(2)}</span>,
      });
    }
    return cols;
  }, []);

  const builtinHourlyRows = useMemo(() => {
    const src =
      perfDataset === 'up1207'
        ? UP_1207_1220_HOURLY
        : perfDataset === 'up1205'
          ? UP_1205_1217_HOURLY
          : perfDataset === 'up1127'
            ? UP_1127_HOURLY
            : perfDataset === 'all1127'
              ? ALL_1127_HOURLY
              : UP_14D_HOURLY;
    const totalSpd = src.reduce((a, b) => a + b.spd, 0);
    return src.map((r) => {
      const dim = getDimForHour(r.h);
      const mult = round2((selectedTier === 6 ? dim.t6Base : dim.t3Base * tierObj.prop) * getDiscountForDim(dim.key, discount));
      return {
        key: r.h,
        hourStr: `${String(r.h).padStart(2, '0')}:00`,
        dimLabel: dim.label,
        dimColor: dim.color,
        mult,
        impr: r.impr,
        clk: r.clk,
        spd: r.spd,
        spdShare: totalSpd > 0 ? (r.spd / totalSpd) * 100 : 0,
        cpc: r.clk > 0 ? r.spd / r.clk : 0,
        ord: r.ord,
        cvr: r.clk > 0 ? (r.ord / r.clk) * 100 : 0,
        sal: r.sal,
        roas: r.spd > 0 ? r.sal / r.spd : 0,
      };
    });
  }, [perfDataset, selectedTier, tierObj.prop, discount]);

  const builtinWeekdayRows = useMemo(() => {
    const totalSpd = UP_1207_1220_WEEKDAYS.reduce((a, b) => a + b.spd, 0);
    return UP_1207_1220_WEEKDAYS.map((w) => ({
      key: w.day,
      day: w.day,
      days: w.days,
      impr: w.impr,
      clk: w.clk,
      spd: w.spd,
      spdShare: totalSpd > 0 ? (w.spd / totalSpd) * 100 : 0,
      dailySpd: w.spd / w.days,
      ord: w.ord,
      cpc: w.clk > 0 ? w.spd / w.clk : 0,
      cvr: w.clk > 0 ? (w.ord / w.clk) * 100 : 0,
      sal: w.sal,
      roas: w.spd > 0 ? w.sal / w.spd : 0,
      ruleNote: w.day === '星期日' ? '周日 ×0.95 控费' : '周一至周六同频',
    }));
  }, []);

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        message="v50 18号基线精调版（05–07: 1.02 / 08–11: 1.19 / 12–14: 1.07 / 15–16: 1.04 / 17: 1.08 / 18–20: 0.95 / 21–04: 0.75）"
        description="基于 12/18 v38 曲线：05–07 降10%(1.02)、08–11 提5%(1.19)、12–14 降5%(1.07)、15–16 提至1.04、18–20 提至0.95；执行 1–2档 85折 / 3–4&6档 80折 / 5档 75折分层结构。"
      />

      <Row gutter={[12, 12]}>
        {V33_DIMENSIONS.map((d) => (
          <Col xs={24} sm={12} lg={6} key={d.key}>
            <Card size="small" style={{ borderTop: `3px solid ${d.color}` }}>
              <Space direction="vertical" size={2} style={{ width: '100%' }}>
                <Text strong style={{ color: d.color }}>{d.label}</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>{d.hoursLabel}</Text>
                <Statistic
                  value={round2((selectedTier === 6 ? d.t6Base : d.t3Base * tierObj.prop) * getDiscountForDim(d.key, discount))}
                  precision={2}
                  suffix={<Text type="secondary" style={{ fontSize: 12 }}>倍 (T{selectedTier})</Text>}
                />
                <Text type="secondary" style={{ fontSize: 11 }}>{d.note}</Text>
              </Space>
            </Card>
          </Col>
        ))}
      </Row>

      <Card
        title="7×24 分时倍率矩阵（SparkX 一键复制）"
        size="small"
        extra={
          <Button icon={<CopyOutlined />} type="primary" onClick={handleCopySparkX}>
            复制 7×24 矩阵 (TSV)
          </Button>
        }
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <span>活动档位：</span>
          <Segmented
            value={selectedTier}
            onChange={(v) => setSelectedTier(Number(v))}
            options={V33_TIERS.map((t) => ({ label: `第${t.idx}档`, value: t.idx }))}
          />
          <Tag color={tierObj.tagColor}>{tierObj.name}</Tag>
          <span>折扣模板：</span>
          <Select
            value={discount}
            onChange={setDiscount}
            options={DISCOUNT_OPTIONS}
            style={{ width: 210 }}
          />
          <Tooltip title="周日全时段乘以 0.95">
            <Space>
              <span>周日 ×0.95：</span>
              <Switch checked={sundayEnabled} onChange={setSundayEnabled} size="small" />
            </Space>
          </Tooltip>
        </Space>

        <Table
          size="small"
          pagination={false}
          scroll={{ x: 1300 }}
          dataSource={matrixRows}
          columns={matrixColumns}
        />
      </Card>

      <Card
        title="最新 24 小时分时表现（12/07–12/20 UPBestKS 14天实测 vs 历史基准）"
        size="small"
        extra={
          <Segmented
            size="small"
            value={perfDataset}
            onChange={(v) => setPerfDataset(v as 'up1207' | 'up1205' | 'up1127' | 'all1127' | 'up14d')}
            options={[
              { label: '12/07–12/20 (UP)', value: 'up1207' },
              { label: '12/05–12/17 (UP)', value: 'up1205' },
              { label: '11/27 黑五 (UP)', value: 'up1127' },
              { label: '11/27 黑五 (全店)', value: 'all1127' },
            ]}
          />
        }
      >
        <CyberHourlyWave
          title={`V50 分时调价全息波形 · ${tierObj.name} (${formatDiscountLabel(discount)})`}
          subtitle="电光青波形随档位/折扣实时联动，紫色热力柱叠加历史每小时订单分布（悬停节点查看详情）"
          points={builtinHourlyRows.map((r) => ({
            hour: r.key,
            mult: r.mult,
            orders: r.ord,
            roas: r.roas,
            color: r.dimColor,
          }))}
        />
        <Table
          size="small"
          pagination={false}
          scroll={{ x: 900, y: 360 }}
          dataSource={builtinHourlyRows}
          columns={[
            { title: '小时', dataIndex: 'hourStr', key: 'hourStr', width: 65, fixed: 'left', render: (v: string) => <Text strong>{v}</Text> },
            {
              title: '所属维度',
              dataIndex: 'dimLabel',
              key: 'dimLabel',
              width: 120,
              render: (v: string, r: { dimColor: string }) => <Tag color={r.dimColor}>{v}</Tag>,
            },
            { title: `v39倍率(T${selectedTier})`, dataIndex: 'mult', key: 'mult', width: 90, render: (v: number) => v.toFixed(2) },
            { title: '展示量', dataIndex: 'impr', key: 'impr', width: 80, render: (v: number) => v.toLocaleString() },
            { title: '点击', dataIndex: 'clk', key: 'clk', width: 65 },
            { title: '花费($)', dataIndex: 'spd', key: 'spd', width: 85, render: (v: number) => `$${v.toFixed(2)}` },
            { title: '占比', dataIndex: 'spdShare', key: 'spdShare', width: 65, render: (v: number) => `${v.toFixed(1)}%` },
            { title: 'CPC', dataIndex: 'cpc', key: 'cpc', width: 70, render: (v: number) => `$${v.toFixed(2)}` },
            { title: '订单', dataIndex: 'ord', key: 'ord', width: 60 },
            { title: 'CVR', dataIndex: 'cvr', key: 'cvr', width: 70, render: (v: number) => `${v.toFixed(1)}%` },
            { title: '销售额($)', dataIndex: 'sal', key: 'sal', width: 85, render: (v: number) => `$${v.toFixed(2)}` },
            {
              title: 'ROAS',
              dataIndex: 'roas',
              key: 'roas',
              width: 75,
              render: (v: number, r: { spd: number }) => (
                <Text strong style={{ color: r.spd === 0 ? undefined : v >= 2.0 ? '#15803d' : v >= 1.4 ? '#d97706' : '#cf1322' }}>
                  {v.toFixed(2)}
                </Text>
              ),
            },
          ]}
        />
      </Card>

      <Card
        title="按星期表现汇总（周一至周日 · 12/07–12/20 完整 14 天 UPBestKS）"
        size="small"
        extra={<Tag color="blue">周一至周六同频 · 周日 ×0.95</Tag>}
      >
        <Table
          size="small"
          pagination={false}
          scroll={{ x: 860 }}
          dataSource={builtinWeekdayRows}
          columns={[
            { title: '星期', dataIndex: 'day', key: 'day', width: 80, render: (v: string) => <Text strong>{v}</Text> },
            { title: '天数', dataIndex: 'days', key: 'days', width: 55 },
            { title: '展示量', dataIndex: 'impr', key: 'impr', width: 90, render: (v: number) => v.toLocaleString() },
            { title: '点击', dataIndex: 'clk', key: 'clk', width: 65 },
            { title: '花费($)', dataIndex: 'spd', key: 'spd', width: 85, render: (v: number) => `$${v.toFixed(2)}` },
            { title: '花费占比', dataIndex: 'spdShare', key: 'spdShare', width: 80, render: (v: number) => `${v.toFixed(1)}%` },
            { title: '日均花费', dataIndex: 'dailySpd', key: 'dailySpd', width: 85, render: (v: number) => `$${v.toFixed(2)}` },
            { title: '订单', dataIndex: 'ord', key: 'ord', width: 60 },
            { title: 'CPC', dataIndex: 'cpc', key: 'cpc', width: 70, render: (v: number) => `$${v.toFixed(2)}` },
            { title: 'CVR', dataIndex: 'cvr', key: 'cvr', width: 70, render: (v: number) => `${v.toFixed(2)}%` },
            { title: '销售额($)', dataIndex: 'sal', key: 'sal', width: 90, render: (v: number) => `$${v.toFixed(2)}` },
            {
              title: 'ROAS',
              dataIndex: 'roas',
              key: 'roas',
              width: 70,
              render: (v: number) => <Text strong style={{ color: v >= 1.55 ? '#15803d' : '#d97706' }}>{v.toFixed(2)}</Text>,
            },
            { title: '调价规则', dataIndex: 'ruleNote', key: 'ruleNote', width: 120 },
          ]}
        />
      </Card>

      <Card
        title="分时段广告 CSV 实测归因对照"
        size="small"
        extra={
          <Space>
            <Switch
              checked={onlyUpPrefix}
              onChange={setOnlyUpPrefix}
              checkedChildren="仅 UP-"
              unCheckedChildren="全店"
            />
            <Upload accept=".csv" showUploadList={false} beforeUpload={handleCsvUpload}>
              <Button icon={<UploadOutlined />}>上传分时段广告 CSV</Button>
            </Upload>
          </Space>
        }
      >
        {!hourlyPerf ? (
          <Text type="secondary">
            上传亚马逊「商品推广_广告活动_报告」分时段 CSV，即可按 v39 五大维度自动汇总展示点击、花费、CPC、订单、CVR 与 ROAS。
          </Text>
        ) : (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Tag icon={<CheckCircleOutlined />} color="success">
              已加载：{csvName}（{onlyUpPrefix ? '仅 UP- 广告系列' : '全店广告系列'}）
            </Tag>
            <Table
              size="small"
              pagination={false}
              dataSource={dimPerfRows}
              columns={[
                { title: 'v39 维度时段', dataIndex: 'label', key: 'label' },
                { title: 'v39基准', dataIndex: 'mult', key: 'mult', render: (v: number) => v.toFixed(2) },
                { title: '点击', dataIndex: 'clk', key: 'clk' },
                { title: '花费($)', dataIndex: 'spd', key: 'spd', render: (v: number) => `$${v.toFixed(2)}` },
                { title: '花费占比', dataIndex: 'spdShare', key: 'spdShare', render: (v: number) => `${v.toFixed(1)}%` },
                { title: 'CPC', dataIndex: 'cpc', key: 'cpc', render: (v: number) => `$${v.toFixed(2)}` },
                { title: '订单', dataIndex: 'ord', key: 'ord' },
                { title: 'CVR', dataIndex: 'cvr', key: 'cvr', render: (v: number) => `${v.toFixed(2)}%` },
                { title: '销售额($)', dataIndex: 'sal', key: 'sal', render: (v: number) => `$${v.toFixed(2)}` },
                { title: 'ROAS', dataIndex: 'roas', key: 'roas', render: (v: number) => <Text strong>{v.toFixed(2)}</Text> },
              ]}
            />
          </Space>
        )}
      </Card>
    </Space>
  );
};

export default React.memo(DaypartingV33Panel);
