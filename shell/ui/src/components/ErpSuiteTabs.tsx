import React, { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Col,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  DeleteOutlined,
  GlobalOutlined,
  InboxOutlined,
  PlusOutlined,
  SwapOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import { callServerToolQueued } from '../mcpCallQueue';
import { CyberBarChart } from './CyberHudCharts';

const { Text } = Typography;

function parseToolJson(res: any): any {
  const txt = res?.content?.[0]?.text;
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

const PO_NEXT_STATUS: Record<string, { next: string; label: string; color: string }> = {
  draft: { next: 'ordered', label: '提交下单', color: 'blue' },
  ordered: { next: 'paid', label: '确认付款', color: 'purple' },
  paid: { next: 'in_transit', label: '发货在途', color: 'cyan' },
  in_transit: { next: 'received', label: '确认入库', color: 'green' },
  received: { next: 'received', label: '已闭环', color: 'green' },
};

const PO_STATUS_LABEL: Record<string, { text: string; color: string }> = {
  draft: { text: '草稿', color: 'default' },
  ordered: { text: '已下单', color: 'blue' },
  paid: { text: '已付款', color: 'purple' },
  in_transit: { text: '在途', color: 'cyan' },
  received: { text: '已入库', color: 'green' },
};

export function MultiPlatformChannelsTab({ mcpApp, storeId }: { mcpApp: any; storeId: string }) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    if (!mcpApp) return;
    setLoading(true);
    try {
      const res = await callServerToolQueued(mcpApp, {
        name: 'erp_suite_manage',
        arguments: { store_id: storeId, section: 'channels', action: 'list' },
      });
      const json = parseToolJson(res);
      if (json?.rows) setRows(json.rows);
    } finally {
      setLoading(false);
    }
  }, [mcpApp, storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    const vals = await form.validateFields();
    await callServerToolQueued(mcpApp, {
      name: 'erp_suite_manage',
      arguments: { store_id: storeId, section: 'channels', action: 'create', payload: vals },
    });
    message.success('渠道店铺已添加');
    form.resetFields();
    setOpen(false);
    await load();
  };

  const handleDelete = async (id: number) => {
    await callServerToolQueued(mcpApp, {
      name: 'erp_suite_manage',
      arguments: { store_id: storeId, section: 'channels', action: 'delete', payload: { id } },
    });
    await load();
  };

  const byPlatform = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.platform] = (acc[r.platform] || 0) + Number(r.monthly_target_usd || 0);
    return acc;
  }, {});

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={14}>
      <CyberBarChart
        title="MULTI-CHANNEL MATRIX · 多平台月度目标（参考 Lemon-Ecom：Amazon / TikTok / Temu / Shopify / Walmart / Shopee）"
        items={
          Object.keys(byPlatform).length
            ? Object.entries(byPlatform).map(([k, v]) => ({
                label: k,
                value: v,
                display: `$${v.toLocaleString()}`,
                color: k === 'Amazon' ? '#00f0ff' : k === 'TikTok Shop' ? '#ff4d6d' : k === 'Temu' ? '#ffb020' : '#10f5a0',
              }))
            : [{ label: '尚未添加多平台渠道（点击右上角新增）', value: 0, display: '$0', color: '#38bdf8' }]
        }
      />
      <Card
        size="small"
        title={<Space><GlobalOutlined style={{ color: '#00f0ff' }} /><span>多平台渠道店铺台账 ({rows.length})</span></Space>}
        extra={
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            新增渠道店铺
          </Button>
        }
      >
        <Table
          size="small"
          loading={loading}
          rowKey="id"
          dataSource={rows}
          pagination={{ pageSize: 10 }}
          columns={[
            { title: '平台', dataIndex: 'platform', width: 130, render: (v: string) => <Tag color="cyan">{v}</Tag> },
            { title: '店铺名称', dataIndex: 'shop_name', width: 180 },
            { title: '站点', dataIndex: 'marketplace', width: 80 },
            { title: '月目标(USD)', dataIndex: 'monthly_target_usd', width: 120, align: 'right', render: (v: number) => `$${Number(v || 0).toLocaleString()}` },
            { title: '备注', dataIndex: 'notes' },
            {
              title: '操作',
              width: 80,
              render: (_: any, r: any) => (
                <Popconfirm title="删除该渠道？" onConfirm={() => void handleDelete(r.id)}>
                  <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              ),
            },
          ]}
        />
      </Card>
      <Modal title="新增多平台渠道店铺" open={open} onCancel={() => setOpen(false)} onOk={() => void handleCreate()} okText="保存">
        <Form form={form} layout="vertical" initialValues={{ platform: 'Amazon', marketplace: 'US', monthly_target_usd: 20000 }}>
          <Form.Item name="platform" label="平台" rules={[{ required: true }]}>
            <Select options={['Amazon', 'TikTok Shop', 'Temu', 'Shopify', 'Walmart', 'Shopee', 'AliExpress', 'Lazada'].map((v) => ({ value: v, label: v }))} />
          </Form.Item>
          <Form.Item name="shop_name" label="店铺名称" rules={[{ required: true, message: '请输入店铺名称' }]}>
            <Input placeholder="例如：UPBestKS-US / SUANPOT-TK" />
          </Form.Item>
          <Form.Item name="marketplace" label="站点">
            <Select options={['US', 'CA', 'UK', 'DE', 'FR', 'IT', 'ES', 'JP', 'GLOBAL'].map((v) => ({ value: v, label: v }))} />
          </Form.Item>
          <Form.Item name="monthly_target_usd" label="月度销售目标 (USD)">
            <InputNumber min={0} step={1000} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="notes" label="备注">
            <Input />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}

