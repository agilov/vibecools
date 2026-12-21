import { API_BASE } from '../core/types';

declare global {
  interface Window {
    __VIBECOOLS_TOKEN__?: string;
  }
}

export function getSessionToken(): string {
  return typeof window !== 'undefined' && typeof window.__VIBECOOLS_TOKEN__ === 'string'
    ? window.__VIBECOOLS_TOKEN__
    : '';
}

export function apiUrl(path: string, params?: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  const token = getSessionToken();
  if (token) qs.set('token', token);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
  }
  const query = qs.toString();
  return `${API_BASE}${path}${query ? `?${query}` : ''}`;
}

export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getSessionToken();
  if (token) headers.set('x-vibecools-token', token);
  return fetch(`${API_BASE}${path}`, { ...init, headers });
}
