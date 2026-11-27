import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Descriptions, Modal, Result, Space, Spin, Steps, Table, Tag, Timeline } from 'antd';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, errorMessage } from './api';
import type { User } from './types';
import { dateTime, money, safeReturn, statusColors, statusNames, withReturn, type PurchaseDetail, type PurchaseLine, type Receipt, type ReceiptLine } from './purchaseTypes';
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
    api<T>(path, { signal: controller.signal }).then(setData).catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, revision]);
  return { data, setData, loading, error, refresh: () => setRevision(n => n + 1) };
}
export const receiptColumns: ColumnsType<ReceiptLine> = [
  { title: 'SKU 编码', dataIndex: 'skuCode', width: 190 },
  { title: '商品名称', dataIndex: 'skuName', width: 260 },
  { title: '单位', dataIndex: 'unit', width: 90 },
  { title: '入库数量', dataIndex: 'quantity', width: 130, align: 'right', render: value => <span className="quantity movement-in">+{value}</span> },
];
const lineColumns: ColumnsType<PurchaseLine> = [
  { title: 'SKU 编码', dataIndex: 'skuCode', width: 180 }, { title: '商品名称', dataIndex: 'skuName', width: 230 },
  { title: '单位', dataIndex: 'unit', width: 70 }, { title: '数量', dataIndex: 'quantity', width: 90, align: 'right' },
  { title: '单价（元）', dataIndex: 'unitPrice', width: 150, align: 'right', render: money },
  { title: '金额（元）', dataIndex: 'lineAmount', width: 170, align: 'right', render: money },
];
const actionNames: Record<string, string> = { CREATED: '创建草稿', UPDATED: '修改草稿', APPROVED: '审核通过', CANCELLED: '取消采购单', RECEIVED: '确认收货' };

export default function PurchaseDetailView({ user, receiving = false }: { user: User; receiving?: boolean }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const returnTo = safeReturn(params.get('returnTo'), receiving || user.role === 'WAREHOUSE' ? '/receipts' : '/purchase-orders');
  const { data, setData, loading, error, refresh } = useDocument<PurchaseDetail>(`/purchase-orders/${id}`);
  const [action, setAction] = useState<'approve' | 'cancel' | 'receive' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [conflict, setConflict] = useState(false);
  const { message } = App.useApp();
  const trigger = useRef<HTMLElement | null>(null);
  function openAction(next: typeof action) { trigger.current = document.activeElement as HTMLElement; setAction(next); setActionError(''); setConflict(false); }
  async function execute() {
    if (!action || !data) return;
    setBusy(true); setActionError('');
    try {
      if (action === 'receive') {
        const receipt = await api<Receipt>(`/purchase-orders/${data.id}/receive`, { method: 'POST' });
        setData({ ...data, status: 'RECEIVED', receipt, receivedAt: receipt.receivedAt }); refresh(); message.success('收货已确认，库存已更新');
      } else {
        const result = await api<PurchaseDetail>(`/purchase-orders/${data.id}/${action}`, { method: 'POST', body: { version: data.version } });
        setData(result); message.success(action === 'approve' ? '采购单已审核' : '采购单已取消');
      }
      setAction(null);
    } catch (cause) { setActionError(errorMessage(cause)); setConflict(cause instanceof ApiError && cause.status === 409); }
    finally { setBusy(false); }
  }
  if (!data && loading) return <div className="section-loading"><Spin /><p>正在加载采购单…</p></div>;
  if (!data) return <Result status="warning" title="无法打开采购单" subTitle={error} extra={<Space><Button onClick={refresh}>重试</Button><Link to={returnTo}><Button>返回列表</Button></Link></Space>} />;
  const canManage = user.role === 'PURCHASE';
  const canReceive = user.role === 'WAREHOUSE' && data.status === 'APPROVED';
  const actionTitle = action === 'receive' ? '确认收货' : action === 'cancel' ? '取消采购单' : '审核采购单';
  const aggregate = [...data.lines.reduce((map, line) => { const existing = map.get(line.skuId); map.set(line.skuId, { skuId: line.skuId, skuCode: line.skuCode, skuName: line.skuName, unit: line.unit, quantity: line.quantity + (existing?.quantity || 0) }); return map; }, new Map<number, ReceiptLine>()).values()];
  return <section>
    <div className="page-heading document-heading"><div><h1>{data.orderNo}</h1><Space><Tag color={statusColors[data.status]}>{statusNames[data.status]}</Tag><span className="muted">采购单</span></Space></div><Space wrap>
      <Link to={returnTo}><Button disabled={busy}>返回列表</Button></Link>
      {canManage && data.status === 'DRAFT' && <><Link to={withReturn(`/purchase-orders/${data.id}/edit`, returnTo)}><Button disabled={busy || loading}>编辑草稿</Button></Link><Button type="primary" disabled={loading} onClick={() => openAction('approve')}>审核</Button></>}
      {canManage && ['DRAFT', 'APPROVED'].includes(data.status) && <Button disabled={loading} onClick={() => openAction('cancel')}>取消采购单</Button>}
      {canReceive && <Button type="primary" disabled={loading} onClick={() => openAction('receive')}>确认收货</Button>}
    </Space></div>
    {error && <Alert className="form-alert" type="error" message={error} description="当前显示上次加载的单据，请重试刷新。" action={<Button onClick={refresh}>刷新单据</Button>} showIcon />}
    <div className="surface document-section"><Steps size="small" status={data.status === 'CANCELLED' ? 'error' : 'process'} current={data.status === 'RECEIVED' ? 2 : data.status === 'APPROVED' ? 1 : 0} items={data.status === 'CANCELLED' ? [{ title: '已取消', description: dateTime(data.cancelledAt) }] : [{ title: '草稿', description: dateTime(data.createdAt) }, { title: '已审核', description: dateTime(data.approvedAt) }, { title: '已收货', description: dateTime(data.receivedAt) }]} /></div>
    <div className="surface document-section"><h2>基本信息</h2><Descriptions column={{ xs: 1, sm: 2, md: 2 }} items={[
      { key: 'supplier', label: '供应商', children: `${data.supplierName}（${data.supplierCode}）` },
      { key: 'amount', label: '采购金额', children: <strong className="quantity">¥ {money(data.totalAmount)}</strong> },
      { key: 'creator', label: '制单人', children: data.createdByName }, { key: 'created', label: '创建时间', children: dateTime(data.createdAt) },
    ]} /></div>
    <div className="surface document-section document-table"><h2>采购明细</h2><Table className="data-table" rowKey="id" columns={lineColumns} dataSource={data.lines} pagination={false} scroll={{ x: 990 }} /><p className="detail-total">采购合计 <strong>¥ {money(data.totalAmount)}</strong></p>{Boolean(data.approvedAt) && <p className="document-help muted">商品和供应商资料采用审核时的快照。</p>}</div>
    {data.receipt && <div className="surface document-section"><h2>收货结果</h2><Descriptions column={2} items={[{ key: 'no', label: '收货单号', children: data.receipt.receiptNo }, { key: 'who', label: '收货人', children: data.receipt.receivedByName }, { key: 'when', label: '收货时间', children: dateTime(data.receipt.receivedAt) }]} />{user.role !== 'FINANCE' && <Link to={withReturn(`/stock-receipts/${data.receipt.id}`, location.pathname + location.search)}><Button>查看收货单</Button></Link>}<p className="document-help muted">本次采购已形成供应商应付，由财务登记付款。</p>{['ADMIN', 'FINANCE'].includes(user.role) && <Link to={`/payables?status=ALL&purchaseOrderId=${data.id}`}><Button>查看应付</Button></Link>}</div>}
    <div className="surface document-section"><h2>操作记录</h2><Timeline items={data.events.map(event => ({ children: <><strong>{actionNames[event.action] || event.action}</strong><div className="muted">{event.operatorName}　{dateTime(event.createdAt)}</div></> }))} /></div>
    <Modal title={actionTitle} open={Boolean(action)} onCancel={() => { if (!busy) setAction(null); }} onOk={execute} okText={action === 'cancel' ? '确认取消' : action === 'approve' ? '确认审核' : '确认收货'} cancelText="返回核对" confirmLoading={busy} okButtonProps={{ disabled: conflict }} cancelButtonProps={{ disabled: busy }} closable={!busy} keyboard={!busy} maskClosable={!busy} width={680} afterClose={() => trigger.current?.focus()}>
      <p><strong>{data.orderNo}</strong>　{data.supplierName}</p>
      {action === 'receive' ? <><p>本次整单入库，确认后将增加以下库存并生成 ¥ {money(data.totalAmount)} 的供应商应付。</p><Table size="small" rowKey="skuId" columns={receiptColumns} dataSource={aggregate} pagination={false} scroll={{ x: 560 }} /></> : <p>{action === 'cancel' ? '取消后无法继续审核或收货，库存不会变化。' : '审核将核对启用资料并冻结商品、供应商与金额，之后由仓库确认收货。'}</p>}
      {actionError && <Alert className="action-error" type="error" showIcon message={actionError} description={conflict ? '单据发生状态冲突，请刷新后核对再操作。' : '操作未完成，可重试或返回核对。'} action={conflict && <Button onClick={() => { setAction(null); refresh(); }}>刷新单据</Button>} />}
    </Modal>
  </section>;
}

