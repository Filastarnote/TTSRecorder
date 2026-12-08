import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  appendAnalysisToTranscript,
  createAnalyses,
  listAnalyses,
} from '../api/analyses';
import { getErrorMessage } from '../api/client';
import { ANALYSIS_KINDS } from '../types';
import type { AnalysisKind, AnalysisOut } from '../types';
import { useToast } from './Toast';
import { AnalysisResultView } from './AnalysisResult';
import { StatusBadge } from './Status';
import { InlineError } from './ErrorNotice';
import { IconSparkles } from './icons';

const LABELS: Record<AnalysisKind, string> = {
  short_summary: 'Короткое резюме',
  detailed_summary: 'Подробный пересказ',
  topics: 'Темы',
  key_points: 'Ключевые тезисы',
  decisions: 'Решения',
  action_items: 'Задачи',
  questions: 'Открытые вопросы',
  meeting_review: 'Оценка встречи',
  structure: 'Структура',
};

export function InlineAnalysis({ transcriptId }: { transcriptId: string }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const analysesQuery = useQuery({
    queryKey: ['analyses', transcriptId],
    queryFn: () => listAnalyses(transcriptId),
    refetchInterval: (query) => {
      const items = query.state.data ?? [];
      return items.some((item) => item.status === 'queued' || item.status === 'running')
        ? 2000
        : false;
    },
  });

  const runMutation = useMutation({
    mutationFn: (kinds: AnalysisKind[]) => createAnalyses(transcriptId, kinds),
    onSuccess: () => {
      toast.success('AI-анализ запущен');
      void queryClient.invalidateQueries({ queryKey: ['analyses', transcriptId] });
    },
    onError: (error) => {
      toast.error(getErrorMessage(error), 'Не удалось запустить AI-анализ');
    },
  });

  const appendMutation = useMutation({
    mutationFn: (analysisId: string) => appendAnalysisToTranscript(analysisId),
    onSuccess: () => {
      toast.success('Результат добавлен в итоговый текст');
      void queryClient.invalidateQueries({ queryKey: ['transcript', transcriptId] });
      void queryClient.invalidateQueries({ queryKey: ['segments', transcriptId] });
    },
    onError: (error) => {
      toast.error(getErrorMessage(error), 'Не удалось добавить результат в текст');
    },
  });

  const analyses = analysesQuery.data ?? [];
  const byKind = new Map<AnalysisKind, AnalysisOut>();
  for (const analysis of analyses) {
    if (!byKind.has(analysis.kind)) byKind.set(analysis.kind, analysis);
  }
  const done = ANALYSIS_KINDS.map((kind) => byKind.get(kind)).filter(
    (analysis): analysis is AnalysisOut =>
      Boolean(analysis && analysis.status === 'done'),
  );
  const missing = ANALYSIS_KINDS.filter((kind) => {
    const analysis = byKind.get(kind);
    return !analysis || analysis.status === 'failed';
  });

  return (
    <section className="panel inline-analysis" aria-label="AI-анализ транскрипта">
      <div className="panel-head inline-analysis-head">
        <h2 className="panel-title">
          <IconSparkles width={16} height={16} />
          AI-анализ
        </h2>
        <span className="muted text-sm">Отчёты по этому транскрипту</span>
        <div className="inline-analysis-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => runMutation.mutate(missing.length ? missing : [...ANALYSIS_KINDS])}
            disabled={runMutation.isPending}
            title={missing.length ? 'Запустить отсутствующие отчёты' : 'Обновить все отчёты'}
          >
            {runMutation.isPending
              ? 'Запускаем…'
              : missing.length
                ? `Запустить (${missing.length})`
                : 'Обновить все'}
          </button>
          <Link className="btn btn-sm btn-ghost" to={`/analysis/${transcriptId}`}>
            Подробнее
          </Link>
        </div>
      </div>

      {analysesQuery.isError ? (
        <div className="panel-pad">
          <InlineError error={analysesQuery.error} />
        </div>
      ) : null}

      <div className="inline-analysis-kinds">
        {ANALYSIS_KINDS.map((kind) => {
          const analysis = byKind.get(kind);
          const running = analysis?.status === 'queued' || analysis?.status === 'running';
          return (
            <div className="inline-analysis-kind" key={kind}>
              <span className="inline-analysis-name">{LABELS[kind]}</span>
              {analysis ? <StatusBadge status={analysis.status} /> : <span className="muted text-sm">нет</span>}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => runMutation.mutate([kind])}
                disabled={running || runMutation.isPending}
                title={analysis ? 'Запустить заново' : 'Запустить анализ'}
              >
                {running ? '…' : analysis ? 'Обновить' : 'Запустить'}
              </button>
            </div>
          );
        })}
      </div>

      {done.length > 0 ? (
        <div className="inline-analysis-results">
          {done.map((analysis, index) => (
            <details
              className="inline-analysis-result"
              key={analysis.id}
              open={index === 0}
            >
              <summary>
                <span>{LABELS[analysis.kind]}</span>
                <span className="muted text-sm">
                  {analysis.model || analysis.provider || ''}
                </span>
              </summary>
              <div className="inline-analysis-result-body">
                <AnalysisResultView
                  kind={analysis.kind}
                  result={analysis.result}
                  transcriptId={transcriptId}
                />
                <div className="inline-analysis-result-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => appendMutation.mutate(analysis.id)}
                    disabled={appendMutation.isPending}
                  >
                    {appendMutation.isPending &&
                    appendMutation.variables === analysis.id
                      ? 'Добавляем…'
                      : 'Добавить в текст'}
                  </button>
                </div>
              </div>
            </details>
          ))}
        </div>
      ) : (
        <p className="panel-pad muted text-sm">
          Отчётов пока нет. Запустите нужные виды анализа — результаты появятся здесь.
        </p>
      )}
    </section>
  );
}
