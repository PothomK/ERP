import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Descriptions, Modal, Result, Space, Spin, Steps, Table, Tag, Timeline } from 'antd';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, errorMessage } from './api';
import type { User } from './types';
import { dateTime, money, safeReturn, statusColors, statusNames, withReturn, type SalesDetail, type SalesLine, type Shipment, type ShipmentLine } from './salesTypes';
import type { ColumnsType } from 'antd/es/table';

function useDocument<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const previous = useRef(path);
  useEffect(() => {
    const controller = new AbortController();
    if (previous.current !== path) { setData(null); previous.current = path; }
    setLoading(true); setError('');
    api<T>(path, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setData(result); }).catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, revision]);
  return { data, setData, loading, error, refresh: () => setRevision(n => n + 1) };
}
export const shipmentColumns: ColumnsType<ShipmentLine> = [
  { title: 'SKU 编码', dataIndex: 'skuCode', width: 190 },
  { title: '商品名称', dataIndex: 'skuName', width: 260 },
  { title: '单位', dataIndex: 'unit', width: 90 },
  { title: '库存变动', dataIndex: 'quantity', width: 130, align: 'right', render: value => <span className="quantity movement-out">-{value}</span> },
];
const lineColumns: ColumnsType<SalesLine> = [
  { title: 'SKU 编码', dataIndex: 'skuCode', width: 180 }, { title: '商品名称', dataIndex: 'skuName', width: 230 },
  { title: '单位', dataIndex: 'unit', width: 70 }, { title: '数量', dataIndex: 'quantity', width: 90, align: 'right' },
  { title: '单价（元）', dataIndex: 'unitPrice', width: 150, align: 'right', render: money },
  { title: '金额（元）', dataIndex: 'lineAmount', width: 170, align: 'right', render: money },
];
const actionNames: Record<string, string> = { CREATED: '创建草稿', UPDATED: '修改草稿', APPROVED: '审核通过', CANCELLED: '取消销售单', SHIPPED: '确认出库' };