export function WmsWarehouseTab({ mcpApp, storeId }: { mcpApp: any; storeId: string }) {
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [moves, setMoves] = useState<any[]>([]);
  const [modalType, setModalType] = useState<'wh' | 'sup' | 'move' | null>(null);
  const [form] = Form.useForm();

  const loadAll = useCallback(async () => {
    if (!mcpApp) return;
    const [whR, supR, mvR] = await Promise.all([
      callServerToolQueued(mcpApp, { name: 'erp_suite_manage', arguments: { store_id: storeId, section: 'warehouses', action: 'list' } }),
      callServerToolQueued(mcpApp, { name: 'erp_suite_manage', arguments: { store_id: storeId, section: 'suppliers', action: 'list' } }),
      callServerToolQueued(mcpApp, { name: 'erp_suite_manage', arguments: { store_id: storeId, section: 'stock_moves', action: 'list' } }),
    ]);
    setWarehouses(parseToolJson(whR)?.rows || []);
    setSuppliers(parseToolJson(supR)?.rows || []);
    setMoves(parseToolJson(mvR)?.rows || []);
  }, [mcpApp, storeId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSave = async () => {
    const vals = await form.validateFields();
    const section = modalType === 'wh' ? 'warehouses' : modalType === 'sup' ? 'suppliers' : 'stock_moves';
    await callServerToolQueued(mcpApp, {
      name: 'erp_suite_manage',
      arguments: { store_id: storeId, section, action: 'create', payload: vals },
    });
    message.success('已保存至 WMS 数据库');
    form.resetFields();
    setModalType(null);
    await loadAll();
  };

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={14}>
      <Row gutter={[12, 12]}>
        <Col xs={24} xl={12}>
          <Card
            size="small"
            title={<Space><InboxOutlined style={{ color: '#00f0ff' }} /><span>多仓管理 · GreaterWMS ({warehouses.length})</span></Space>}
            extra={<Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setModalType('wh'); }}>新增仓库</Button>}
          >
            <Table
              size="small"
              rowKey="id"
              dataSource={warehouses}
              pagination={{ pageSize: 6 }}
              columns={[
                { title: '仓库编码', dataIndex: 'code', width: 100 },
                { title: '名称', dataIndex: 'name' },
                { title: '类型', dataIndex: 'wh_type', width: 85, render: (v: string) => <Tag color="blue">{v}</Tag> },
                { title: '国家', dataIndex: 'country', width: 70 },
                { title: '库容', dataIndex: 'capacity', width: 85, align: 'right' },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card
            size="small"
            title={<Space><GlobalOutlined style={{ color: '#10f5a0' }} /><span>供应商台账 · GreaterWMS ({suppliers.length})</span></Space>}
            extra={<Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setModalType('sup'); }}>新增供应商</Button>}
          >
            <Table
              size="small"
              rowKey="id"
              dataSource={suppliers}
              pagination={{ pageSize: 6 }}
              columns={[
                { title: '编码', dataIndex: 'code', width: 90 },
                { title: '供应商', dataIndex: 'name' },
                { title: '交期(天)', dataIndex: 'lead_time_days', width: 80, align: 'right' },
                { title: 'MOQ', dataIndex: 'moq', width: 75, align: 'right' },
                { title: '币种', dataIndex: 'currency', width: 65 },
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title={<Space><SwapOutlined style={{ color: '#ffb020' }} /><span>出入库与调拨流水 · ModernWMS ({moves.length})</span></Space>}
        extra={<Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setModalType('move'); }}>登记出入库</Button>}
      >
        <Table
          size="small"
          rowKey="id"
          dataSource={moves}
          pagination={{ pageSize: 10 }}
          columns={[
            { title: '类型', dataIndex: 'move_type', width: 100, render: (v: string) => <Tag color={v === 'INBOUND' ? 'green' : v === 'OUTBOUND' ? 'volcano' : 'cyan'}>{v}</Tag> },
            { title: 'SKU', dataIndex: 'sku', width: 180 },
            { title: '仓库', dataIndex: 'warehouse_code', width: 100 },
            { title: '数量', dataIndex: 'qty', width: 85, align: 'right' },
            { title: '单号', dataIndex: 'ref_no', width: 130 },
            { title: '备注', dataIndex: 'note' },
            { title: '时间', dataIndex: 'created_at', width: 155 },
          ]}
        />
      </Card>

      <Modal
        title={modalType === 'wh' ? '新增仓库' : modalType === 'sup' ? '新增供应商' : '登记出入库流水'}
        open={modalType !== null}
        onCancel={() => setModalType(null)}
        onOk={() => void handleSave()}
        okText="保存"
      >
        <Form form={form} layout="vertical">
          {modalType === 'wh' && (
            <>
              <Form.Item name="code" label="仓库编码" rules={[{ required: true }]}><Input placeholder="FBA-US / SZ-LOCAL / OS-DE" /></Form.Item>
              <Form.Item name="name" label="仓库名称" rules={[{ required: true }]}><Input placeholder="美国 FBA 仓 / 深圳本地仓" /></Form.Item>
              <Form.Item name="wh_type" label="类型" initialValue="FBA"><Select options={['FBA', '国内仓', '海外仓', '中转仓'].map((v) => ({ value: v, label: v }))} /></Form.Item>
              <Form.Item name="country" label="国家" initialValue="US"><Input /></Form.Item>
              <Form.Item name="capacity" label="设计库容(件)" initialValue={10000}><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
            </>
          )}
          {modalType === 'sup' && (
            <>
              <Form.Item name="code" label="供应商编码" rules={[{ required: true }]}><Input placeholder="SUP-001" /></Form.Item>
              <Form.Item name="name" label="供应商名称" rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="contact" label="联系方式"><Input /></Form.Item>
              <Form.Item name="lead_time_days" label="交期(天)" initialValue={15}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item>
              <Form.Item name="moq" label="起订量(MOQ)" initialValue={100}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item>
              <Form.Item name="currency" label="结算币种" initialValue="CNY"><Select options={['CNY', 'USD', 'EUR'].map((v) => ({ value: v, label: v }))} /></Form.Item>
            </>
          )}
          {modalType === 'move' && (
            <>
              <Form.Item name="move_type" label="流水类型" initialValue="INBOUND"><Select options={[{ value: 'INBOUND', label: '入库 INBOUND' }, { value: 'OUTBOUND', label: '出库 OUTBOUND' }, { value: 'TRANSFER', label: '调拨 TRANSFER' }, { value: 'RETURN', label: '退货入库 RETURN' }]} /></Form.Item>
              <Form.Item name="sku" label="SKU" rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="warehouse_code" label="仓库编码" initialValue="FBA-US"><Input /></Form.Item>
              <Form.Item name="qty" label="数量" rules={[{ required: true }]}><InputNumber style={{ width: '100%' }} /></Form.Item>
              <Form.Item name="ref_no" label="关联单号"><Input placeholder="PO/FBA 货件号" /></Form.Item>
              <Form.Item name="note" label="备注"><Input /></Form.Item>
            </>
          )}
        </Form>
      </Modal>
    </Space>
  );
}

