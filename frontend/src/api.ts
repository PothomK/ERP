const TOKEN_KEY = 'erp.access-token';
export const authExpiredEvent = 'erp:auth-expired';
export const tokenStore = {
  get: () => sessionStorage.getItem(TOKEN_KEY),
  set: (token: string) => sessionStorage.setItem(TOKEN_KEY, token),
  clear: () => sessionStorage.removeItem(TOKEN_KEY),
};
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public fieldErrors?: Record<string, string>) { super(message); }
}
export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const token = tokenStore.get();
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method || 'GET', signal: options.signal,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', '暂时无法连接服务器，请检查网络后重试。');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login') {
      tokenStore.clear();
      window.dispatchEvent(new Event(authExpiredEvent));
    }
    throw new ApiError(response.status, data?.code || 'REQUEST_FAILED', data?.message || (response.status === 403 ? '当前角色没有此操作权限。' : '请求未完成，请稍后重试。'), data?.fieldErrors);
  }
  if (data === null && response.status !== 204) throw new ApiError(502, 'INVALID_RESPONSE', '服务器返回了无法识别的结果，请重试。');
  return data as T;
}
export function errorMessage(error: unknown): string { return error instanceof Error ? error.message : '请求失败，请重试。'; }