export default function SalesDetailView({ user, shipping = false }: { user: User; shipping?: boolean }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const returnTo = safeReturn(params.get('returnTo'), shipping || user.role === 'WAREHOUSE' ? '/shipments' : '/sales-orders');
  const { data, setData, loading, error, refresh } = useDocument<SalesDetail>(`/sales-orders/${id}`);
  const [action, setAction] = useState<'approve' | 'cancel' | 'ship' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [shortage, setShortage] = useState(false);
  const { message } = App.useApp();
  const trigger = useRef<HTMLElement | null>(null);
  function openAction(next: typeof action) { trigger.current = document.activeElement as HTMLElement; setAction(next); setActionError(''); setConflict(false); setShortage(false); }
  async function execute() {
    if (!action || !data) return;
    setBusy(true); setActionError('');
    try {
      if (action === 'ship') {
        const shipment = await api<Shipment>(`/sales-orders/${data.id}/ship`, { method: 'POST' });
        setData({ ...data, status: 'SHIPPED', shipment, shippedAt: shipment.shippedAt }); refresh(); message.success('出库已确认，库存已更新');
      } else {
        const result = await api<SalesDetail>(`/sales-orders/${data.id}/${action}`, { method: 'POST', body: { version: data.version } });
        setData(result); message.success(action === 'approve' ? '销售单已审核' : '销售单已取消');
      }
      setAction(null);
    } catch (cause) {
      const insufficient = cause instanceof ApiError && cause.code === 'INSUFFICIENT_STOCK';
      setActionError(errorMessage(cause)); setShortage(insufficient);
      setConflict(cause instanceof ApiError && cause.status === 409 && !insufficient);
    }
    finally { setBusy(false); }
  }
  if (!data && loading) return <div className="section-loading"><Spin /><p>正在加载销售单…</p></div>;
  if (!data) return <Result status="warning" title="无法打开销售单" subTitle={error} extra={<Space><Button onClick={refresh}>重试</Button><Link to={returnTo}><Button>返回列表</Button></Link></Space>} />;
  const canManage = user.role === 'SALES';
  const canShip = user.role === 'WAREHOUSE' && data.status === 'APPROVED';
  const actionTitle = action === 'ship' ? '确认出库' : action === 'cancel' ? '取消销售单' : '审核销售单';
  const aggregate = [...data.lines.reduce((map, line) => { const existing = map.get(line.skuId); map.set(line.skuId, { skuId: line.skuId, skuCode: line.skuCode, skuName: line.skuName, unit: line.unit, quantity: line.quantity + (existing?.quantity || 0) }); return map; }, new Map<number, ShipmentLine>()).values()];
  return <section>
    <div className="page-heading document-heading"><div><h1>{data.orderNo}</h1><Space><Tag color={statusColors[data.status]}>{statusNames[data.status]}</Tag><span className="muted">销售单</span></Space></div><Space wrap>
      <Link to={returnTo}><Button disabled={busy}>返回列表</Button></Link>
      {canManage && data.status === 'DRAFT' && <><Link to={withReturn(`/sales-orders/${data.id}/edit`, returnTo)}><Button disabled={busy || loading}>编辑草稿</Button></Link><Button type="primary" disabled={loading} onClick={() => openAction('approve')}>审核</Button></>}
      {canManage && ['DRAFT', 'APPROVED'].includes(data.status) && <Button disabled={loading} onClick={() => openAction('cancel')}>取消销售单</Button>}
      {canShip && <Button type="primary" disabled={loading} onClick={() => openAction('ship')}>确认出库</Button>}
    </Space></div>
    {error && <Alert className="form-alert" type="error" message={error} description="当前显示上次加载的单据，请重试刷新。" action={<Button onClick={refresh}>刷新单据</Button>} showIcon />}
    <div className="surface document-section"><Steps size="small" status={data.status === 'CANCELLED' ? 'error' : 'process'} current={data.status === 'SHIPPED' ? 2 : data.status === 'APPROVED' ? 1 : 0} items={data.status === 'CANCELLED' ? [{ title: '已取消', description: dateTime(data.cancelledAt) }] : [{ title: '草稿', description: dateTime(data.createdAt) }, { title: '已审核', description: dateTime(data.approvedAt) }, { title: '已出库', description: dateTime(data.shippedAt) }]} /></div>
    <div className="surface document-section"><h2>基本信息</h2><Descriptions column={{ xs: 1, sm: 2, md: 2 }} items={[
      { key: 'customer', label: '客户', children: `${data.customerName}（${data.customerCode}）` },
      { key: 'amount', label: '销售金额', children: <strong className="quantity">¥ {money(data.totalAmount)}</strong> },
      { key: 'creator', label: '制单人', children: data.createdByName }, { key: 'created', label: '创建时间', children: dateTime(data.createdAt) },
    ]} /></div>
    <div className="surface document-section document-table"><h2>销售明细</h2><Table className="data-table" rowKey="id" columns={lineColumns} dataSource={data.lines} pagination={false} scroll={{ x: 990 }} /><p className="detail-total">销售合计 <strong>¥ {money(data.totalAmount)}</strong></p>{Boolean(data.approvedAt) && <p className="document-help muted">商品和客户资料采用审核时的快照。</p>}</div>
    {data.shipment && <div className="surface document-section"><h2>出库结果</h2><Descriptions column={2} items={[{ key: 'no', label: '出库单号', children: data.shipment.shipmentNo }, { key: 'who', label: '出库人', children: data.shipment.shippedByName }, { key: 'when', label: '出库时间', children: dateTime(data.shipment.shippedAt) }]} /><Link to={withReturn(`/stock-shipments/${data.shipment.id}`, location.pathname + location.search)}><Button>查看出库单</Button></Link><p className="document-help muted">本单已完成整单出库，库存变动记录可从出库单追溯。</p></div>}
    <div className="surface document-section"><h2>操作记录</h2><Timeline items={data.events.map(event => ({ children: <><strong>{actionNames[event.action] || event.action}</strong><div className="muted">{event.operatorName}　{dateTime(event.createdAt)}</div></> }))} /></div>
    <Modal title={actionTitle} open={Boolean(action)} onCancel={() => { if (!busy) setAction(null); }} onOk={execute} okText={action === 'cancel' ? '确认取消' : action === 'approve' ? '确认审核' : '确认出库'} cancelText="返回核对" confirmLoading={busy} okButtonProps={{ disabled: conflict }} cancelButtonProps={{ disabled: busy }} closable={!busy} keyboard={!busy} maskClosable={!busy} width={680} afterClose={() => trigger.current?.focus()}>
      <p><strong>{data.orderNo}</strong>　{data.customerName}</p>
      {action === 'ship' ? <><p>本次整单出库，确认后将扣减以下库存。任一商品不足时，整单保持待出库，库存不会扣减。</p><Table size="small" rowKey="skuId" columns={shipmentColumns} dataSource={aggregate} pagination={false} scroll={{ x: 560 }} /></> : <p>{action === 'cancel' ? '取消后无法继续审核或出库，库存不会变化。' : '审核将核对启用资料并冻结商品、客户与金额，之后由仓库确认出库。'}</p>}
      {actionError && <Alert className="action-error" type="error" showIcon message={actionError} description={shortage ? '库存不足，本单仍待出库，整单库存均未扣减。完成补货后可再次确认出库。' : conflict ? '单据发生状态冲突，请刷新后核对再操作。' : '操作未完成，可重试或返回核对。'} action={(conflict || shortage) && <Button onClick={() => { setAction(null); refresh(); }}>刷新单据</Button>} />}
    </Modal>
  </section>;
}

