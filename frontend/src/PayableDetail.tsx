import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Descriptions, Form, Input, Modal, Result, Space, Spin, Table, Tag } from 'antd';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import type { ColumnsType } from 'antd/es/table';
import { api, ApiError, errorMessage } from './api';
import type { User } from './types';
import { amountCents, centsText, dateTime, money, payableStatusColors, payableStatusNames, safeReturn, withReturn, type PayableDetail, type Payment } from './payableTypes';

interface PendingPayment { requestId: string; amount: string }
function readPending(key: string): PendingPayment | null {
  try {
    const raw = localStorage.getItem(key); if (!raw) return null;
    const value = JSON.parse(raw);
    return typeof value?.requestId === 'string' && typeof value?.amount === 'string' && amountCents(value.amount) !== null ? value : null;
  } catch { return null; }
}
const paymentColumns: ColumnsType<Payment> = [
  { title: '付款记录', dataIndex: 'id', width: 120, render: value => `#${value}` },
  { title: '登记金额（元）', dataIndex: 'amount', width: 190, align: 'right', render: value => <span className="quantity">{money(value)}</span> },
  { title: '登记人', dataIndex: 'registeredByName', width: 180 },
  { title: '登记时间', dataIndex: 'registeredAt', width: 210, render: dateTime },
];
export default function PayableDetailView({ user }: { user: User }) {
  const { id } = useParams(); const [params] = useSearchParams(); const location = useLocation();
  const returnTo = safeReturn(params.get('returnTo'), '/payables');
  const storageKey = `erp.pending-payment:${user.id}:${id}`;
  const [pending, setPending] = useState(() => readPending(storageKey));
  const [data, setData] = useState<PayableDetail | null>(null);
  const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(''); const [notice, setNotice] = useState('');
  const [form] = Form.useForm<{ amount: string }>();
  const amount = Form.useWatch('amount', form) || '';
  const trigger = useRef<HTMLElement | null>(null); const busyRef = useRef(false);
  const readController = useRef<AbortController | null>(null);
  const { message } = App.useApp();
  const refresh = useCallback(async () => {
    readController.current?.abort(); const controller = new AbortController(); readController.current = controller;
    setLoading(true); setError('');
    try { const result = await api<PayableDetail>(`/payables/${id}`, { signal: controller.signal }); if (!controller.signal.aborted) setData(result); }
    catch (cause) { if (!controller.signal.aborted) setError(errorMessage(cause)); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, [id]);
  useEffect(() => { void refresh(); return () => readController.current?.abort(); }, [refresh]);
  useEffect(() => {
    const syncPending = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || event.key !== storageKey || busyRef.current) return;
      const saved = readPending(storageKey); setPending(saved);
      if (saved) form.setFieldValue('amount', saved.amount);
      else void refresh();
    };
    window.addEventListener('storage', syncPending);
    return () => window.removeEventListener('storage', syncPending);
  }, [storageKey, form, refresh]);
  function openPayment() {
    trigger.current = document.activeElement as HTMLElement; setActionError(''); setOpen(true);
    if (pending) form.setFieldValue('amount', pending.amount);
  }
  async function execute() {
    if (!data || busyRef.current || user.role !== 'FINANCE') return;
    busyRef.current = true;
    try {
      if (!navigator.locks) { setActionError('此浏览器无法协调付款操作，请使用最新版 Chrome 或 Edge 后重试。本次未提交。'); return; }
      await navigator.locks.request(storageKey, { ifAvailable: true }, async lock => {
        if (!lock) {
          const saved = readPending(storageKey); setPending(saved); if (saved) form.setFieldValue('amount', saved.amount);
          setActionError('另一页面正在处理此应付，请等待完成后刷新并核对。'); return;
        }
        await executeLocked();
      });
    } finally { busyRef.current = false; }
  }
  async function executeLocked() {
    if (!data) return;
    let request = readPending(storageKey);
    if (request && request.requestId !== pending?.requestId) {
      setPending(request); form.setFieldValue('amount', request.amount); setActionError('另一页面已有待确认付款，请先核对这笔金额再重试。'); return;
    }
    if (!request && pending) {
      setPending(null); setActionError('该笔付款已在另一页面处理，请核对最新付款记录后再操作。'); await refresh(); return;
    }
    if (!request) {
      try { const values = await form.validateFields(); request = { requestId: crypto.randomUUID(), amount: centsText(amountCents(values.amount.trim())!) }; }
      catch { return; }
      // Persist before sending: closing/reloading must never create a new attempt for an unknown result.
      try { localStorage.setItem(storageKey, JSON.stringify(request)); }
      catch { setActionError('当前浏览器无法保存待确认付款，请恢复浏览器存储后重试。本次未提交。'); return; }
      setPending(request);
    }
    setBusy(true); setActionError(''); setNotice('');
    const controller = new AbortController(); const timeout = window.setTimeout(() => controller.abort(), 30000);
    try {
      const result = await api<Payment>(`/payables/${id}/payments`, { method: 'POST', body: request, signal: controller.signal });
      if (result.requestId !== request.requestId || result.payableId !== data.id || amountCents(result.amount || '') !== amountCents(request.amount)) throw new ApiError(502, 'INVALID_PAYMENT_RESULT', '暂时无法核实付款登记结果。');
      localStorage.removeItem(storageKey); setPending(null); form.resetFields(); setOpen(false);
      setNotice(`已确认登记 ¥ ${money(result.amount)}，付款记录 #${result.id}。`); message.success('付款已登记'); await refresh();
    } catch (cause) {
      const knownFailure = cause instanceof ApiError && ([400, 403, 404].includes(cause.status) || (cause.status === 409 && ['PAYMENT_EXCEEDS_REMAINING', 'PAYMENT_REQUEST_CONFLICT'].includes(cause.code)));
      if (knownFailure) { localStorage.removeItem(storageKey); setPending(null); }
      setActionError(controller.signal.aborted ? '等待付款结果超时，请重试本笔登记以核实结果。' : errorMessage(cause));
      if (knownFailure) await refresh();
    } finally { window.clearTimeout(timeout); setBusy(false); }
  }
  if (!data && loading) return <div className="section-loading"><Spin /><p>正在加载应付…</p></div>;
  if (!data) return <Result status="warning" title="无法打开应付" subTitle={error} extra={<Space><Button onClick={refresh}>重试</Button><Link to={returnTo}><Button>返回列表</Button></Link></Space>} />;
  const canRegister = user.role === 'FINANCE' && (data.status !== 'PAID' || Boolean(pending));
  return <section>
    <div className="page-heading document-heading"><div><h1>应付详情</h1><Space><Tag color={payableStatusColors[data.status]}>{payableStatusNames[data.status]}</Tag><span className="muted">采购收货生成的供应商应付</span></Space></div><Space wrap><Link to={returnTo}><Button disabled={busy}>返回列表</Button></Link><Button loading={loading} disabled={busy} onClick={refresh}>刷新应付</Button>{canRegister && <Button type="primary" disabled={busy || (!pending && (loading || Boolean(error)))} onClick={openPayment}>{pending ? '核对付款结果' : '登记付款'}</Button>}</Space></div>
    {notice && <Alert className="form-alert" type="success" showIcon message={notice} />}
    {error && <Alert className="form-alert" type="error" showIcon message={error} description="当前显示上次加载的应付；请刷新余额后再登记新付款。" action={<Button onClick={refresh}>重试刷新</Button>} />}
    {pending && user.role === 'FINANCE' && <Alert className="form-alert" type="warning" showIcon message={`有一笔 ¥ ${money(pending.amount)} 的付款结果待确认`} description="请先核对本笔结果。重试会沿用原登记，不会重复记账；关闭确认框或刷新页面后仍可继续核对。" />}
    <div className="surface document-section"><h2>应付信息</h2><Descriptions column={{ xs: 1, sm: 2 }} items={[
      { key: 'supplier', label: '供应商', children: `${data.supplierName}（${data.supplierCode}）` },
      { key: 'source', label: '来源采购单', children: <Link to={withReturn(`/purchase-orders/${data.purchaseOrderId}`, location.pathname + location.search)}>{data.purchaseOrderNo}</Link> },
      { key: 'date', label: '生成时间', children: dateTime(data.createdAt) },
    ]} /><dl className="payable-balances"><div><dt>应付金额（元）</dt><dd>{money(data.totalAmount)}</dd></div><div><dt>累计已付（元）</dt><dd>{money(data.paidAmount)}</dd></div><div><dt>剩余应付（元）</dt><dd>{money(data.remainingAmount)}</dd></div></dl></div>
    <div className="surface document-section document-table"><h2>付款记录</h2><Table rowKey="id" className="data-table" columns={paymentColumns} dataSource={data.payments} loading={loading} pagination={false} scroll={{ x: 700 }} locale={{ emptyText: '尚未登记付款' }} /></div>
    <Modal forceRender title={pending ? '核对付款结果' : '登记付款'} open={open} width={600} onCancel={() => { if (!busy) setOpen(false); }} onOk={execute} okText={pending ? '重试本笔登记' : '确认登记'} cancelText="返回核对" confirmLoading={busy} okButtonProps={{ disabled: !pending && (loading || Boolean(error)) }} cancelButtonProps={{ disabled: busy }} closable={!busy} keyboard={!busy} maskClosable={!busy} afterClose={() => trigger.current?.focus()}>
      <p className="record-name">{data.supplierName}</p><p className="record-code">{data.purchaseOrderNo}</p>
      <p>当前剩余应付：<strong className="quantity">¥ {money(data.remainingAmount)}</strong></p>
      <p className="muted">请核对已实际支付的金额，确认后将计入付款记录。</p>
      <Form name="payment-register" form={form} layout="vertical" requiredMark={false} onSubmitCapture={event => event.preventDefault()}>
        <Form.Item label="本次付款金额" name="amount" rules={[{ validator: (_, value) => {
          if (pending) return Promise.resolve();
          const cents = typeof value === 'string' ? amountCents(value.trim()) : null;
          if (cents === null || cents <= 0n) return Promise.reject(new Error('请输入大于零、最多两位小数的金额'));
          if (cents > amountCents(data.remainingAmount)!) return Promise.reject(new Error(`金额不能超过当前剩余 ¥ ${money(data.remainingAmount)}`));
          return Promise.resolve();
        } }]}><Input inputMode="decimal" autoComplete="off" maxLength={19} placeholder="例如 80.00" disabled={busy || Boolean(pending)} /></Form.Item>
      </Form>
      {amountCents(amount.trim()) !== null && <p>本次登记：<strong className="quantity">¥ {money(centsText(amountCents(amount.trim())!))}</strong></p>}
      {pending && <Alert type="warning" showIcon message="本笔结果尚未确认，金额已锁定" description="请重试本笔登记以核实结果。核实前请勿另行登记同一笔付款。" />}
      {actionError && <Alert className="action-error" type="error" showIcon message={actionError} description={pending ? '结果待确认，重试将使用本笔原始信息。' : '输入金额已保留，请核对当前余额与付款记录后再操作。'} />}
    </Modal>
  </section>;
}
