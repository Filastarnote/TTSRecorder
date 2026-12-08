import { useState } from 'react';
import type { ComponentType } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { appendAnalysisToTranscript, createAnalyses, listAnalyses } from '../api/analyses';
import { getHealthDeps } from '../api/health';
import { getTranscript } from '../api/transcripts';
import { getErrorMessage } from '../api/client';
import { ANALYSIS_KINDS } from '../types';
import type { AnalysisKind, AnalysisOut } from '../types';
import { formatDateTime, formatNumber, plural } from '../lib/format';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { useToast } from '../components/Toast';
import { AnalysisResultView } from '../components/AnalysisResult';
import { ErrorNotice } from '../components/ErrorNotice';
import { Skeleton } from '../components/Skeleton';
import { StatusBadge } from '../components/Status';
import {
  IconActivity,
  IconAlert,
  IconArrowLeft,
  IconCheck,
  IconClipboard,
  IconHelp,
  IconLayers,
  IconList,
  IconMessage,
  IconRefresh,
  IconSparkles,
  IconStar,
} from '../components/icons';
import type { IconProps } from '../components/icons';

interface KindMeta {
  label: string;
  hint: string;
  icon: ComponentType<IconProps>;
}

const KIND_META: Record<AnalysisKind, KindMeta> = {
  short_summary: {
    label: 'Короткое резюме',
    hint: 'Главный смысл в двух-трёх предложениях.',
    icon: IconSparkles,
  },
  detailed_summary: {
    label: 'Подробный пересказ',
    hint: 'Связное изложение содержания по частям.',
    icon: IconMessage,
  },
  topics: {
    label: 'Темы',
    hint: 'О чём говорили: темы и подтемы.',
    icon: IconList,
  },
  key_points: {
    label: 'Ключевые тезисы',
    hint: 'Основные факты, аргументы и выводы.',
    icon: IconStar,
  },
  decisions: {
    label: 'Решения',
    hint: 'Что было решено по ходу разговора.',
    icon: IconCheck,
  },
  action_items: {
    label: 'Задачи',
    hint: 'Поручения, ответственные и сроки.',
    icon: IconClipboard,
  },
  questions: {
    label: 'Открытые вопросы',
    hint: 'Вопросы, которые остались без ответа.',
    icon: IconHelp,
  },
  meeting_review: {
    label: 'Оценка встречи',
    hint: 'Сильные стороны, риски и рекомендации.',
    icon: IconActivity,
  },
  structure: {
    label: 'Структура',
    hint: 'Логические части разговора с таймкодами.',
    icon: IconLayers,
  },
};

function analysisErrorInfo(error: AnalysisOut['error']): { message: string; code: string | null } {
  if (!error) return { message: 'Анализ завершился с ошибкой без описания.', code: null };
  if (typeof error === 'string') return { message: error, code: null };
  return { message: error.message, code: error.code ?? null };
}

