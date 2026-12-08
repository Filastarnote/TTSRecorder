import { api, apiBlob } from './client';
import type {
  ExportFormat,
  Page,
  SearchResponse,
  SegmentOut,
  SpeakerOut,
  TranscriptOut,
} from '../types';

export interface ListTranscriptsParams {
  limit?: number;
  offset?: number;
}

export function listTranscripts(params: ListTranscriptsParams = {}): Promise<Page<TranscriptOut>> {
  return api<Page<TranscriptOut>>('/transcripts', {
    query: { limit: params.limit, offset: params.offset },
  });
}

export function getTranscript(id: string): Promise<TranscriptOut> {
  return api<TranscriptOut>(`/transcripts/${id}`);
}

export interface ListSegmentsParams {
  speaker_id?: string;
  from_sec?: number;
  to_sec?: number;
  limit?: number;
  offset?: number;
}

export function listSegments(id: string, params: ListSegmentsParams = {}): Promise<Page<SegmentOut>> {
  return api<Page<SegmentOut>>(`/transcripts/${id}/segments`, {
    query: {
      speaker_id: params.speaker_id,
      from_sec: params.from_sec,
      to_sec: params.to_sec,
      limit: params.limit,
      offset: params.offset,
    },
  });
}

export interface UpdateSegmentInput {
  text?: string;
  speaker_id?: string | null;
}

export function updateSegment(segmentId: string, input: UpdateSegmentInput): Promise<SegmentOut> {
  return api<SegmentOut>(`/segments/${segmentId}`, {
    method: 'PATCH',
    body: input,
  });
}

export function listSpeakers(transcriptId: string): Promise<SpeakerOut[]> {
  return api<SpeakerOut[]>(`/transcripts/${transcriptId}/speakers`);
}

export interface UpdateSpeakerInput {
  display_name?: string | null;
  color?: string | null;
}

export function updateSpeaker(speakerId: string, input: UpdateSpeakerInput): Promise<SpeakerOut> {
  return api<SpeakerOut>(`/speakers/${speakerId}`, {
    method: 'PATCH',
    body: input,
  });
}

export interface MergeSpeakersInput {
  target_speaker_id: string;
  source_speaker_ids: string[];
}

export function mergeSpeakers(transcriptId: string, input: MergeSpeakersInput): Promise<SpeakerOut[]> {
  return api<SpeakerOut[]>(`/transcripts/${transcriptId}/speakers/merge`, {
    method: 'POST',
    body: input,
  });
}

export function searchTranscript(
  transcriptId: string,
  q: string,
  limit = 50,
): Promise<SearchResponse> {
  return api<SearchResponse>(`/transcripts/${transcriptId}/search`, {
    query: { q, limit },
  });
}

export async function downloadTranscriptExport(
  transcriptId: string,
  format: ExportFormat,
  includeSpeakers = true,
): Promise<{ blob: Blob; filename: string | null }> {
  return apiBlob(`/transcripts/${transcriptId}/export`, {
    format,
    include_speakers: includeSpeakers,
  });
}
