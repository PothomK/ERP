import { Alert, Button, Empty, Form, Input, Select, Table, Tag } from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { ColumnsType } from 'antd/es/table';
import { dateTime, money, safePage, payableStatusColors, payableStatusNames, withReturn, type Payable, type PayableStatus } from './payableTypes';
import { useApiList } from './useApiList';
import { useAutoFilters } from './useAutoFilters';

interface Filters { q: string; status: string }
export default function PayableList() {
  const [params, setParams] = useSearchParams(); const location = useLocation();
  const [form] = Form.useForm<Filters>();
  const page = safePage(params.get('page'));
  const size = [20, 50, 100].includes(Number(params.get('size'))) ? Number(params.get('size')) : 20;
  const q = (params.get('q') || '').slice(0, 128);
  const status = params.get('status') || 'OPEN';
  const purchaseOrderId = params.get('purchaseOrderId') || '';
  const query = new URLSearchParams({ q, status, page: String(page), size: String(size) });
  if (purchaseOrderId) query.set('purchaseOrderId', purchaseOrderId);
  const { data, loaded, loading, error, refresh } = useApiList<Payable>(`/payables?${query}`);
  const filters = useAutoFilters<Filters>({ form, values: { q, status }, onApply: filter, refresh });
  const reset = () => filters.reset({ q: '', status: 'OPEN' });
  const detail = (id: number) => withReturn(`/payables/${id}`, location.pathname + location.search);
  function filter(values: Filters) {
    if (values.q.trim() === q.trim() && values.status === status && page === 1 && !purchaseOrderId) return false;
    setParams(new URLSearchParams({ q: values.q.trim(), status: values.status, page: '1', size: String(size) })); return true;
  }
  const columns: ColumnsType<Payable> = [
    { title: '采购单号', dataIndex: 'purchaseOrderNo', width: 240, render: (value, row) => <Link to={detail(row.id)} aria-label={`查看应付：${value}`}>{value}</Link> },
    { title: '供应商', dataIndex: 'supplierName', width: 220, render: (value, row) => <><div className="record-name">{value}</div><small className="muted">{row.supplierCode}</small></> },
    ...(['totalAmount', 'paidAmount', 'remainingAmount'] as const).map((key, index) => ({ title: ['应付（元）', '已付（元）', '剩余（元）'][index], dataIndex: key, width: 150, align: 'right' as const, render: (value: string) => <span className="quantity">{money(value)}</span> })),
    { title: '状态', dataIndex: 'status', width: 115, render: (value: PayableStatus) => <Tag color={payableStatusColors[value]}>{payableStatusNames[value]}</Tag> },
    { title: '生成时间', dataIndex: 'createdAt', width: 180, render: dateTime },
    { title: '操作', width: 90, fixed: 'right', render: (_, row) => <Link to={detail(row.id)}>查看</Link> },
  ];
  return <section><div className="page-heading"><div><h1>供应商应付</h1><p>核对应付余额，追溯采购与逐笔付款</p></div></div><div className="surface">
    <Form name="payables-filter" form={form} layout="inline" colon={false} className="filter-bar" onValuesChange={filters.onValuesChange} onSubmitCapture={event => event.preventDefault()}>
      <Form.Item label="供应商 / 采购单号" name="q"><Input className="query-input" allowClear maxLength={128} placeholder="搜索供应商或采购单号" prefix={<SearchOutlined aria-hidden="true" />} onCompositionStart={filters.onCompositionStart} onCompositionEnd={filters.onCompositionEnd} /></Form.Item>
      <Form.Item label="付款状态" name="status"><Select style={{ width: 150 }} options={[{ value: 'OPEN', label: '未结清' }, { value: 'ALL', label: '全部状态' }, ...Object.entries(payableStatusNames).map(([value, label]) => ({ value, label }))]} /></Form.Item><Button onClick={reset}>重置</Button>
    </Form>
    <div className="table-toolbar"><span>共 <strong>{data.total}</strong> 笔{status === 'OPEN' ? '未结清' : ''}应付</span><Button type="text" icon={<ReloadOutlined aria-hidden="true" />} loading={loading} onClick={refresh}>刷新</Button></div>
    {error && <Alert className="list-alert" type="error" showIcon message={error} description={loaded ? '以下为上次加载的结果，本次查询尚未成功。' : '列表加载失败，请重试。'} action={<Button onClick={refresh}>重试</Button>} />}
    <Table rowKey="id" className="data-table" columns={columns} dataSource={data.items} loading={loading} scroll={{ x: 1295 }} pagination={{ current: page, pageSize: size, total: data.total, showSizeChanger: true, pageSizeOptions: [20, 50, 100], onChange: (next, nextSize) => { const values = new URLSearchParams(params); values.set('page', String(nextSize !== size ? 1 : next)); values.set('size', String(nextSize)); setParams(values); } }} locale={{ emptyText: loading ? '正在加载应付…' : error ? '暂未取得列表' : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={status === 'OPEN' && !q ? '暂无未结清应付' : '没有匹配的应付'}><Button onClick={reset}>重置筛选</Button></Empty> }} />
  </div></section>;
}
