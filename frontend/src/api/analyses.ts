import { api } from './client';
import type { AnalysisKind, AnalysisOut } from '../types';

export function listAnalyses(transcriptId: string): Promise<AnalysisOut[]> {
  return api<AnalysisOut[]>(`/transcripts/${transcriptId}/analyses`);
}

export function createAnalyses(transcriptId: string, kinds: AnalysisKind[]): Promise<AnalysisOut[]> {
  return api<AnalysisOut[]>(`/transcripts/${transcriptId}/analyses`, {
    method: 'POST',
    body: { kinds },
  });
}

export function getAnalysis(id: string): Promise<AnalysisOut> {
  return api<AnalysisOut>(`/analyses/${id}`);
}
