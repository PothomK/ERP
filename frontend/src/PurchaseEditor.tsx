import { useEffect, useState } from 'react';
import { Alert, App, Button, Form, Input, InputNumber, Result, Space, Spin } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, errorMessage } from './api';
import RemoteSelect from './RemoteSelect';
import { centsText, lineCents, money, safeReturn, withReturn, type PurchaseDetail } from './purchaseTypes';
interface EditorLine { skuId?: number; quantity?: number; unitPrice?: string }
interface EditorValues { supplierId: number; lines: EditorLine[] }

export default function PurchaseEditor() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const returnTo = safeReturn(params.get('returnTo'), '/purchase-orders');
  const navigate = useNavigate();
  const [form] = Form.useForm<EditorValues>();
  const [order, setOrder] = useState<PurchaseDetail | null>(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const { message } = App.useApp();
  const lines = Form.useWatch('lines', form) as EditorLine[] | undefined;
  const amounts = (lines || []).map(line => lineCents(line?.quantity, line?.unitPrice));
  const total = amounts.length && amounts.every(value => value !== null) ? amounts.reduce<bigint>((sum, value) => sum + (value || 0n), 0n) : null;
  const maxAmount = 999999999999999999n;
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController(); setLoading(true); setLoadError('');
    api<PurchaseDetail>(`/purchase-orders/${id}`, { signal: controller.signal }).then(result => {
      setOrder(result); form.setFieldsValue({ supplierId: result.supplierId, lines: result.lines.map(line => ({ skuId: line.skuId, quantity: line.quantity, unitPrice: line.unitPrice })) });
    }).catch(cause => { if (!controller.signal.aborted) setLoadError(errorMessage(cause)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, form, revision]);
  async function refreshContext() {
    setRefreshing(true);
    try { const latest = await api<PurchaseDetail>(`/purchase-orders/${id}`); setOrder(latest); setConflict(false); setError(''); message.info(latest.status === 'DRAFT' ? '已刷新单据版本，保留未保存输入。请核对后再保存。' : '单据已不再是草稿，未保存输入已保留供核对，不能继续保存。'); }
    catch (cause) { setError(errorMessage(cause)); } finally { setRefreshing(false); }
  }
  async function save(values: EditorValues) {
    if (total === null || total <= 0n || total > maxAmount) { setError('请检查数量、单价和总金额；金额不能超过 9,999,999,999,999,999.99 元。'); return; }
    setSaving(true); setError('');
    try {
      const result = await api<PurchaseDetail>(id ? `/purchase-orders/${id}` : '/purchase-orders', { method: id ? 'PUT' : 'POST', body: { ...values, ...(id ? { version: order?.version } : {}) } });
      message.success('采购草稿已保存'); navigate(withReturn(`/purchase-orders/${result.id}`, returnTo), { replace: true });
    } catch (cause) {
      setError(errorMessage(cause));
      if (cause instanceof ApiError) {
        setConflict(cause.status === 409 && Boolean(id));
        if (cause.fieldErrors) for (const [key, text] of Object.entries(cause.fieldErrors)) {
          if (key === 'supplierId' || key === 'lines') form.setFields([{ name: key, errors: [text] }]);
          const match = /^lines\[(\d+)\]\.(skuId|quantity|unitPrice)$/.exec(key);
          if (match) form.setFields([{ name: ['lines', Number(match[1]), match[2] as keyof EditorLine], errors: [text] }]);
        }
      }
    } finally { setSaving(false); }
  }
  if (loading) return <div className="section-loading"><Spin /><p>正在加载采购草稿…</p></div>;
  if (loadError) return <Result status="warning" title="无法加载采购草稿" subTitle={loadError} extra={<Space><Button onClick={() => setRevision(n => n + 1)}>重试</Button><Link to={returnTo}><Button>返回列表</Button></Link></Space>} />;
  const editable = !order || order.status === 'DRAFT';
  return <section>
    <div className="page-heading"><div><h1>{id ? '编辑采购单' : '新建采购单'}</h1><p>{order?.orderNo || '选择供应商，维护采购明细后保存草稿'}</p></div><Link to={returnTo}><Button disabled={saving}>返回列表</Button></Link></div>
    {error && <Alert className="form-alert" type="error" showIcon message={error} description={conflict ? '当前单据可能已变更。请刷新版本并核对，已填写内容会保留。' : '未保存的输入已保留，请修正后重试。'} action={conflict && <Button loading={refreshing} onClick={refreshContext}>刷新单据版本</Button>} />}
    {!editable && order && <Alert className="form-alert" type="warning" showIcon message="此采购单已不再是草稿，不能继续保存" description="下方保留当前表单内容供核对，请查看采购单最新状态。" action={<Link to={withReturn(`/purchase-orders/${order.id}`, returnTo)}><Button>查看采购单</Button></Link>} />}
    <Form name="purchase-editor" form={form} layout="vertical" requiredMark={false} onFinish={save} initialValues={{ lines: [{ quantity: 1 }] }} disabled={saving || !editable}>
      <div className="surface document-section"><h2>采购信息</h2><Form.Item name="supplierId" label="供应商" rules={[{ required: true, message: '请选择启用的供应商' }]} style={{ maxWidth: 580 }}><RemoteSelect kind="supplier" placeholder="输入供应商编码或名称搜索" initialOptions={order ? [{ value: order.supplierId, label: `${order.supplierCode} / ${order.supplierName}` }] : []} /></Form.Item><p className="muted document-help">只能选择启用的商品和供应商。资料会在审核时再次核对，并保留当时的名称与单位。</p></div>
      <div className="surface document-section"><h2>采购明细</h2><Form.List name="lines" rules={[{ validator: async (_, value) => { if (!value?.length || value.length > 100) throw new Error('采购明细须为 1–100 行'); } }]}>
        {(fields, { add, remove }, { errors }) => <><div className="line-editor-scroll"><table className="line-editor"><thead><tr><th>商品</th><th>数量</th><th>采购单价（元）</th><th>小计（元）</th><th>操作</th></tr></thead><tbody>{fields.map((field, index) => <tr key={field.key}>
          <td><Form.Item name={[field.name, 'skuId']} label={`第${index + 1}行商品`} rules={[{ required: true, message: '请选择商品' }]}><RemoteSelect kind="sku" placeholder="搜索 SKU 编码或名称" initialOptions={order?.lines.map(line => ({ value: line.skuId, label: `${line.skuCode} / ${line.skuName}（${line.unit}）` }))} /></Form.Item></td>
          <td><Form.Item name={[field.name, 'quantity']} label={`第${index + 1}行数量`} rules={[{ required: true, message: '请输入数量' }, { type: 'number', min: 1, max: 2147483647, validator: async (_, value) => { if (!Number.isInteger(value) || value < 1 || value > 2147483647) throw new Error('数量须为正整数'); } }]}><InputNumber style={{ width: '100%' }} min={1} max={2147483647} controls={false} /></Form.Item></td>
          <td><Form.Item name={[field.name, 'unitPrice']} label={`第${index + 1}行单价`} rules={[{ required: true, message: '请输入单价' }, { validator: async (_, value) => { if (!/^\d{1,16}(\.\d{1,2})?$/.test(value || '') || (lineCents(1, value) || 0n) <= 0n) throw new Error('单价须大于0且最多两位小数'); } }]}><Input inputMode="decimal" maxLength={19} placeholder="0.00" /></Form.Item></td>
          <td className="line-subtotal">{amounts[index] == null ? '—' : money(centsText(amounts[index]!))}</td>
          <td><Button type="text" aria-label={`删除第${index + 1}行`} disabled={fields.length === 1 || saving || !editable} icon={<DeleteOutlined aria-hidden="true" />} onClick={() => remove(field.name)} /></td>
        </tr>)}</tbody></table></div><Form.ErrorList errors={errors} /><Button icon={<PlusOutlined aria-hidden="true" />} disabled={fields.length >= 100 || saving || !editable} onClick={() => add({ quantity: 1 })}>添加明细</Button></>}
      </Form.List></div>
      <div className="document-footer"><div><span className="muted">采购合计</span><strong className="document-total">¥ {total === null ? '—' : money(centsText(total))}</strong><small>实际金额以保存后的单据为准</small></div><Button type="primary" htmlType="submit" loading={saving} disabled={refreshing || conflict || !editable}>保存草稿</Button></div>
    </Form>
  </section>;
}
