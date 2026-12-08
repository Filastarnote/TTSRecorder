import type { ApiErrorPayload } from '../types';

export const API_BASE = '/api/v1';

export type QueryValue = string | number | boolean | undefined | null;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  query?: Record<string, QueryValue>;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

const FALLBACK_MESSAGES: Record<number, string> = {
  400: 'Некорректный запрос',
  401: 'Нет доступа к API. Проверьте, что на сервере задан API_TOKEN.',
  403: 'Доступ запрещён',
  404: 'Не найдено',
  409: 'Действие пока недоступно',
  413: 'Файл слишком большой',
  422: 'Данные не прошли проверку',
  429: 'Слишком много запросов',
  500: 'Внутренняя ошибка сервера',
  502: 'Бэкенд недоступен',
  503: 'Сервис временно недоступен',
  504: 'Бэкенд не ответил вовремя',
};

function parseJsonSafe(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function toApiError(response: Response): Promise<ApiError> {
  const text = await response.text().catch(() => '');
  const payload = parseJsonSafe(text) as ApiErrorPayload | null;
  const detail = payload?.error;
  return new ApiError(
    response.status,
    detail?.code ?? `HTTP_${response.status}`,
    detail?.message ?? FALLBACK_MESSAGES[response.status] ?? `Ошибка запроса (HTTP ${response.status})`,
    detail?.details,
  );
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        params.set(key, String(value));
      }
    }
  }
  const suffix = params.toString();
  return `${API_BASE}${path}${suffix ? `?${suffix}` : ''}`;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', query, body, signal, headers: extraHeaders } = options;
  const headers: Record<string, string> = { Accept: 'application/json', ...extraHeaders };
  let payload: BodyInit | undefined;

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers,
      body: payload,
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Не удалось связаться с сервером. Проверьте, что бэкенд запущен.');
  }

  if (!response.ok) throw await toApiError(response);
  if (response.status === 204) return undefined as T;

  const text = await response.text();
  if (!text) return undefined as T;

  if ((response.headers.get('content-type') ?? '').includes('application/json')) {
    return parseJsonSafe(text) as T;
  }
  return text as unknown as T;
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const utf8 = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].trim().replace(/^"|"$/g, ''));
    } catch {
      return utf8[1].trim().replace(/^"|"$/g, '');
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() ?? null;
}

export interface BlobResult {
  blob: Blob;
  filename: string | null;
}

export async function apiBlob(path: string, query?: Record<string, QueryValue>): Promise<BlobResult> {
  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), { headers: { Accept: '*/*' } });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Не удалось связаться с сервером. Проверьте, что бэкенд запущен.');
  }
  if (!response.ok) throw await toApiError(response);
  return {
    blob: await response.blob(),
    filename: filenameFromDisposition(response.headers.get('content-disposition')),
  };
}

export function getErrorMessage(error: unknown): string {
  if (isApiError(error)) return error.message;
  if (error instanceof DOMException && error.name === 'AbortError') return 'Запрос отменён';
  if (error instanceof TypeError) return 'Сеть недоступна. Проверьте, что сервер запущен.';
  if (error instanceof Error && error.message) return error.message;
  return 'Неизвестная ошибка';
}

export function getErrorCode(error: unknown): string | null {
  return isApiError(error) ? error.code : null;
}

export function isNetworkError(error: unknown): boolean {
  return isApiError(error) && error.status === 0;
}
