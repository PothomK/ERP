import { useEffect, useState } from 'react';
import { Alert, Button, Empty, Form, Input, Select, Table, Tag } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { ColumnsType } from 'antd/es/table';
import { dateTime, safePage, withReturn, type Movement } from './purchaseTypes';
import { useApiList } from './useApiList';
import { useAutoFilters } from './useAutoFilters';
import RemoteSelect, { type LookupOption } from './RemoteSelect';
import { api } from './api';
import type { Sku } from './types';

interface MovementFilters { q: string; skuId: number | undefined; type: string; from: string; to: string }

async function validateDate(_: unknown, value?: string) {
  if (!value) return;
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1000 || Number(value.slice(0, 4)) > 9999 || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('请输入 1000–9999 年之间的有效日期（YYYY-MM-DD）');
  }
}

export default function StockMovements() {
  const [params, setParams] = useSearchParams(); const location = useLocation(); const [form] = Form.useForm<MovementFilters>();
  const [selectedSku, setSelectedSku] = useState<LookupOption[]>([]);
  const page = safePage(params.get('page')); const size = [20, 50, 100].includes(Number(params.get('size'))) ? Number(params.get('size')) : 20;
  const q = (params.get('q') || '').slice(0, 128); const skuId = params.get('skuId') || ''; const type = params.get('type') || '';
  const from = params.get('from') || ''; const to = params.get('to') || '';
  const query = new URLSearchParams({ page: String(page), size: String(size), q });
  if (skuId) query.set('skuId', skuId); if (type) query.set('type', type); if (from) query.set('from', from); if (to) query.set('to', to);
  const { data, loading, loaded, error, refresh } = useApiList<Movement>(`/stock-movements?${query}`);
  const filters = useAutoFilters<MovementFilters>({ form, values: { q, skuId: skuId ? Number(skuId) : undefined, type, from, to }, onApply: filter, refresh });
  useEffect(() => {
    const controller = new AbortController(); setSelectedSku([]);
    if (skuId && /^\d+$/.test(skuId)) api<Sku>(`/skus/${skuId}`, { signal: controller.signal }).then(sku => setSelectedSku([{ value: sku.id, label: `${sku.code} / ${sku.name}${sku.enabled ? '' : '（停用）'}` }])).catch(() => { if (!controller.signal.aborted) setSelectedSku([{ value: Number(skuId), label: '所选商品资料暂不可用' }]); });
    return () => controller.abort();
  }, [skuId]);
  function filter(values: MovementFilters) {
    const nextQ = values.q.trim();
    const nextSkuId = values.skuId === undefined ? '' : String(values.skuId);
    if (nextQ === q.trim() && nextSkuId === skuId && values.type === type && values.from === from && values.to === to && page === 1) return false;
    const next = new URLSearchParams({ page: '1', size: String(size) });
    for (const [key, value] of Object.entries({ ...values, q: nextQ })) if (value) next.set(key, String(value).trim());
    setParams(next);
    return true;
  }
  const resetFilters = () => filters.reset({ q: '', skuId: undefined, type: '', from: '', to: '' });
  const returnTo = location.pathname + location.search;
  const columns: ColumnsType<Movement> = [
    { title: 'SKU 编码', dataIndex: 'skuCode', width: 180 }, { title: '商品名称', dataIndex: 'skuName', width: 210 },
    { title: '单位', dataIndex: 'unit', width: 75 }, { title: '变动数量', dataIndex: 'quantity', width: 110, align: 'right', render: value => <span className={value > 0 ? 'movement-in quantity' : 'movement-out quantity'}>{value > 0 ? '+' : ''}{value}</span> },
    { title: '类型', dataIndex: 'type', width: 85, render: value => <Tag color={value === 'IN' ? 'success' : 'blue'}>{value === 'IN' ? '入库' : '出库'}</Tag> },
    { title: '来源单据', dataIndex: 'sourceNo', width: 260, render: (value, row) => <Link to={withReturn(`/${row.type === 'IN' ? 'stock-receipts' : 'stock-shipments'}/${row.sourceId}`, returnTo)}>{value}</Link> },
    { title: '操作人', dataIndex: 'operatorName', width: 110 }, { title: '时间', dataIndex: 'createdAt', width: 185, render: dateTime },
  ];
  return <section><div className="page-heading"><div><h1>库存流水</h1><p>追溯每次库存变化的来源单据与确认人</p></div></div><div className="surface">
    <Form name="movement-filter" form={form} layout="inline" colon={false} className="filter-bar" onValuesChange={filters.onValuesChange} onSubmitCapture={event => event.preventDefault()}>
      <Form.Item label="SKU 编码 / 名称" name="q"><Input maxLength={128} placeholder="搜索 SKU 编码或名称" allowClear style={{ width: 210 }} onCompositionStart={filters.onCompositionStart} onCompositionEnd={filters.onCompositionEnd} /></Form.Item>
      <Form.Item label="商品" name="skuId"><RemoteSelect kind="sku" activeOnly={false} allowClear placeholder="全部商品，可搜索" initialOptions={selectedSku} style={{ width: 230 }} /></Form.Item>
      <Form.Item label="变动类型" name="type"><Select style={{ width: 100 }} options={[{ value: '', label: '全部' }, { value: 'IN', label: '入库' }, { value: 'OUT', label: '出库' }]} /></Form.Item>
      <Form.Item label="开始日期" name="from" rules={[{ validator: validateDate }]}><Input type="date" min="1000-01-01" max="9999-12-31" /></Form.Item><Form.Item label="结束日期" name="to" dependencies={['from']} rules={[{ validator: validateDate }, { validator: async (_, value) => { if (value && form.getFieldValue('from') && value < form.getFieldValue('from')) throw new Error('结束日期不能早于开始日期'); } }]}><Input type="date" min="1000-01-01" max="9999-12-31" /></Form.Item>
      <Button onClick={resetFilters}>重置</Button>
    </Form>
    <div className="table-toolbar"><span>共 <strong>{data.total}</strong> 条流水</span><Button type="text" icon={<ReloadOutlined aria-hidden="true" />} onClick={refresh} loading={loading}>刷新</Button></div>
    {error && <Alert className="list-alert" type="error" showIcon message={error} description={loaded ? '以下为上次加载的结果，本次查询尚未成功。' : '流水尚未加载，请重试。'} action={<Button onClick={refresh}>重试</Button>} />}
    <Table className="data-table" rowKey="id" columns={columns} dataSource={data.items} loading={loading} scroll={{ x: 1215 }} pagination={{ current: page, pageSize: size, total: data.total, showSizeChanger: true, pageSizeOptions: [20, 50, 100], onChange: (nextPage, nextSize) => { const next = new URLSearchParams(params); next.set('page', String(nextSize !== size ? 1 : nextPage)); next.set('size', String(nextSize)); setParams(next); } }} locale={{ emptyText: loading ? '正在加载流水…' : error ? '暂未取得流水' : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的库存流水"><Button onClick={resetFilters}>重置筛选</Button></Empty> }} />
  </div></section>;
}