export function PurchaseOrdersTab({ mcpApp, storeId }: { mcpApp: any; storeId: string }) {
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    if (!mcpApp) return;
    const res = await callServerToolQueued(mcpApp, {
      name: 'erp_suite_manage',
      arguments: { store_id: storeId, section: 'purchase_orders', action: 'list' },
    });
    setRows(parseToolJson(res)?.rows || []);
  }, [mcpApp, storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    const vals = await form.validateFields();
    await callServerToolQueued(mcpApp, {
      name: 'erp_suite_manage',
      arguments: { store_id: storeId, section: 'purchase_orders', action: 'create', payload: vals },
    });
    message.success('采购单已创建');
    form.resetFields();
    setOpen(false);
    await load();
  };

  const handleAdvance = async (id: number, status: string) => {
    await callServerToolQueued(mcpApp, {
      name: 'erp_suite_manage',
      arguments: { store_id: storeId, section: 'purchase_orders', action: 'update_status', payload: { id, status } },
    });
    message.success('采购单状态已推进');
    await load();
  };

  const totalAmt = rows.reduce((acc, r) => acc + Number(r.total_amount || 0), 0);

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={14}>
      <Card
        size="small"
        title={
          <Flex align="center" gap={10}>
            <FileTextOutlined style={{ color: '#00f0ff' }} />
            <span>采购单 P2P 全生命周期 · Odoo 流程 ({rows.length} 单 · 累计金额 {totalAmt.toLocaleString()})</span>
          </Flex>
        }
        extra={<Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>新建采购单</Button>}
      >
        <Text type="secondary" style={{ display: 'block', marginBottom: 10, fontSize: 12 }}>
          标准流转：草稿 → 已下单 → 已付款 → 在途 → 已入库（全部落盘至当前店铺 `analytics.db`）
        </Text>
        <Table
          size="small"
          rowKey="id"
          dataSource={rows}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 960 }}
          columns={[
            { title: 'PO 单号', dataIndex: 'po_no', width: 150 },
            { title: '供应商', dataIndex: 'supplier_name', width: 140 },
            { title: 'SKU', dataIndex: 'sku', width: 170 },
            { title: '数量', dataIndex: 'qty', width: 80, align: 'right' },
            { title: '单价', dataIndex: 'unit_cost', width: 80, align: 'right' },
            { title: '总额', dataIndex: 'total_amount', width: 100, align: 'right', render: (v: number, r: any) => `${r.currency} ${Number(v || 0).toFixed(2)}` },
            {
              title: '状态',
              dataIndex: 'status',
              width: 90,
              render: (v: string) => {
                const st = PO_STATUS_LABEL[v] || { text: v, color: 'default' };
                return <Tag color={st.color}>{st.text}</Tag>;
              },
            },
            { title: '预计交货', dataIndex: 'eta_date', width: 110 },
            {
              title: '流转操作',
              width: 115,
              render: (_: any, r: any) => {
                const nxt = PO_NEXT_STATUS[r.status];
                if (!nxt || r.status === 'received') return <Text type="secondary">已完成</Text>;
                return (
                  <Button size="small" type="link" onClick={() => void handleAdvance(r.id, nxt.next)}>
                    {nxt.label}
                  </Button>
                );
              },
            },
          ]}
        />
      </Card>
      <Modal title="新建采购单 (P2P)" open={open} onCancel={() => setOpen(false)} onOk={() => void handleCreate()} okText="创建">
        <Form form={form} layout="vertical" initialValues={{ qty: 200, unit_cost: 8.5, currency: 'CNY' }}>
          <Form.Item name="supplier_name" label="供应商名称" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="sku" label="SKU" rules={[{ required: true }]}><Input /></Form.Item>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="qty" label="采购数量" rules={[{ required: true }]}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="unit_cost" label="单价" rules={[{ required: true }]}><InputNumber min={0} step={0.1} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="currency" label="币种"><Select options={['CNY', 'USD', 'EUR'].map((v) => ({ value: v, label: v }))} /></Form.Item></Col>
            <Col span={12}><Form.Item name="eta_date" label="预计交货日期"><Input placeholder="2026-12-30" /></Form.Item></Col>
          </Row>
          <Form.Item name="note" label="备注"><Input /></Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
