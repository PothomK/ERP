import { useEffect, useState } from 'react';
import { Alert, Button, Select, Spin } from 'antd';
import type { SelectProps } from 'antd';
import { api, errorMessage } from './api';
import type { Page } from './types';

export interface LookupOption { value: number; label: string }
interface LookupRecord { id: number; code: string; name: string; type?: string }
type Props = Omit<SelectProps<number>, 'options' | 'onSearch'> & { kind: 'sku' | 'supplier' | 'customer'; initialOptions?: LookupOption[]; activeOnly?: boolean };
/** Search and explicit pagination keep every permitted record reachable. */
export default function RemoteSelect({ kind, initialOptions = [], activeOnly = true, ...props }: Props) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [options, setOptions] = useState<LookupOption[]>([]);
  const [selectedLabels, setSelectedLabels] = useState<Map<number, string>>(new Map());
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => { const timer = window.setTimeout(() => { setQuery(search); setPage(1); }, 250); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    const params = new URLSearchParams({ q: query, page: String(page), size: '20' });
    if (activeOnly) params.set('enabled', 'true');
    api<Page<LookupRecord>>(`/${kind === 'sku' ? 'skus' : 'partners'}?${params}`, { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return;
      const next = data.items.filter(item => kind === 'sku' || item.type === 'BOTH' || item.type === (kind === 'supplier' ? 'SUPPLIER' : 'CUSTOMER')).map(item => ({ value: item.id, label: `${item.code} / ${item.name}` }));
      setOptions(old => page === 1 ? next : [...old, ...next]); setTotal(data.total);
    }).catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [kind, activeOnly, query, page, revision]);
  // Snapshots and cached selections label the value only. The dropdown contains
  // exclusively current permitted API results, never historical/disabled rows.
  const labels = new Map([...initialOptions.map(option => [option.value, option.label] as const), ...selectedLabels, ...options.map(option => [option.value, option.label] as const)]);
  return <Select<number> {...props} showSearch filterOption={false} loading={loading} onSearch={setSearch} options={options} style={{ width: '100%', ...props.style }}
    labelRender={({ value, label }) => typeof value === 'number' ? labels.get(value) || label || '正在加载所选资料…' : label}
    onSelect={(value, option) => { if (typeof option.label === 'string') setSelectedLabels(old => new Map(old).set(value, option.label as string)); props.onSelect?.(value, option); }}
    notFoundContent={loading ? <Spin size="small" /> : error ? '加载失败，请重试' : activeOnly ? '没有匹配的启用资料' : '没有匹配的资料'}
    popupRender={menu => <>{menu}<div className="lookup-footer" onMouseDown={event => event.preventDefault()}>
      {error ? <Alert type="error" message={error} action={<Button size="small" onClick={() => setRevision(n => n + 1)}>重试</Button>} /> : page * 20 < total ? <Button block size="small" loading={loading} onClick={() => setPage(n => n + 1)}>加载更多</Button> : <span>可按编码或名称搜索{total ? `，共 ${total} 条` : ''}</span>}
    </div></>} />;
}