function AnalysisCard({
  kind,
  analysis,
  selected,
  busy,
  llmDown,
  transcriptId,
  onToggle,
  onRun,
  onAppend,
  appending,
}: {
  kind: AnalysisKind;
  analysis: AnalysisOut | undefined;
  selected: boolean;
  busy: boolean;
  llmDown: boolean;
  transcriptId: string;
  onToggle: () => void;
  onRun: () => void;
  onAppend: () => void;
  appending: boolean;
}) {
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  const running = analysis?.status === 'running' || analysis?.status === 'queued';
  const errorInfo = analysis?.status === 'failed' ? analysisErrorInfo(analysis.error) : null;

  return (
    <article
      className={`analysis-card${selected ? ' is-selected' : ''}${analysis?.status === 'running' ? ' is-running' : ''}`}
    >
      <div className="analysis-card-top">
        <span className="analysis-icon">
          <Icon width={17} height={17} />
        </span>
        <div className="analysis-title-wrap">
          <h2 className="analysis-title">{meta.label}</h2>
          <p className="analysis-hint">{meta.hint}</p>
        </div>
        <input
          type="checkbox"
          className="checkbox"
          checked={selected}
          onChange={onToggle}
          disabled={running || busy}
          aria-label={`Выбрать отчёт: ${meta.label}`}
          title={`Выбрать: ${meta.label}`}
        />
      </div>

      <div className="analysis-status">
        {analysis ? (
          <>
            <StatusBadge status={analysis.status} />
            {analysis.provider || analysis.model ? (
              <span className="analysis-model">
                {[analysis.provider, analysis.model].filter(Boolean).join(' · ')}
              </span>
            ) : null}
            {analysis.status === 'done' ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost analysis-rerun"
                onClick={onRun}
                disabled={busy || llmDown}
                title="Запустить анализ заново"
              >
                <IconRefresh width={13} height={13} />
                Обновить
              </button>
            ) : null}
            {analysis.status === 'failed' ? (
              <button
                type="button"
                className="btn btn-sm analysis-rerun"
                onClick={onRun}
                disabled={busy || llmDown}
              >
                <IconRefresh width={13} height={13} />
                Повторить
              </button>
            ) : null}
          </>
        ) : (
          <span className="muted text-sm">Ещё не запускался</span>
        )}
      </div>

      {analysis?.status === 'queued' ? (
        <p className="analysis-wait">Отчёт в очереди на обработку…</p>
      ) : null}

      {analysis?.status === 'running' ? (
        <div className="analysis-loading" aria-busy="true">
          <Skeleton width="94%" height={11} />
          <Skeleton width="82%" height={11} />
          <Skeleton width="64%" height={11} />
        </div>
      ) : null}

      {errorInfo ? (
        <div className="analysis-error">
          <div className="analysis-error-message">
            <IconAlert width={14} height={14} />
            <span>{errorInfo.message}</span>
            {errorInfo.code ? <span className="code-chip">{errorInfo.code}</span> : null}
          </div>
          <p className="analysis-error-hint">
            Повторите запуск позже. Если ошибка повторяется, проверьте провайдера и ключ LLM в
            настройках бэкенда.
          </p>
        </div>
      ) : null}

      {analysis?.status === 'done' ? (
        <div className="analysis-result">
          <AnalysisResultView kind={kind} result={analysis.result} transcriptId={transcriptId} />
          {analysis.input_tokens !== null || analysis.output_tokens !== null ? (
            <div className="analysis-tokens">
              Токены: вход {formatNumber(analysis.input_tokens)} · выход{' '}
              {formatNumber(analysis.output_tokens)}
            </div>
          ) : null}
          <div className="analysis-result-actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={onAppend}
              disabled={appending}
              title="Добавить результат в конец итогового текста транскрипта"
            >
              {appending ? 'Добавляем…' : 'Добавить в текст'}
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

export function AnalysisPage() {
  useDocumentTitle('AI-анализ');

  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<AnalysisKind>>(new Set());

  const transcriptQuery = useQuery({
    queryKey: ['transcript', id],
    queryFn: () => getTranscript(id as string),
    enabled: Boolean(id),
  });
  const transcript = transcriptQuery.data;

  const analysesQuery = useQuery({
    queryKey: ['analyses', id],
    queryFn: () => listAnalyses(id as string),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const items = query.state.data ?? [];
      return items.some((analysis) => analysis.status === 'queued' || analysis.status === 'running')
        ? 2000
        : false;
    },
  });

  const depsQuery = useQuery({
    queryKey: ['health', 'deps'],
    queryFn: getHealthDeps,
    staleTime: 15000,
    refetchInterval: 30000,
    retry: 1,
  });

  const runMutation = useMutation({
    mutationFn: (kinds: AnalysisKind[]) => {
      if (!id) throw new Error('Транскрипт не найден');
      return createAnalyses(id, kinds);
    },
    onSuccess: (items) => {
      toast.success(
        `Запущено ${items.length} ${plural(items.length, 'отчёт', 'отчёта', 'отчётов')}`,
      );
      setSelected(new Set());
      void queryClient.invalidateQueries({ queryKey: ['analyses', id] });
    },
    onError: (error) => {
      toast.error(
        getErrorMessage(error),
        'Не удалось запустить AI-анализ. Проверьте настройки LLM на сервере.',
      );
    },
  });

  const appendMutation = useMutation({
    mutationFn: (analysisId: string) => appendAnalysisToTranscript(analysisId),
    onSuccess: () => {
      toast.success('Результат добавлен в итоговый текст');
      void queryClient.invalidateQueries({ queryKey: ['transcript', id] });
      void queryClient.invalidateQueries({ queryKey: ['segments', id] });
    },
    onError: (error) => {
      toast.error(getErrorMessage(error), 'Не удалось добавить результат в текст');
    },
  });

  const analyses = analysesQuery.data ?? [];
  const analysesByKind = new Map<AnalysisKind, AnalysisOut>();
  for (const analysis of analyses) {
    if (!analysesByKind.has(analysis.kind)) analysesByKind.set(analysis.kind, analysis);
  }

  const llm = depsQuery.data?.llm;
  const llmDown = llm?.reachable === false;
  const llmTone =
    llm?.reachable === true ? 'success' : llm?.reachable === false ? 'danger' : 'neutral';
  const llmLabel =
    llm?.reachable === true
      ? 'LLM доступна'
      : llm?.reachable === false
        ? 'LLM недоступна'
        : 'LLM: нет данных';

  const toggleKind = (kind: AnalysisKind) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const runSelected = () => {
    if (selected.size === 0) return;
    runMutation.mutate(Array.from(selected));
  };

  if (!id) {
    return (
      <div className="stack">
        <ErrorNotice error={new Error('Не указан идентификатор транскрипта')} title="Транскрипт не найден" />
        <div>
          <Link className="btn" to="/">
            <IconArrowLeft width={15} height={15} />В библиотеку
          </Link>
        </div>
      </div>
    );
  }

  if (transcriptQuery.isLoading) {
    return (
      <div className="stack">
        <Skeleton width={260} height={28} />
        <Skeleton width={420} height={14} />
        <div className="panel panel-pad">
          <Skeleton width="100%" height={48} radius={10} />
        </div>
        <div className="analysis-grid">
          {Array.from({ length: 6 }, (_, index) => (
            <div className="analysis-card" key={index}>
              <Skeleton width="55%" height={16} />
              <Skeleton width="90%" height={11} />
              <Skeleton width="70%" height={11} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (transcriptQuery.isError || !transcript) {
    return (
      <div className="stack">
        <ErrorNotice
          error={transcriptQuery.error ?? new Error('Транскрипт не найден')}
          title="Не удалось открыть транскрипт"
          onRetry={() => void transcriptQuery.refetch()}
        />
        <div>
          <Link className="btn" to="/">
            <IconArrowLeft width={15} height={15} />В библиотеку
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <header className="page-header">
        <div className="header-with-back">
          <Link
            to={`/transcript/${transcript.id}`}
            className="icon-btn btn-ghost back-link"
            aria-label="Вернуться к транскрипту"
          >
            <IconArrowLeft width={17} height={17} />
          </Link>
          <div className="min-width-0">
            <h1 className="page-title">AI-анализ</h1>
            <p className="page-subtitle">
              Транскрипт от {formatDateTime(transcript.created_at)} ·{' '}
              {formatNumber(transcript.word_count)} слов · {formatNumber(transcript.segment_count)}{' '}
              реплик
            </p>
          </div>
        </div>
        <div className="page-actions">
          <span className={`badge badge-${llmTone}`} title={llm?.error ?? undefined}>
            <span className="badge-dot" />
            {llmLabel}
          </span>
          <Link className="btn" to={`/transcript/${transcript.id}`}>
            К транскрипту
          </Link>
        </div>
      </header>

      {llmDown ? (
        <div className="notice notice-warning" role="alert">
          <span className="notice-icon">
            <IconAlert width={17} height={17} />
          </span>
          <div className="notice-body">
            <div className="notice-title">Языковая модель недоступна</div>
            <div className="notice-text">
              {llm?.error
                ? llm.error
                : `Провайдер ${llm?.provider ?? 'не задан'}, модель ${llm?.model ?? 'не задана'} не отвечает.`}
            </div>
            <p className="notice-hint">
              Проверьте настройки LLM в конфигурации бэкенда: провайдера, адрес API и ключ доступа.
              Готовые отчёты остаются доступны, но новые запуски заблокированы.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void depsQuery.refetch()}
            disabled={depsQuery.isFetching}
          >
            <IconRefresh width={14} height={14} />
            {depsQuery.isFetching ? 'Проверяем…' : 'Проверить снова'}
          </button>
        </div>
      ) : depsQuery.isError ? (
        <div className="notice notice-neutral">
          <span className="notice-icon">
            <IconAlert width={17} height={17} />
          </span>
          <div className="notice-body">
            <div className="notice-title">Не удалось проверить доступность LLM</div>
            <div className="notice-text">
              Статус сервиса неизвестен. Запуск анализа попробует обратиться к модели напрямую.
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void depsQuery.refetch()}>
            <IconRefresh width={14} height={14} />
            Проверить
          </button>
        </div>
      ) : null}

      <section className="panel analysis-toolbar" aria-label="Запуск анализов">
        <div>
          <div className="analysis-toolbar-title">
            Выбрано {selected.size} из {ANALYSIS_KINDS.length}
          </div>
          <p className="analysis-toolbar-hint">
            Отметьте нужные отчёты и запустите их одним пакетом. Модель обрабатывает транскрипт
            целиком.
          </p>
        </div>
        <div className="analysis-toolbar-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setSelected(new Set(ANALYSIS_KINDS))}
          >
            Выбрать все
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setSelected(new Set())}
            disabled={selected.size === 0}
          >
            Сбросить
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={runSelected}
            disabled={selected.size === 0 || runMutation.isPending || llmDown}
            title={llmDown ? 'LLM недоступна — проверьте настройки на сервере' : undefined}
          >
            <IconSparkles width={15} height={15} />
            {runMutation.isPending
              ? 'Запускаем…'
              : `Запустить${selected.size > 0 ? ` (${selected.size})` : ''}`}
          </button>
        </div>
      </section>

      {analysesQuery.isError ? (
        <ErrorNotice
          error={analysesQuery.error}
          title="Не удалось загрузить отчёты"
          onRetry={() => void analysesQuery.refetch()}
        />
      ) : null}

      <div className="analysis-grid">
        {ANALYSIS_KINDS.map((kind) => {
          const analysis = analysesByKind.get(kind);
          const running = analysis?.status === 'running' || analysis?.status === 'queued';
          return (
            <AnalysisCard
              key={kind}
              kind={kind}
              analysis={analysis}
              selected={selected.has(kind)}
              busy={runMutation.isPending}
              llmDown={llmDown}
              transcriptId={transcript.id}
              onToggle={() => toggleKind(kind)}
              onRun={() => {
                if (running || runMutation.isPending || llmDown) return;
                runMutation.mutate([kind]);
              }}
              onAppend={() => {
                if (analysis) appendMutation.mutate(analysis.id);
              }}
              appending={Boolean(
                analysis &&
                  appendMutation.isPending &&
                  appendMutation.variables === analysis.id,
              )}
            />
          );
        })}
      </div>

      <p className="footnote">
        Анализ выполняется языковой моделью на вашем сервере. Результаты не являются медицинской,
        юридической или иной профессиональной консультацией — проверяйте важные выводы по
        транскрипту.
      </p>
    </div>
  );
}
