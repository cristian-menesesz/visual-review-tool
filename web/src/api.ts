import { getLang, timeZone } from './i18n';
export class ApiError extends Error {
  constructor(public status: number, message: string, public data: any) { super(message); }
}

async function request<T = any>(method: string, url: string, body?: any): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: { 'x-lang': getLang(), 'x-tz': timeZone() } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as any)['content-type'] = 'application/json';
  }
  const res = await fetch(url, init);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`, data);
  return data as T;
}

export const api = {
  get: <T = any>(u: string) => request<T>('GET', u),
  post: <T = any>(u: string, b?: any) => request<T>('POST', u, b ?? {}),
  put: <T = any>(u: string, b?: any) => request<T>('PUT', u, b ?? {}),
  patch: <T = any>(u: string, b?: any) => request<T>('PATCH', u, b ?? {}),
  del: <T = any>(u: string, b?: any) => request<T>('DELETE', u, b ?? {}),
};

export function upload(url: string, files: File[] | FileList, onProgress?: (p: number) => void): Promise<any> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    for (const f of Array.from(files)) fd.append('file', f, f.name);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('x-lang', getLang());
    xhr.setRequestHeader('x-tz', timeZone());
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let data: any = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* empty */ }
      xhr.status < 300 ? resolve(data) : reject(new ApiError(xhr.status, data?.error ?? 'Upload failed', data));
    };
    xhr.onerror = () => reject(new ApiError(0, 'Upload failed: check your connection', null));
    xhr.send(fd);
  });
}
