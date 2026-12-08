import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cancelJob, retryJob } from '../api/jobs';
import { getErrorMessage } from '../api/client';
import type { JobOut } from '../types';
import { formatDuration, formatRtf, progressPercent, shortId } from '../lib/format';
import { isTerminalJobStatus, useJobStream } from '../lib/useJobStream';
import { useToast } from './Toast';
import { ProgressBar } from './ProgressBar';
import { StatusBadge, stageLabel } from './Status';
import { IconRefresh, IconSparkles, IconX } from './icons';

interface JobLiveCardProps {
  jobId: string;
  fileName?: string;
  initial?: JobOut;
  onRetried?: (job: JobOut) => void;
  onFinished?: (job: JobOut) => void;
}

export function JobLiveCard({ jobId, fileName, initial, onRetried, onFinished }: JobLiveCardProps) {
  const [streamVersion, setStreamVersion] = useState(0);
  const { job, message, live, polling } = useJobStream(jobId, initial, streamVersion);
  const queryClient = useQueryClient();
  const toast = useToast();
  const notified = useRef<string | null>(null);

  const terminal = isTerminalJobStatus(job?.status);
  const active = Boolean(job) && !terminal;
  const percent = progressPercent(job?.progress);
  const canRetry = Boolean(job && ['failed', 'cancelled', 'canceled'].includes(job.status.toLowerCase()));

  useEffect(() => {
    if (!job || !isTerminalJobStatus(job.status)) return;
    const key = `${job.id}:${job.status}:${job.attempt}:${job.transcript_id ?? ''}`;
    if (notified.current === key) return;
    notified.current = key;
    onFinished?.(job);
  }, [job, onFinished]);

  const retry = useMutation({
    mutationFn: () => retryJob(jobId),
    onSuccess: (nextJob) => {
      toast.success('Задача перезапущена', fileName);
      setStreamVersion((value) => value + 1);
      onRetried?.(nextJob);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
    onError: (error) => toast.error(getErrorMessage(error), 'Не удалось перезапустить задачу'),
  });

  const cancel = useMutation({
    mutationFn: () => cancelJob(jobId),
    onSuccess: () => {
      toast.info('Запрошена отмена задачи', fileName);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
    onError: (error) => toast.error(getErrorMessage(error), 'Не удалось отменить задачу'),
  });

  return (
    <div className="live-job">
      <div className="live-job-head">
        <StatusBadge
          status={active && job?.cancel_requested ? 'cancel_requested' : job?.status ?? 'queued'}
        />
        <span className="live-job-file truncate" title={fileName}>
          {fileName ?? `Задача #${shortId(jobId)}`}
        </span>
        {live ? (
          <span className="live-indicator" title="Обновления приходят через SSE">
            SSE
          </span>
        ) : polling ? (
          <span className="live-indicator is-polling" title="SSE недоступен — резервный опрос каждые 1,5 с">
            опрос
          </span>
        ) : null}
      </div>

      {job && active ? (
        <>
          <div className="live-job-meta">
            <span>{stageLabel(job.stage)}</span>
            <span className="mono">{Math.round(percent)}%</span>
          </div>
          <ProgressBar value={percent} label="Прогресс обработки" />
          {message ? <div className="live-job-message">{message}</div> : null}
        </>
      ) : null}

      {job && terminal ? (
        <div className="live-job-meta">
          <span>{stageLabel(job.stage ?? job.status)}</span>
          {job.timings?.processing_sec ? (
            <span>обработка {formatDuration(job.timings.processing_sec)}</span>
          ) : null}
          {job.timings?.rtf ? <span>RTF {formatRtf(job.timings.rtf)}</span> : null}
        </div>
      ) : null}

      {job?.error ? (
        <div className="job-error">
          <span>{job.error.message}</span>
          <span className="code-chip">{job.error.code}</span>
        </div>
      ) : null}

      <div className="live-job-actions">
        {job?.transcript_id ? (
          <>
            <Link className="btn btn-sm btn-primary" to={`/transcript/${job.transcript_id}`}>
              Открыть транскрипт
            </Link>
            <Link className="btn btn-sm" to={`/analysis/${job.transcript_id}`}>
              <IconSparkles width={14} height={14} />
              AI-анализ
            </Link>
          </>
        ) : null}
        {canRetry ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => retry.mutate()}
            disabled={retry.isPending}
          >
            <IconRefresh width={14} height={14} />
            {retry.isPending ? 'Запуск…' : 'Повторить'}
          </button>
        ) : null}
        {active ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => cancel.mutate()}
            disabled={job?.cancel_requested || cancel.isPending}
          >
            <IconX width={14} height={14} />
            {job?.cancel_requested ? 'Отмена…' : 'Отменить'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
