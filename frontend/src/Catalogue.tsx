import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Drawer, Empty, Form, Input, Modal, Select, Space, Switch, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError, errorMessage } from './api';
import { partnerLabels, type Page, type PartnerType, type User } from './types';
import { useAutoFilters } from './useAutoFilters';

type Kind = 'products' | 'partners' | 'inventory';
interface MasterRecord { id: number; code: string; name: string; unit?: string; type?: PartnerType; contactName?: string; phone?: string; enabled: boolean; stockQuantity?: number | null; createdAt: string; updatedAt: string }
interface FormValues { code: string; name: string; unit?: string; type?: PartnerType; contactName?: string; phone?: string; enabled: boolean }
interface Filters { q?: string; enabled?: string; type?: string }
const statusOptions = [{ label: '全部状态', value: '' }, { label: '启用', value: 'true' }, { label: '停用', value: 'false' }];
const typeOptions = Object.entries(partnerLabels).map(([value, label]) => ({ value, label }));
const safePage = (value: string | null) => value && /^\d+$/.test(value) ? Math.min(Math.max(Number(value), 1), 1000000) : 1;

export default function Catalogue({ kind, user }: { kind: Kind; user: User }) {
  const partners = kind === 'partners';
  const inventory = kind === 'inventory';
  const canEdit = user.role === 'ADMIN' && !inventory;
  const title = partners ? '往来单位' : inventory ? '库存余额' : '商品';
  const entityName = partners ? '往来单位' : '商品';
  const endpoint = partners ? '/partners' : inventory ? '/inventory' : '/skus';
  const [params, setParams] = useSearchParams();
  const page = safePage(params.get('page'));
  const size = [20, 50, 100].includes(Number(params.get('size'))) ? Number(params.get('size')) : 20;
  const q = (params.get('q') || '').slice(0, 128);
  const enabled = ['true', 'false'].includes(params.get('enabled') || '') ? params.get('enabled')! : '';
  const type = typeOptions.some(item => item.value === params.get('type')) ? params.get('type')! : '';
  const [filterForm] = Form.useForm<Filters>();
  const [editForm] = Form.useForm<FormValues>();
  const [data, setData] = useState<Page<MasterRecord>>({ items: [], total: 0, page, size });
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [revision, setRevision] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<MasterRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [statusTarget, setStatusTarget] = useState<MasterRecord | null>(null);
  const [changingStatus, setChangingStatus] = useState(false);
  const [statusError, setStatusError] = useState('');
  const triggerRef = useRef<HTMLElement | null>(null);
  const { message } = App.useApp();

  const autoFilters = useAutoFilters({ form: filterForm, values: { q, enabled, type }, onApply: changeFilters, refresh: () => setRevision(n => n + 1) });
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ page: String(page), size: String(size) });
    if (q) query.set('q', q);
    if (enabled) query.set('enabled', enabled);
    if (partners && type) query.set('type', type);
    setLoading(true); setListError('');
    api<Page<MasterRecord>>(`${endpoint}?${query}`, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) { setData(result); setLoaded(true); } }).catch(error => {
      if (!controller.signal.aborted) setListError(errorMessage(error));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [endpoint, partners, page, size, q, enabled, type, revision]);

  function changeFilters(filters: Filters) {
    if (page === 1 && q === (filters.q?.trim() || '') && enabled === (filters.enabled || '') && (!partners || type === (filters.type || ''))) return false;
    const next = new URLSearchParams({ page: '1', size: String(size) });
    if (filters.q?.trim()) next.set('q', filters.q.trim());
    if (filters.enabled) next.set('enabled', filters.enabled);
    if (filters.type && partners) next.set('type', filters.type);
    setParams(next);
    return true;
  }
  function resetFilters() { autoFilters.reset({ q: '', enabled: '', type: '' }); }
  function openEditor(record?: MasterRecord) {
    triggerRef.current = document.activeElement as HTMLElement;
    setEditing(record || null); setSaveError(''); editForm.resetFields();
    editForm.setFieldsValue(record ? { code: record.code, name: record.name, unit: record.unit, type: record.type, contactName: record.contactName || '', phone: record.phone || '', enabled: record.enabled } : { enabled: true, type: 'SUPPLIER' });
    setDrawerOpen(true);
  }
  async function save(values: FormValues) {
    setSaving(true); setSaveError('');
    const payload = {
      code: values.code.trim().toUpperCase(), name: values.name.trim(), enabled: values.enabled,
      ...(partners ? { type: values.type, contactName: values.contactName?.trim() || '', phone: values.phone?.trim() || '' } : { unit: values.unit?.trim() }),
    };
    try {
      await api(`${endpoint}${editing ? `/${editing.id}` : ''}`, { method: editing ? 'PUT' : 'POST', body: payload });
      message.success(editing ? `${entityName}已更新` : `${entityName}已新增`);
      setDrawerOpen(false); setRevision(n => n + 1);
    } catch (error) {
      setSaveError(errorMessage(error));
      if (error instanceof ApiError && error.fieldErrors) editForm.setFields(Object.entries(error.fieldErrors).filter(([name]) => ['code', 'name', 'unit', 'type', 'contactName', 'phone', 'enabled'].includes(name)).map(([name, text]) => ({ name: name as keyof FormValues, errors: [text] })));
      if (error instanceof ApiError && error.status === 409) editForm.setFields([{ name: 'code', errors: [error.message] }]);
    } finally { setSaving(false); }
  }
  async function changeStatus() {
    if (!statusTarget) return;
    setChangingStatus(true); setStatusError('');
    try {
      await api(`${endpoint}/${statusTarget.id}/status`, { method: 'PATCH', body: { enabled: !statusTarget.enabled } });
      message.success(`${entityName}已${statusTarget.enabled ? '停用' : '启用'}`); setStatusTarget(null); setRevision(n => n + 1);
    } catch (error) { setStatusError(errorMessage(error)); } finally { setChangingStatus(false); }
  }
  const columns: ColumnsType<MasterRecord> = [
    { title: partners ? '单位编码' : 'SKU 编码', dataIndex: 'code', width: 170, render: value => <span className="record-code">{value}</span> },
    { title: partners ? '单位名称' : '商品名称', dataIndex: 'name', width: partners ? 240 : 260, render: value => <span className="record-name">{value}</span> },
    ...(partners ? [
      { title: '类型', dataIndex: 'type', width: 150, render: (value: PartnerType) => partnerLabels[value] },
      { title: '联系人', dataIndex: 'contactName', width: 120, render: (value: string) => value || '—' },
      { title: '联系电话', dataIndex: 'phone', width: 160, render: (value: string) => value || '—' },
    ] : [
      { title: '单位', dataIndex: 'unit', width: 80 },
      ...(user.role !== 'PURCHASE' ? [{ title: <Tooltip title="库存由收发货单据更新，不能直接修改">库存数量</Tooltip>, dataIndex: 'stockQuantity', width: 130, align: 'right' as const, render: (value: number | null, record: MasterRecord) => <span className="quantity">{value == null ? '—' : ['ADMIN', 'WAREHOUSE'].includes(user.role) ? <Link to={`/stock-movements?skuId=${record.id}`}>{value.toLocaleString('zh-CN')}</Link> : value.toLocaleString('zh-CN')}</span> }] : []),
    ]),
    { title: '状态', dataIndex: 'enabled', width: 100, render: (value: boolean) => <Tag color={value ? 'success' : 'default'} bordered={false}>{value ? '启用' : '停用'}</Tag> },
    ...(canEdit ? [{ title: '操作', key: 'actions', fixed: 'right' as const, width: 150, render: (_: unknown, record: MasterRecord) => <Space size={4}><Button type="link" size="small" onClick={() => openEditor(record)}>编辑</Button><Button type="link" size="small" className={record.enabled ? 'muted-action' : ''} onClick={() => { setStatusTarget(record); setStatusError(''); }}>{record.enabled ? '停用' : '启用'}</Button></Space> }] : []),
  ];
  const filtered = Boolean(q || enabled || type);
  return <section aria-labelledby="catalogue-title">
    <div className="page-heading"><div><h1 id="catalogue-title">{title}</h1><p>{partners ? '维护供应商与客户的业务资料' : inventory ? '查看当前仓库的 SKU 库存数量' : '管理 SKU 编码、计量单位与启停状态'}</p></div>{canEdit && <Button type="primary" icon={<PlusOutlined aria-hidden="true" />} onClick={() => openEditor()}>新增{entityName}</Button>}</div>
    <div className="surface">
      <Form name={`${kind}-filters`} form={filterForm} layout="inline" colon={false} className="filter-bar" onValuesChange={autoFilters.onValuesChange} onSubmitCapture={event => event.preventDefault()}>
        <Form.Item name="q" label="编码 / 名称"><Input allowClear maxLength={128} placeholder={partners ? '搜索单位编码或名称' : '搜索 SKU 编码或名称'} prefix={<SearchOutlined aria-hidden="true" />} className="query-input" onCompositionStart={autoFilters.onCompositionStart} onCompositionEnd={autoFilters.onCompositionEnd} /></Form.Item>
        {partners && <Form.Item name="type" label="类型"><Select className="type-select" options={[{ label: '全部类型', value: '' }, ...typeOptions]} /></Form.Item>}
        <Form.Item name="enabled" label="状态"><Select className="status-select" options={statusOptions} /></Form.Item>
        <Button onClick={resetFilters}>重置</Button>
      </Form>
      <div className="table-toolbar"><span>{loaded ? <>共 <strong>{data.total.toLocaleString('zh-CN')}</strong> 条{partners ? '单位' : '商品'}资料</> : '资料列表'}{!canEdit && <span className="read-only">只读</span>}</span><Button type="text" icon={<ReloadOutlined aria-hidden="true" />} onClick={() => setRevision(n => n + 1)} loading={loading}>刷新</Button></div>
      {listError && <Alert className="list-alert" type="error" showIcon message={listError} description={loaded ? '以下为上次加载的结果，本次筛选或刷新尚未成功。' : '列表尚未加载，请重试。'} action={<Button size="small" onClick={() => setRevision(n => n + 1)}>重试</Button>} />}
      <Table<MasterRecord> rowKey="id" className="data-table" columns={columns} dataSource={data.items} loading={loading} scroll={{ x: partners ? 1120 : 850 }} pagination={{ current: page, pageSize: size, total: data.total, showSizeChanger: true, pageSizeOptions: [20, 50, 100], showTotal: total => `共 ${total} 条`, onChange: (nextPage, nextSize) => { const next = new URLSearchParams(params); next.set('page', String(nextSize !== size ? 1 : nextPage)); next.set('size', String(nextSize)); setParams(next); } }} locale={{ emptyText: loading ? <div className="table-empty">正在加载资料…</div> : listError ? <div className="table-empty">未能取得列表</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={filtered ? '没有匹配的资料' : `暂无${entityName}资料`}>{filtered ? <Button onClick={resetFilters}>重置筛选</Button> : canEdit ? <Button type="primary" onClick={() => openEditor()}>新增{entityName}</Button> : '请联系管理员维护基础资料'}</Empty> }} />
    </div>
    {!partners && <p className="table-note">库存数量由收发货单据更新。新建商品的初始库存为 0。</p>}
    <Drawer forceRender title={`${editing ? '编辑' : '新增'}${entityName}`} open={drawerOpen} width={480} onClose={() => { if (!saving) setDrawerOpen(false); }} closable={!saving} maskClosable={!saving} keyboard={!saving} afterOpenChange={open => { if (!open) triggerRef.current?.focus(); }} extra={<Space><Button onClick={() => setDrawerOpen(false)} disabled={saving}>取消</Button><Button type="primary" onClick={() => editForm.submit()} loading={saving}>保存</Button></Space>}>
      {saveError && <Alert type="error" message={saveError} showIcon className="form-alert" />}
      <Form name={`${kind}-editor`} form={editForm} layout="vertical" onFinish={save} requiredMark={false} disabled={saving}>
        <Form.Item name="code" label={partners ? '单位编码' : 'SKU 编码'} rules={[{ required: true, whitespace: true, message: '请输入编码' }, { pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, message: '请输入 1–64 位编码，以字母或数字开头，仅可含字母、数字、点、下划线和短横线' }]} extra="字母统一保存为大写，编码不能重复"><Input maxLength={64} placeholder={partners ? '例如 SUP-001' : '例如 SKU-001'} /></Form.Item>
        <Form.Item name="name" label={partners ? '单位名称' : '商品名称'} rules={[{ required: true, whitespace: true, message: '请输入名称' }, { max: 128, message: '名称不能超过 128 个字符' }]}><Input maxLength={128} placeholder={partners ? '请输入往来单位全称' : '请输入商品名称'} /></Form.Item>
        {partners ? <>
          <Form.Item name="type" label="单位类型" rules={[{ required: true, message: '请选择单位类型' }]}><Select options={typeOptions} /></Form.Item>
          <Form.Item name="contactName" label="联系人"><Input maxLength={64} placeholder="请输入联系人姓名" /></Form.Item>
          <Form.Item name="phone" label="联系电话"><Input maxLength={32} placeholder="请输入联系电话" inputMode="tel" /></Form.Item>
        </> : <Form.Item name="unit" label="计量单位" rules={[{ required: true, whitespace: true, message: '请输入计量单位' }, { max: 16, message: '计量单位不能超过 16 个字符' }]}><Input maxLength={16} placeholder="例如 件、箱、套" /></Form.Item>}
        <Form.Item name="enabled" label="启用状态" valuePropName="checked" extra="停用后保留历史资料，新的业务单据将无法选用。"><Switch checkedChildren="启用" unCheckedChildren="停用" /></Form.Item>
      </Form>
    </Drawer>
    <Modal title={`${statusTarget?.enabled ? '停用' : '启用'}${entityName}`} open={Boolean(statusTarget)} onCancel={() => { if (!changingStatus) setStatusTarget(null); }} onOk={changeStatus} okText={`确认${statusTarget?.enabled ? '停用' : '启用'}`} cancelText="取消" confirmLoading={changingStatus} cancelButtonProps={{ disabled: changingStatus }} closable={!changingStatus} keyboard={!changingStatus} maskClosable={!changingStatus}>
      <p>{statusTarget?.code} · {statusTarget?.name}</p><p>{statusTarget?.enabled ? '停用后将无法在新业务单据中选用，历史资料仍会保留。' : '启用后可在新的业务单据中选用。'}</p>
      {statusError && <Alert type="error" showIcon message={statusError} />}
    </Modal>
  </section>;
}