export function ShipmentDetailView({ user }: { user: User }) {
  const { id } = useParams(); const [params] = useSearchParams();
  const location = useLocation();
  const returnTo = safeReturn(params.get('returnTo'), user.role === 'WAREHOUSE' ? '/shipments' : '/sales-orders');
  const { data, loading, error, refresh } = useDocument<Shipment>(`/stock-shipments/${id}`);
  if (!data && loading) return <div className="section-loading"><Spin /><p>正在加载出库单…</p></div>;
  if (!data) return <Result status="warning" title="无法打开出库单" subTitle={error} extra={<Space><Button onClick={refresh}>重试</Button><Link to={returnTo}><Button>返回来源</Button></Link></Space>} />;
  return <section><div className="page-heading document-heading"><div><h1>{data.shipmentNo}</h1><p>销售出库单</p></div><Link to={returnTo}><Button>返回来源</Button></Link></div>
    {error && <Alert type="error" message={error} action={<Button onClick={refresh}>重试</Button>} />}
    <div className="surface document-section"><Descriptions column={2} items={[{ key: 'order', label: '来源销售单', children: <Link to={withReturn(`${user.role === 'WAREHOUSE' ? '/shipments' : '/sales-orders'}/${data.salesOrderId}`, location.pathname + location.search)}>{data.salesOrderNo}</Link> }, { key: 'who', label: '出库人', children: data.shippedByName }, { key: 'when', label: '出库时间', children: dateTime(data.shippedAt) }]} /></div>
    <div className="surface document-section document-table"><h2>实际出库明细</h2><Table className="data-table" rowKey="skuId" columns={['ADMIN', 'WAREHOUSE'].includes(user.role) ? [...shipmentColumns, { title: '追溯', width: 120, render: (_, line) => <Link to={`/stock-movements?skuId=${line.skuId}`}>该商品流水</Link> }] : shipmentColumns} dataSource={data.lines} pagination={false} scroll={{ x: 790 }} /></div>
  </section>;
}
