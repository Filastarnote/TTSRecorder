import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cancelJob, retryJob } from '../api/jobs';
import { getErrorMessage } from '../api/client';
import type { JobOut } from '../types';
import { formatDateTime, formatDuration, formatRtf, progressPercent, shortId } from '../lib/format';
import { isTerminalJobStatus } from '../lib/useJobStream';
import { useToast } from './Toast';
import { ProgressBar } from './ProgressBar';
import { StatusBadge, stageLabel } from './Status';
import { IconFileAudio, IconRefresh, IconX } from './icons';

export function JobRow({
  job,
  fileLabel,
  onChanged,
}: {
  job: JobOut;
  fileLabel?: string;
  onChanged?: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const terminal = isTerminalJobStatus(job.status);
  const active = !terminal;
  const canRetry = ['failed', 'cancelled', 'canceled'].includes(job.status.toLowerCase());
  const percent = progressPercent(job.progress);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    void queryClient.invalidateQueries({ queryKey: ['files'] });
    if (job.transcript_id) {
      void queryClient.invalidateQueries({ queryKey: ['transcript', job.transcript_id] });
    }
    onChanged?.();
  };

  const retry = useMutation({
    mutationFn: () => retryJob(job.id),
    onSuccess: () => {
      toast.success('Задача поставлена в очередь повторно', fileLabel);
      invalidate();
    },
    onError: (error) => toast.error(getErrorMessage(error), 'Не удалось перезапустить задачу'),
  });

  const cancel = useMutation({
    mutationFn: () => cancelJob(job.id),
    onSuccess: () => {
      toast.info('Запрошена отмена задачи', fileLabel);
      invalidate();
    },
    onError: (error) => toast.error(getErrorMessage(error), 'Не удалось отменить задачу'),
  });

  return (
    <div className="job-row">
      <div className="job-row-main">
        <div className="job-row-top">
          <StatusBadge
            status={active && job.cancel_requested ? 'cancel_requested' : job.status}
          />
          <span className="job-id" title={job.id}>
            #{shortId(job.id)}
          </span>
          {job.attempt > 1 ? <span className="job-attempt">попытка {job.attempt}</span> : null}
        </div>
        <div className="job-file">
          <IconFileAudio width={14} height={14} />
          <span className="truncate">{fileLabel ?? `Аудио ${shortId(job.audio_file_id)}`}</span>
        </div>
        <div className="job-meta">
          {active ? (
            <span>{stageLabel(job.stage)}</span>
          ) : (
            <span>{formatDateTime(job.timings?.finished_at)}</span>
          )}
          {job.timings?.audio_duration_sec ? (
            <span>{formatDuration(job.timings.audio_duration_sec)}</span>
          ) : null}
          {job.timings?.processing_sec ? (
            <span>обработка {formatDuration(job.timings.processing_sec)}</span>
          ) : null}
          {job.timings?.rtf ? <span>RTF {formatRtf(job.timings.rtf)}</span> : null}
        </div>
        {job.error ? (
          <div className="job-error" title={job.error.message}>
            <span className="truncate">{job.error.message}</span>
            <span className="code-chip">{job.error.code}</span>
          </div>
        ) : null}
      </div>

      <div className="job-row-progress">
        {active ? (
          <>
            <div className="job-progress-label">
              <span>{stageLabel(job.stage)}</span>
              <span className="mono">{Math.round(percent)}%</span>
            </div>
            <ProgressBar value={percent} label="Прогресс задачи" />
          </>
        ) : (
          <span className="job-done-note">
            {job.transcript_id ? 'Транскрипт готов' : 'Задача завершена'}
          </span>
        )}
      </div>

      <div className="job-row-actions">
        {job.transcript_id ? (
          <Link className="btn btn-sm" to={`/transcript/${job.transcript_id}`} title="Открыть транскрипт">
            Транскрипт
          </Link>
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
            disabled={job.cancel_requested || cancel.isPending}
          >
            <IconX width={14} height={14} />
            {job.cancel_requested ? 'Отмена…' : 'Отменить'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
