import type { User } from '../types';
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}
let accessToken: string | null = null;
let refreshPromise: Promise<User | null> | null = null;
export function setToken(value: string | null) {
  accessToken = value;
}
export function csrf() {
  return (
    document.cookie
      .split('; ')
      .find((c) => c.startsWith('csrf_token='))
      ?.slice(11) || ''
  );
}
export async function refresh(): Promise<User | null> {
  if (!csrf()) return null;
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const r = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-CSRF-Token': csrf() },
    });
    if (!r.ok) {
      setToken(null);
      return null;
    }
    const data = await r.json();
    setToken(data.access_token);
    return data.user as User;
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}
async function error(r: Response): Promise<never> {
  const data = await r.json().catch(() => ({}));
  const detail = data.detail;
  throw new ApiError(
    r.status,
    typeof detail === 'string'
      ? detail
      : Array.isArray(detail)
        ? detail.map((d: { msg: string }) => d.msg).join('; ')
        : detail?.message || 'Не удалось выполнить запрос',
    detail?.field,
  );
}
export async function request<T>(url: string, options: RequestInit = {}, retry = true): Promise<T> {
  const r = await fetch('/api/v1' + url, {
    ...options,
    credentials: 'include',
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}),
      ...options.headers,
    },
  });
  if (r.status === 401 && retry && !url.startsWith('/auth/') && (await refresh()))
    return request(url, options, false);
  if (!r.ok) return error(r);
  if (r.status === 204) return undefined as T;
  return r.json();
}
export const post = <T>(url: string, data: unknown) =>
  request<T>(url, { method: 'POST', body: JSON.stringify(data) });
export const patch = <T>(url: string, data: unknown) =>
  request<T>(url, { method: 'PATCH', body: JSON.stringify(data) });
export async function stream(
  url: string,
  body: unknown,
  signal: AbortSignal,
  onEvent: (name: string, data: Record<string, unknown>) => void,
  retry = true,
) {
  const r = await fetch('/api/v1' + url, {
    method: 'POST',
    credentials: 'include',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
    body: JSON.stringify(body),
  });
  if (r.status === 401 && retry && (await refresh()))
    return stream(url, body, signal, onEvent, false);
  if (!r.ok) return error(r);
  if (!r.body) throw new Error('Поток недоступен');
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let terminal = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, '\n');
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const lines = frame.split('\n');
        const name =
          lines
            .find((l) => l.startsWith('event:'))
            ?.slice(6)
            .trim() || 'message';
        const data = lines
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        if (data) {
          onEvent(name, JSON.parse(data));
          if (name === 'done' || name === 'error') terminal = true;
        }
      }
      if (done) break;
    }
    if (!terminal) throw new Error('Поток прерван. Обновите историю для проверки расхода.');
  } finally {
    reader.releaseLock();
  }
}

export async function download(url: string, filename: string, retry = true): Promise<void> {
  const r = await fetch('/api/v1' + url, {
    credentials: 'include',
    headers: accessToken ? { Authorization: 'Bearer ' + accessToken } : {},
  });
  if (r.status === 401 && retry && (await refresh())) return download(url, filename, false);
  if (!r.ok) return error(r);
  const { saveFile } = await import('./export');
  saveFile(await r.blob(), filename, r.headers.get('content-type') || 'application/octet-stream');
}
