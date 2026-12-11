import { api, API_BASE } from './client';
import type { FinalizeResult, LiveSessionDetail, LiveSessionOut } from '../types';

export interface LiveSessionCreate {
  title?: string;
  diarization: boolean;
  num_speakers?: number | null;
}

export function createLiveSession(payload: LiveSessionCreate): Promise<LiveSessionOut> {
  return api<LiveSessionOut>('/live/sessions', { method: 'POST', body: payload });
}

export function getLiveSession(id: string): Promise<LiveSessionDetail> {
  return api<LiveSessionDetail>(`/live/sessions/${id}`);
}

export function listLiveSessions(limit = 20): Promise<LiveSessionOut[]> {
  return api<LiveSessionOut[]>('/live/sessions', { query: { limit } });
}

export function deleteLiveSession(id: string): Promise<void> {
  return api<void>(`/live/sessions/${id}`, { method: 'DELETE' });
}

export function finalizeLiveSession(id: string): Promise<FinalizeResult> {
  return api<FinalizeResult>(`/live/sessions/${id}/finalize`, { method: 'POST' });
}

/** URL WebSocket-стрима; токен подставляется nginx/Vite-прокси через Authorization. */
export function liveStreamUrl(id: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}${API_BASE}/live/sessions/${id}/stream`;
}