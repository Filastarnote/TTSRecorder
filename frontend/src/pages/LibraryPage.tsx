import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deleteFile, listFiles } from '../api/files';
import { listJobs, retryJob } from '../api/jobs';
import { getErrorMessage } from '../api/client';
import type { FileOut, JobOut } from '../types';
import { formatBytes, formatDateTime, formatDuration, progressPercent } from '../lib/format';
import { isTerminalJobStatus } from '../lib/useJobStream';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { useToast } from '../components/Toast';
import { Pager } from '../components/Pager';
import { StatusBadge, stageLabel } from '../components/Status';
import { ProgressBar } from '../components/ProgressBar';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorNotice } from '../components/ErrorNotice';
import { JobRow } from '../components/JobRow';
import { TranscribeModal } from '../components/TranscribeModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  IconFileAudio,
  IconMic,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconUpload,
  IconX,
} from '../components/icons';

const PAGE_SIZE = 20;

const JOB_FILTERS = [
  { value: '', label: 'Все статусы' },
  { value: 'queued', label: 'В очереди' },
  { value: 'running', label: 'В обработке' },
  { value: 'done', label: 'Готовые' },
  { value: 'failed', label: 'С ошибкой' },
  { value: 'cancelled', label: 'Отменённые' },
];

type Tab = 'files' | 'jobs';

function FileRow({
  file,
  job,
  onTranscribe,
  onDelete,
  onRetry,
  retrying,
}: {
  file: FileOut;
  job: JobOut | undefined;
  onTranscribe: (file: FileOut) => void;
  onDelete: (file: FileOut) => void;
  onRetry: (job: JobOut) => void;
  retrying: boolean;
}) {
  const active = Boolean(job && !isTerminalJobStatus(job.status));
  const canRetry = Boolean(job && ['failed', 'cancelled', 'canceled'].includes(job.status.toLowerCase()));
  const percent = progressPercent(job?.progress);

  return (
    <div className="data-row">
      <div className="data-main">
        <div className="data-title">
          <span className="row-icon">
            <IconFileAudio width={16} height={16} />
          </span>
          <span className="truncate" title={file.original_name}>
            {file.original_name}
          </span>
        </div>
        <div className="data-meta">
          <span>{file.extension?.toUpperCase() || file.mime_type}</span>
          {file.codec ? <span>{file.codec}</span> : null}
          <span>{formatDuration(file.duration_sec)}</span>
          <span>{formatBytes(file.size_bytes)}</span>
          {file.sample_rate ? <span>{Math.round(file.sample_rate / 1000)} кГц</span> : null}
          <span title={formatDateTime(file.created_at)}>{formatDateTime(file.created_at)}</span>
        </div>
      </div>

      <div className="data-status">
        {job ? (
          <div className="job-cell">
            <StatusBadge
              status={active && job.cancel_requested ? 'cancel_requested' : job.status}
            />
            {active ? (
              <div className="job-cell-progress">
                <ProgressBar value={percent} label="Прогресс задачи" />
              </div>
            ) : null}
            <span
              className="job-cell-sub truncate"
              title={job.error?.message ?? (active ? stageLabel(job.stage) : undefined)}
            >
              {job.error
                ? job.error.message
                : active
                  ? `${stageLabel(job.stage)} · ${Math.round(percent)}%`
                  : formatDateTime(job.timings?.finished_at)}
            </span>
          </div>
        ) : (
          <span className="job-cell-empty">Нет задачи</span>
        )}
      </div>

      <div className="data-actions">
        {job?.transcript_id ? (
          <Link
            className="btn btn-sm"
            to={`/transcript/${job.transcript_id}`}
            title="Открыть транскрипт"
          >
            Транскрипт
          </Link>
        ) : null}
        {canRetry ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => job && onRetry(job)}
            disabled={retrying}
          >
            <IconRefresh width={14} height={14} />
            Повторить
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => onTranscribe(file)}
          disabled={active}
        >
          {active ? 'Обрабатывается' : 'Транскрибировать'}
        </button>
        <button
          type="button"
          className="icon-btn btn-ghost"
          onClick={() => onDelete(file)}
          aria-label={`Удалить файл ${file.original_name}`}
          title="Удалить файл и связанные данные"
        >
          <IconTrash width={16} height={16} />
        </button>
      </div>
    </div>
  );
}

