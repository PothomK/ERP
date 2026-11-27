import { Alert, Button, Empty, Form, Input, Select, Table, Tag } from 'antd';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { ColumnsType } from 'antd/es/table';
import type { User } from './types';
import { dateTime, money, safePage, statusColors, statusNames, withReturn, type SalesOrder, type SalesStatus } from './salesTypes';
import { useApiList } from './useApiList';
import { useAutoFilters } from './useAutoFilters';

interface SalesFilters { q: string; status: string }

export default function SalesList({ user, shipping = false }: { user: User; shipping?: boolean }) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [form] = Form.useForm<SalesFilters>();
  const page = safePage(params.get('page'));
  const size = [20, 50, 100].includes(Number(params.get('size'))) ? Number(params.get('size')) : 20;
  const q = (params.get('q') || '').slice(0, 128);
  const defaultStatus = shipping ? 'APPROVED' : '';
  const status = params.has('status') ? params.get('status') || '' : defaultStatus;
  const customerId = params.get('customerId') || '';
  const query = new URLSearchParams({ q, status, page: String(page), size: String(size) });
  if (customerId) query.set('customerId', customerId);
  const { data, loaded, loading, error, refresh } = useApiList<SalesOrder>(`/sales-orders?${query}`);
  const filters = useAutoFilters<SalesFilters>({ form, values: { q, status }, onApply: filter, refresh });
  const statuses = user.role === 'WAREHOUSE' || shipping ? ['APPROVED', 'SHIPPED'] : Object.keys(statusNames);
  const returnTo = location.pathname + location.search;
  const detailPath = (id: number) => withReturn(`${shipping ? '/shipments' : '/sales-orders'}/${id}`, returnTo);
  const columns: ColumnsType<SalesOrder> = [
    { title: '销售单号', dataIndex: 'orderNo', width: 250, render: (value, row) => <Link to={detailPath(row.id)}>{value}</Link> },
    { title: '客户', dataIndex: 'customerName', width: 230, render: (value, row) => <><div className="record-name">{value}</div><small className="muted">{row.customerCode}</small></> },
    { title: '销售金额（元）', dataIndex: 'totalAmount', width: 170, align: 'right', render: value => <span className="quantity">{money(value)}</span> },
    { title: '状态', dataIndex: 'status', width: 110, render: (value: SalesStatus) => <Tag color={statusColors[value]}>{statusNames[value]}</Tag> },
    { title: '创建时间', dataIndex: 'createdAt', width: 180, render: dateTime },
    { title: '操作', width: 90, fixed: 'right', render: (_, row) => <Link to={detailPath(row.id)}>查看</Link> },
  ];
  function filter(values: SalesFilters) {
    const nextQ = values.q.trim();
    if (nextQ === q.trim() && values.status === status && page === 1 && !customerId) return false;
    setParams(new URLSearchParams({ q: nextQ, status: values.status, page: '1', size: String(size) }));
    return true;
  }
  const resetFilters = () => filters.reset({ q: '', status: defaultStatus });
  return <section>
    <div className="page-heading"><div><h1>{shipping ? '出库' : '销售单'}</h1><p>{shipping ? '核对已审核销售单，逐单确认整单出库' : '从销售草稿到审核、出库的完整记录'}</p></div>{!shipping && user.role === 'SALES' && <Link to={withReturn('/sales-orders/new', returnTo)}><Button type="primary" icon={<PlusOutlined aria-hidden="true" />}>新建销售单</Button></Link>}</div>
    <div className="surface">
      <Form name={shipping ? 'shipments-filter' : 'sales-filter'} form={form} layout="inline" colon={false} className="filter-bar" onValuesChange={filters.onValuesChange} onSubmitCapture={event => event.preventDefault()}>
        <Form.Item label="单号 / 客户" name="q"><Input className="query-input" maxLength={128} allowClear placeholder="搜索销售单号、客户编码或名称" prefix={<SearchOutlined aria-hidden="true" />} onCompositionStart={filters.onCompositionStart} onCompositionEnd={filters.onCompositionEnd} /></Form.Item>
        <Form.Item label="单据状态" name="status"><Select style={{ width: 130 }} options={[{ value: '', label: '全部可见状态' }, ...statuses.map(value => ({ value, label: statusNames[value as SalesStatus] }))]} /></Form.Item>
        <Button onClick={resetFilters}>重置</Button>
      </Form>
      <div className="table-toolbar"><span>共 <strong>{data.total}</strong> 张销售单{shipping && status === 'APPROVED' ? '待出库' : ''}</span><Button type="text" icon={<ReloadOutlined aria-hidden="true" />} loading={loading} onClick={refresh}>刷新</Button></div>
      {error && <Alert className="list-alert" type="error" showIcon message={error} description={loaded ? '以下为上次加载的结果，本次查询尚未成功。' : '列表加载失败，请重试。'} action={<Button onClick={refresh}>重试</Button>} />}
      <Table rowKey="id" className="data-table" columns={columns} dataSource={data.items} loading={loading} scroll={{ x: 1030 }} pagination={{ current: page, pageSize: size, total: data.total, showSizeChanger: true, pageSizeOptions: [20, 50, 100], onChange: (next, nextSize) => { const values = new URLSearchParams(params); values.set('page', String(nextSize !== size ? 1 : next)); values.set('size', String(nextSize)); setParams(values); } }} locale={{ emptyText: loading ? '正在加载销售单…' : error ? '暂未取得列表' : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={shipping && status === 'APPROVED' ? '暂无待出库销售单' : '没有匹配的销售单'}><Button onClick={resetFilters}>重置筛选</Button></Empty> }} />
    </div>
  </section>;
}
