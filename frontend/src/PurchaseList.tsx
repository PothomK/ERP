import { Alert, Button, Empty, Form, Input, Select, Table, Tag } from 'antd';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { ColumnsType } from 'antd/es/table';
import type { User } from './types';
import { dateTime, money, safePage, statusColors, statusNames, withReturn, type PurchaseOrder, type PurchaseStatus } from './purchaseTypes';
import { useApiList } from './useApiList';
import { useAutoFilters } from './useAutoFilters';

interface PurchaseFilters { q: string; status: string }

export default function PurchaseList({ user, receiving = false }: { user: User; receiving?: boolean }) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [form] = Form.useForm<PurchaseFilters>();
  const page = safePage(params.get('page'));
  const size = [20, 50, 100].includes(Number(params.get('size'))) ? Number(params.get('size')) : 20;
  const q = (params.get('q') || '').slice(0, 128);
  const defaultStatus = receiving ? 'APPROVED' : user.role === 'FINANCE' ? 'RECEIVED' : '';
  const status = params.has('status') ? params.get('status') || '' : defaultStatus;
  const supplierId = params.get('supplierId') || '';
  const query = new URLSearchParams({ q, status, page: String(page), size: String(size) });
  if (supplierId) query.set('supplierId', supplierId);
  const { data, loaded, loading, error, refresh } = useApiList<PurchaseOrder>(`/purchase-orders?${query}`);
  const filters = useAutoFilters<PurchaseFilters>({ form, values: { q, status }, onApply: filter, refresh });
  const statuses = user.role === 'FINANCE' ? ['RECEIVED'] : user.role === 'WAREHOUSE' || receiving ? ['APPROVED', 'RECEIVED'] : Object.keys(statusNames);
  const returnTo = location.pathname + location.search;
  const detailPath = (id: number) => withReturn(`${receiving ? '/receipts' : '/purchase-orders'}/${id}`, returnTo);
  const columns: ColumnsType<PurchaseOrder> = [
    { title: '采购单号', dataIndex: 'orderNo', width: 250, render: (value, row) => <Link to={detailPath(row.id)}>{value}</Link> },
    { title: '供应商', dataIndex: 'supplierName', width: 230, render: (value, row) => <><div className="record-name">{value}</div><small className="muted">{row.supplierCode}</small></> },
    { title: '采购金额（元）', dataIndex: 'totalAmount', width: 170, align: 'right', render: value => <span className="quantity">{money(value)}</span> },
    { title: '状态', dataIndex: 'status', width: 110, render: (value: PurchaseStatus) => <Tag color={statusColors[value]}>{statusNames[value]}</Tag> },
    { title: '创建时间', dataIndex: 'createdAt', width: 180, render: dateTime },
    { title: '操作', width: 90, fixed: 'right', render: (_, row) => <Link to={detailPath(row.id)}>查看</Link> },
  ];
  function filter(values: PurchaseFilters) {
    const nextQ = values.q.trim();
    if (nextQ === q.trim() && values.status === status && page === 1 && !supplierId) return false;
    setParams(new URLSearchParams({ q: nextQ, status: values.status, page: '1', size: String(size) }));
    return true;
  }
  const resetFilters = () => filters.reset({ q: '', status: defaultStatus });
  return <section>
    <div className="page-heading"><div><h1>{receiving ? '收货' : '采购单'}</h1><p>{receiving ? '核对已审核采购单，逐单确认整单收货' : user.role === 'FINANCE' ? '查看已收货采购单及采购金额' : '从采购草稿到审核、收货的完整记录'}</p></div>{!receiving && user.role === 'PURCHASE' && <Link to={withReturn('/purchase-orders/new', returnTo)}><Button type="primary" icon={<PlusOutlined aria-hidden="true" />}>新建采购单</Button></Link>}</div>
    <div className="surface">
      <Form name={receiving ? 'receipts-filter' : 'purchase-filter'} form={form} layout="inline" colon={false} className="filter-bar" onValuesChange={filters.onValuesChange} onSubmitCapture={event => event.preventDefault()}>
        <Form.Item label="单号 / 供应商" name="q"><Input className="query-input" maxLength={128} allowClear placeholder="搜索采购单号、供应商编码或名称" prefix={<SearchOutlined aria-hidden="true" />} onCompositionStart={filters.onCompositionStart} onCompositionEnd={filters.onCompositionEnd} /></Form.Item>
        <Form.Item label="单据状态" name="status"><Select style={{ width: 130 }} options={[{ value: '', label: '全部可见状态' }, ...statuses.map(value => ({ value, label: statusNames[value as PurchaseStatus] }))]} /></Form.Item>
        <Button onClick={resetFilters}>重置</Button>
      </Form>
      <div className="table-toolbar"><span>共 <strong>{data.total}</strong> 张采购单{receiving && status === 'APPROVED' ? '待收货' : ''}</span><Button type="text" icon={<ReloadOutlined aria-hidden="true" />} loading={loading} onClick={refresh}>刷新</Button></div>
      {error && <Alert className="list-alert" type="error" showIcon message={error} description={loaded ? '以下为上次加载的结果，本次查询尚未成功。' : '列表加载失败，请重试。'} action={<Button onClick={refresh}>重试</Button>} />}
      <Table rowKey="id" className="data-table" columns={columns} dataSource={data.items} loading={loading} scroll={{ x: 1030 }} pagination={{ current: page, pageSize: size, total: data.total, showSizeChanger: true, pageSizeOptions: [20, 50, 100], onChange: (next, nextSize) => { const values = new URLSearchParams(params); values.set('page', String(nextSize !== size ? 1 : next)); values.set('size', String(nextSize)); setParams(values); } }} locale={{ emptyText: loading ? '正在加载采购单…' : error ? '暂未取得列表' : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={receiving && status === 'APPROVED' ? '暂无待收货采购单' : '没有匹配的采购单'}><Button onClick={resetFilters}>重置筛选</Button></Empty> }} />
    </div>
  </section>;
}
