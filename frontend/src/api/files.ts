import { api, ApiError } from './client';
import type { ApiErrorPayload, FileOut, Page, UploadResult } from '../types';

export interface ListFilesParams {
  limit?: number;
  offset?: number;
  q?: string;
}

export function listFiles(params: ListFilesParams = {}): Promise<Page<FileOut>> {
  return api<Page<FileOut>>('/files', {
    query: { limit: params.limit, offset: params.offset, q: params.q },
  });
}

export function getFile(id: string): Promise<FileOut> {
  return api<FileOut>(`/files/${id}`);
}

export function deleteFile(id: string): Promise<{ deleted: number; id: string }> {
  return api<{ deleted: number; id: string }>(`/files/${id}`, {
    method: 'DELETE',
    query: { cascade: true },
  });
}

export function fileContentUrl(id: string): string {
  return `/api/v1/files/${id}/content`;
}

/**
 * Uploads a single file with XMLHttpRequest so upload progress is available.
 * The API accepts up to 20 files per request; uploading one-by-one keeps
 * per-file progress and error handling predictable.
 */
export function uploadFile(file: File, onProgress?: (percent: number) => void): Promise<UploadResult> {
  return new Promise<UploadResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/v1/files');
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.responseType = 'text';
    xhr.timeout = 0;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress?.(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.upload.onload = () => onProgress?.(100);

    xhr.onload = () => {
      let parsed: unknown = null;
      try {
        parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as unknown) : null;
      } catch {
        parsed = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parsed as UploadResult);
        return;
      }
      const payload = parsed as ApiErrorPayload | null;
      const detail = payload?.error;
      reject(
        new ApiError(
          xhr.status,
          detail?.code ?? `HTTP_${xhr.status}`,
          detail?.message ?? `Не удалось загрузить файл (HTTP ${xhr.status})`,
          detail?.details,
        ),
      );
    };

    xhr.onerror = () => reject(new ApiError(0, 'NETWORK_ERROR', 'Сетевая ошибка при загрузке файла'));
    xhr.ontimeout = () => reject(new ApiError(0, 'TIMEOUT', 'Превышено время загрузки файла'));
    xhr.onabort = () => reject(new ApiError(0, 'ABORTED', 'Загрузка отменена'));

    const form = new FormData();
    form.append('files', file, file.name);
    xhr.send(form);
  });
}
