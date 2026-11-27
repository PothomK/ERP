import { useEffect, useState } from 'react';
import { api, errorMessage } from './api';
import type { Page } from './types';
export function useApiList<T>(url: string) {
  const [data, setData] = useState<Page<T>>({ items: [], total: 0, page: 1, size: 20 });
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    api<Page<T>>(url, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) { setData(result); setLoaded(true); } }).catch(cause => { if (!controller.signal.aborted) setError(errorMessage(cause)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [url, revision]);
  return { data, loading, loaded, error, refresh: () => setRevision(n => n + 1) };
}