export function ReceiptDetailView({ user }: { user: User }) {
  const { id } = useParams(); const [params] = useSearchParams();
  const location = useLocation();
  const returnTo = safeReturn(params.get('returnTo'), user.role === 'WAREHOUSE' ? '/receipts' : '/purchase-orders');
  const { data, loading, error, refresh } = useDocument<Receipt>(`/stock-receipts/${id}`);
  if (!data && loading) return <div className="section-loading"><Spin /><p>正在加载收货单…</p></div>;
  if (!data) return <Result status="warning" title="无法打开收货单" subTitle={error} extra={<Space><Button onClick={refresh}>重试</Button><Link to={returnTo}><Button>返回来源</Button></Link></Space>} />;
  return <section><div className="page-heading document-heading"><div><h1>{data.receiptNo}</h1><p>采购收货单</p></div><Link to={returnTo}><Button>返回来源</Button></Link></div>
    {error && <Alert type="error" message={error} action={<Button onClick={refresh}>重试</Button>} />}
    <div className="surface document-section"><Descriptions column={2} items={[{ key: 'order', label: '来源采购单', children: <Link to={withReturn(`${user.role === 'WAREHOUSE' ? '/receipts' : '/purchase-orders'}/${data.purchaseOrderId}`, location.pathname + location.search)}>{data.purchaseOrderNo}</Link> }, { key: 'who', label: '收货人', children: data.receivedByName }, { key: 'when', label: '收货时间', children: dateTime(data.receivedAt) }]} /></div>
    <div className="surface document-section document-table"><h2>实际入库明细</h2><Table className="data-table" rowKey="skuId" columns={['ADMIN', 'WAREHOUSE'].includes(user.role) ? [...receiptColumns, { title: '追溯', width: 120, render: (_, line) => <Link to={`/stock-movements?skuId=${line.skuId}`}>该商品流水</Link> }] : receiptColumns} dataSource={data.lines} pagination={false} scroll={{ x: 790 }} /></div>
  </section>;
}