export function LibraryPage() {
  useDocumentTitle('Библиотека');

  const [tab, setTab] = useState<Tab>('files');
  const [filePage, setFilePage] = useState(0);
  const [jobPage, setJobPage] = useState(0);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [transcribeFile, setTranscribeFile] = useState<FileOut | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FileOut | null>(null);

  const debouncedSearch = useDebouncedValue(search.trim(), 350);
  const queryClient = useQueryClient();
  const toast = useToast();

  const filesQuery = useQuery({
    queryKey: ['files', 'list', debouncedSearch, filePage],
    queryFn: () =>
      listFiles({
        limit: PAGE_SIZE,
        offset: filePage * PAGE_SIZE,
        q: debouncedSearch || undefined,
      }),
    placeholderData: (previous) => previous,
  });

  const filesOverviewQuery = useQuery({
    queryKey: ['files', 'overview'],
    queryFn: () => listFiles({ limit: 100 }),
    staleTime: 30000,
  });

  const jobsOverviewQuery = useQuery({
    queryKey: ['jobs', 'overview'],
    queryFn: () => listJobs({ limit: 100 }),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((job) => !isTerminalJobStatus(job.status)) ? 2500 : false;
    },
  });

  const jobsQuery = useQuery({
    queryKey: ['jobs', 'list', statusFilter, jobPage],
    queryFn: () =>
      listJobs({
        status: statusFilter || undefined,
        limit: PAGE_SIZE,
        offset: jobPage * PAGE_SIZE,
      }),
    placeholderData: (previous) => previous,
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((job) => !isTerminalJobStatus(job.status)) ? 2500 : false;
    },
  });

  const latestJobByFile = useMemo(() => {
    const map = new Map<string, JobOut>();
    for (const job of jobsOverviewQuery.data?.items ?? []) {
      const existing = map.get(job.audio_file_id);
      const queuedAt = job.timings?.queued_at ?? '';
      const existingAt = existing?.timings?.queued_at ?? '';
      if (!existing || queuedAt >= existingAt) map.set(job.audio_file_id, job);
    }
    return map;
  }, [jobsOverviewQuery.data]);

  const fileLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const file of filesOverviewQuery.data?.items ?? []) {
      map.set(file.id, file.original_name);
    }
    for (const file of filesQuery.data?.items ?? []) {
      map.set(file.id, file.original_name);
    }
    return map;
  }, [filesOverviewQuery.data, filesQuery.data]);

  const retryMutation = useMutation({
    mutationFn: (jobId: string) => retryJob(jobId),
    onSuccess: () => {
      toast.success('Задача перезапущена');
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['files'] });
    },
    onError: (error) => toast.error(getErrorMessage(error), 'Не удалось перезапустить задачу'),
  });

  const deleteMutation = useMutation({
    mutationFn: (fileId: string) => deleteFile(fileId),
    onSuccess: () => {
      toast.success('Файл и связанные данные удалены', deleteTarget?.original_name);
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['files'] });
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['transcripts'] });
    },
    onError: (error) => toast.error(getErrorMessage(error), 'Не удалось удалить файл'),
  });

  const files = filesQuery.data?.items ?? [];
  const jobs = jobsQuery.data?.items ?? [];
  const filesTotal = filesQuery.data?.total ?? 0;
  const jobsTotal = jobsOverviewQuery.data?.total ?? 0;

  const clearSearch = () => {
    setSearch('');
    setFilePage(0);
  };

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <h1 className="page-title">Библиотека</h1>
          <p className="page-subtitle">
            Аудиофайлы, очередь распознавания и готовые транскрипты в одном месте.
          </p>
        </div>
        <div className="page-actions">
          <Link className="btn" to="/dictation">
            <IconMic width={16} height={16} />
            Диктовка
          </Link>
          <Link className="btn btn-primary" to="/upload">
            <IconUpload width={16} height={16} />
            Загрузить аудио
          </Link>
        </div>
      </header>

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="Содержимое библиотеки">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'files'}
            className={`tab${tab === 'files' ? ' is-active' : ''}`}
            onClick={() => setTab('files')}
          >
            Файлы
            <span className="tab-count">{filesTotal}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'jobs'}
            className={`tab${tab === 'jobs' ? ' is-active' : ''}`}
            onClick={() => setTab('jobs')}
          >
            Задачи
            <span className="tab-count">{jobsTotal}</span>
          </button>
        </div>

        {tab === 'files' ? (
          <div className="search">
            <IconSearch width={15} height={15} className="search-icon" />
            <input
              type="search"
              className="input search-input"
              placeholder="Поиск по названию файла"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setFilePage(0);
              }}
              aria-label="Поиск файлов"
            />
            {search ? (
              <button
                type="button"
                className="search-clear"
                onClick={clearSearch}
                aria-label="Очистить поиск"
              >
                <IconX width={13} height={13} />
              </button>
            ) : null}
          </div>
        ) : (
          <select
            className="select select-compact status-filter"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setJobPage(0);
            }}
            aria-label="Фильтр задач по статусу"
          >
            {JOB_FILTERS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {tab === 'files' ? (
        <section className="panel" aria-label="Список аудиофайлов">
          {filesQuery.isLoading ? (
            <SkeletonRows rows={5} />
          ) : filesQuery.isError ? (
            <div className="panel-pad">
              <ErrorNotice error={filesQuery.error} onRetry={() => void filesQuery.refetch()} />
            </div>
          ) : files.length === 0 ? (
            debouncedSearch ? (
              <EmptyState
                icon={<IconSearch width={22} height={22} />}
                title="Ничего не найдено"
                description={`По запросу «${debouncedSearch}» нет файлов. Попробуйте изменить запрос.`}
                actions={
                  <button type="button" className="btn" onClick={clearSearch}>
                    Сбросить поиск
                  </button>
                }
              />
            ) : (
              <EmptyState
                icon={<IconFileAudio width={24} height={24} />}
                title="В библиотеке пока нет файлов"
                description="Загрузите аудио или запишите диктовку — файл появится здесь, и его можно будет транскрибировать."
                actions={
                  <>
                    <Link className="btn btn-primary" to="/upload">
                      <IconUpload width={15} height={15} />
                      Загрузить аудио
                    </Link>
                    <Link className="btn" to="/dictation">
                      <IconMic width={15} height={15} />
                      Записать диктовку
                    </Link>
                  </>
                }
              />
            )
          ) : (
            <>
              <div className="data-list">
                {files.map((file) => (
                  <FileRow
                    key={file.id}
                    file={file}
                    job={latestJobByFile.get(file.id)}
                    onTranscribe={setTranscribeFile}
                    onDelete={setDeleteTarget}
                    onRetry={(job) => retryMutation.mutate(job.id)}
                    retrying={retryMutation.isPending}
                  />
                ))}
              </div>
              <Pager
                page={filePage}
                pageSize={PAGE_SIZE}
                total={filesTotal}
                onPage={setFilePage}
              />
            </>
          )}
        </section>
      ) : (
        <section className="panel" aria-label="Список задач">
          {jobsQuery.isLoading ? (
            <SkeletonRows rows={5} />
          ) : jobsQuery.isError ? (
            <div className="panel-pad">
              <ErrorNotice error={jobsQuery.error} onRetry={() => void jobsQuery.refetch()} />
            </div>
          ) : jobs.length === 0 ? (
            <EmptyState
              icon={<IconFileAudio width={24} height={24} />}
              title={statusFilter ? 'Задач с таким статусом нет' : 'Задач пока нет'}
              description={
                statusFilter
                  ? 'Выберите другой статус или сбросьте фильтр.'
                  : 'Создайте задачу из файла в библиотеке или загрузите новое аудио.'
              }
              actions={
                statusFilter ? (
                  <button type="button" className="btn" onClick={() => setStatusFilter('')}>
                    Сбросить фильтр
                  </button>
                ) : (
                  <Link className="btn btn-primary" to="/upload">
                    <IconUpload width={15} height={15} />
                    Загрузить аудио
                  </Link>
                )
              }
            />
          ) : (
            <>
              <div className="job-list">
                {jobs.map((job) => (
                  <JobRow
                    key={job.id}
                    job={job}
                    fileLabel={fileLabelById.get(job.audio_file_id)}
                    onChanged={() => void jobsQuery.refetch()}
                  />
                ))}
              </div>
              <Pager
                page={jobPage}
                pageSize={PAGE_SIZE}
                total={jobsQuery.data?.total ?? 0}
                onPage={setJobPage}
              />
            </>
          )}
        </section>
      )}

      <TranscribeModal
        key={transcribeFile?.id ?? 'none'}
        file={transcribeFile}
        onClose={() => setTranscribeFile(null)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Удалить файл?"
        message={
          <>
            Файл <strong>«{deleteTarget?.original_name}»</strong> будет удалён вместе со всеми
            задачами и транскриптами. Это действие нельзя отменить.
          </>
        }
        confirmLabel="Удалить"
        danger
        busy={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
