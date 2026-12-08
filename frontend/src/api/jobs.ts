import { api } from './client';
import type { JobOptions, JobOut, Page, TranscriptOut } from '../types';

export const ASR_MODEL = 'v3_e2e_rnnt';
export const DEFAULT_LANGUAGE = 'ru';

export interface CreateJobsInput {
  audio_file_ids: string[];
  options: JobOptions;
  model?: string;
}

export function createJobs(input: CreateJobsInput): Promise<JobOut[]> {
  return api<JobOut[]>('/jobs', {
    method: 'POST',
    body: {
      audio_file_ids: input.audio_file_ids,
      options: input.options,
      model: input.model ?? ASR_MODEL,
    },
  });
}

export interface ListJobsParams {
  status?: string;
  limit?: number;
  offset?: number;
}

export function listJobs(params: ListJobsParams = {}): Promise<Page<JobOut>> {
  return api<Page<JobOut>>('/jobs', {
    query: { status: params.status, limit: params.limit, offset: params.offset },
  });
}

export function getJob(id: string): Promise<JobOut> {
  return api<JobOut>(`/jobs/${id}`);
}

export function cancelJob(id: string): Promise<JobOut> {
  return api<JobOut>(`/jobs/${id}/cancel`, { method: 'POST' });
}

export function retryJob(id: string): Promise<JobOut> {
  return api<JobOut>(`/jobs/${id}/retry`, { method: 'POST' });
}

export function jobEventsUrl(id: string): string {
  return `/api/v1/jobs/${id}/events/stream`;
}

export function getJobTranscript(id: string): Promise<TranscriptOut> {
  return api<TranscriptOut>(`/jobs/${id}/transcript`);
}
