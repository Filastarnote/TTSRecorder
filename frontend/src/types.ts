/** Shared API types for the GigaAM-v3 backend (REST /api/v1). */

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface FileOut {
  id: string;
  original_name: string;
  mime_type: string;
  extension: string;
  codec: string | null;
  size_bytes: number;
  sha256: string;
  duration_sec: number | null;
  sample_rate: number | null;
  channels: number | null;
  status: string;
  created_at: string;
}

export interface DuplicateFile {
  original_name: string;
  existing_id: string;
}

export interface UploadResult {
  items: FileOut[];
  duplicates: DuplicateFile[];
}

export interface JobOptions {
  diarization: boolean;
  language: string;
  num_speakers: number | null;
}

export interface JobTimings {
  queued_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  audio_duration_sec: number | null;
  processing_sec: number | null;
  rtf: number | null;
}

export interface JobError {
  code: string;
  message: string;
}

export interface JobOut {
  id: string;
  audio_file_id: string;
  status: string;
  stage: string | null;
  progress: number;
  cancel_requested: boolean;
  attempt: number;
  options: JobOptions | null;
  asr_model: string;
  asr_device: string | null;
  transcript_id: string | null;
  error: JobError | null;
  timings: JobTimings | null;
}

export interface JobEvent {
  status?: string;
  stage?: string;
  progress?: number;
  message?: string;
}

export interface SpeakerOut {
  id: string;
  label: string;
  display_name: string | null;
  color: string | null;
  is_unknown: boolean;
}

export interface SegmentWord {
  text: string;
  start: number;
  end: number;
}

export interface SegmentOut {
  id: string;
  idx: number;
  start_sec: number;
  end_sec: number;
  text: string;
  is_edited: boolean;
  speaker: SpeakerOut | null;
  words: SegmentWord[] | null;
}

export interface TranscriptOut {
  id: string;
  job_id: string;
  audio_file_id: string;
  language: string;
  model_name: string;
  device: string;
  full_text: string;
  word_count: number;
  char_count: number;
  segment_count: number;
  revision: number;
  diarization_meta: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export const ANALYSIS_KINDS = [
  'short_summary',
  'detailed_summary',
  'topics',
  'key_points',
  'decisions',
  'action_items',
  'questions',
  'meeting_review',
  'structure',
] as const;

export type AnalysisKind = (typeof ANALYSIS_KINDS)[number];

export type AnalysisStatus = 'queued' | 'running' | 'done' | 'failed';

export interface AnalysisOut {
  id: string;
  transcript_id: string;
  kind: AnalysisKind;
  status: AnalysisStatus;
  provider: string | null;
  model: string | null;
  result: unknown;
  error: string | JobError | null;
  input_tokens: number | null;
  output_tokens: number | null;
}

export interface SearchMatch {
  segment_id: string;
  start_sec: number;
  end_sec: number;
  text: string;
  snippet: string;
  speaker_label: string | null;
}

export interface SearchResponse {
  query: string;
  matches: SearchMatch[];
  total: number;
}

export type ExportFormat = 'txt' | 'srt' | 'vtt' | 'md' | 'json';

export interface HealthOut {
  status: string;
  version: string;
  uptime_sec: number;
  db: string;
}

export interface AsrDeps {
  reachable?: boolean;
  device?: string | null;
  model_name?: string | null;
  [key: string]: unknown;
}

export interface LlmDeps {
  provider?: string | null;
  model?: string | null;
  reachable?: boolean;
  error?: string | null;
  [key: string]: unknown;
}

export interface DiarizerDeps {
  models_present?: boolean;
  [key: string]: unknown;
}

export interface HealthDepsOut {
  asr: AsrDeps;
  llm: LlmDeps;
  diarizer: DiarizerDeps;
}

export interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}

// --- Live-протокол ---

export type LiveSessionStatus = 'recording' | 'finalizing' | 'finalized' | 'failed';

export interface LiveSessionOut {
  id: string;
  title: string;
  status: LiveSessionStatus;
  duration_sec: number;
  num_speakers: number | null;
  diarization_enabled: boolean;
  job_id: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface LiveSegmentOut {
  idx: number;
  start_sec: number;
  end_sec: number;
  text: string;
  is_draft: boolean;
}

export interface LiveSessionDetail {
  session: LiveSessionOut;
  segments: LiveSegmentOut[];
}

export interface FinalizeResult {
  session_id: string;
  status: LiveSessionStatus;
  job_id: string | null;
  duration_sec: number;
}

/** События WebSocket live-стрима (сервер → клиент). */
export type LiveStreamEvent =
  | { type: 'ready'; session_id: string }
  | {
      type: 'segment';
      idx: number;
      start_sec: number;
      end_sec: number;
      text: string;
    }
  | { type: 'degraded'; message?: string }
  | { type: 'recovered' }
  | { type: 'pong' }
  | { type: 'limit_reached' };
