import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listFiles, uploadFile } from '../api/files';
import { createJobs, DEFAULT_LANGUAGE, listJobs } from '../api/jobs';
import { getErrorMessage } from '../api/client';
import type { FileOut, JobOptions } from '../types';
import { formatBytes, formatDateTime } from '../lib/format';
import { isTerminalJobStatus } from '../lib/useJobStream';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { useToast } from '../components/Toast';
import { Toggle } from '../components/Toggle';
import { ProgressBar } from '../components/ProgressBar';
import { JobLiveCard } from '../components/JobLiveCard';
import { JobRow } from '../components/JobRow';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorNotice } from '../components/ErrorNotice';
import {
  IconCheck,
  IconFileAudio,
  IconRefresh,
  IconUpload,
  IconX,
} from '../components/icons';

type SpeakerChoice = 'auto' | '2' | '3' | '4' | '5' | '6';

type QueueStatus = 'pending' | 'uploading' | 'uploaded' | 'starting' | 'job' | 'error';

interface QueueItem {
  key: string;
  file: File;
  status: QueueStatus;
  progress: number;
  fileId?: string;
  jobId?: string;
  error?: string;
  finished?: boolean;
}

interface UploadOptions {
  autoStart: boolean;
  diarization: boolean;
  speakers: SpeakerChoice;
}

const SUPPORTED_EXTENSIONS = new Set(['wav', 'mp3', 'm4a', 'flac', 'ogg', 'opus', 'webm', 'mp4']);
const MAX_FILE_SIZE = 2 * 1024 * 1024 * 1024;
const MAX_FILES_PER_DROP = 20;

function extensionOf(name: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(name);
  return match ? match[1].toLowerCase() : '';
}

export function UploadPage() {
  useDocumentTitle('Загрузка');

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [autoStart, setAutoStart] = useState(true);
  const [diarization, setDiarization] = useState(false);
  const [speakers, setSpeakers] = useState<SpeakerChoice>('auto');

  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const keyCounter = useRef(0);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const optionsRef = useRef<UploadOptions>({ autoStart, diarization, speakers });
  const queueRef = useRef<QueueItem[]>(queue);
  const toast = useToast();
  const queryClient = useQueryClient();

  useEffect(() => {
    optionsRef.current = { autoStart, diarization, speakers };
  }, [autoStart, diarization, speakers]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    const prevent = (event: DragEvent) => {
      if (event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')) {
        event.preventDefault();
      }
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const historyQuery = useQuery({
    queryKey: ['jobs', 'upload-history'],
    queryFn: () => listJobs({ limit: 8 }),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((job) => !isTerminalJobStatus(job.status)) ? 2500 : false;
    },
  });

  const filesOverviewQuery = useQuery({
    queryKey: ['files', 'overview'],
    queryFn: () => listFiles({ limit: 100 }),
    staleTime: 30000,
  });

  const fileLabelById = new Map<string, string>();
  for (const file of filesOverviewQuery.data?.items ?? []) {
    fileLabelById.set(file.id, file.original_name);
  }

  const updateItem = (key: string, patch: Partial<QueueItem>) => {
    setQueue((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  };

  const buildOptions = (): JobOptions => {
    const current = optionsRef.current;
    return {
      diarization: current.diarization,
      language: DEFAULT_LANGUAGE,
      num_speakers:
        current.diarization && current.speakers !== 'auto' ? Number(current.speakers) : null,
    };
  };

  const startJob = async (key: string, fileId: string, fileName: string) => {
    updateItem(key, { status: 'starting', error: undefined });
    try {
      const jobs = await createJobs({ audio_file_ids: [fileId], options: buildOptions() });
      const job = jobs[0];
      if (!job) throw new Error('Сервер не вернул задачу распознавания.');
      updateItem(key, { status: 'job', jobId: job.id, progress: 100, error: undefined });
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      toast.success('Распознавание запущено', fileName);
    } catch (error) {
      updateItem(key, { status: 'error', error: getErrorMessage(error) });
      toast.error(getErrorMessage(error), `Не удалось запустить задачу: ${fileName}`);
    }
  };

  const processItem = async (item: QueueItem) => {
    let fileId = item.fileId;
    try {
      if (!fileId) {
        updateItem(item.key, { status: 'uploading', progress: 0, error: undefined });
        const result = await uploadFile(item.file, (percent) =>
          updateItem(item.key, { progress: percent }),
        );
        const created: FileOut | undefined = result.items[0];
        const duplicate =
          result.duplicates.find((entry) => entry.original_name === item.file.name) ??
          result.duplicates[0];
        const uploadedId = created?.id ?? duplicate?.existing_id;
        if (!uploadedId) {
          throw new Error('Сервер не вернул загруженный файл.');
        }
        if (!created && duplicate) {
          toast.info('Файл уже есть в библиотеке — используем существующий', item.file.name);
        }
        fileId = uploadedId;
        updateItem(item.key, { status: 'uploaded', progress: 100, fileId: uploadedId });
        void queryClient.invalidateQueries({ queryKey: ['files'] });
      }

      if (!optionsRef.current.autoStart) {
        updateItem(item.key, { status: 'uploaded', progress: 100, error: undefined });
        return;
      }

      await startJob(item.key, fileId, item.file.name);
    } catch (error) {
      updateItem(item.key, { status: 'error', progress: 0, error: getErrorMessage(error) });
      toast.error(getErrorMessage(error), `Не удалось загрузить: ${item.file.name}`);
    }
  };

  const enqueue = (items: QueueItem[]) => {
    chainRef.current = chainRef.current
      .then(async () => {
        for (const item of items) {
          await processItem(item);
        }
      })
      .catch(() => undefined);
  };

  const addFiles = (incoming: FileList | File[]) => {
    const files = Array.from(incoming);
    if (files.length === 0) return;

    const existing = new Set(queueRef.current.map((item) => `${item.file.name}:${item.file.size}`));
    const accepted: QueueItem[] = [];
    const rejected: string[] = [];

    for (const file of files) {
      const extension = extensionOf(file.name);
      if (!SUPPORTED_EXTENSIONS.has(extension) && !file.type.startsWith('audio/')) {
        rejected.push(`${file.name} — формат не поддерживается`);
        continue;
      }
      if (file.size > MAX_FILE_SIZE) {
        rejected.push(`${file.name} — больше 2 ГБ`);
        continue;
      }
      if (existing.has(`${file.name}:${file.size}`)) {
        rejected.push(`${file.name} — уже в очереди`);
        continue;
      }
      if (accepted.length >= MAX_FILES_PER_DROP) {
        rejected.push('за один раз можно добавить не больше 20 файлов');
        break;
      }
      existing.add(`${file.name}:${file.size}`);
      keyCounter.current += 1;
      accepted.push({
        key: `q-${keyCounter.current}-${file.name}`,
        file,
        status: 'pending',
        progress: 0,
      });
    }

    if (accepted.length > 0) {
      setQueue((prev) => [...prev, ...accepted]);
      enqueue(accepted);
    }
    if (rejected.length > 0) {
      toast.error(
        rejected.slice(0, 3).join('\n') + (rejected.length > 3 ? `\nи ещё ${rejected.length - 3}…` : ''),
        'Часть файлов не добавлена',
      );
    }
  };

  const retryItem = (item: QueueItem) => {
    if (item.fileId) {
      void startJob(item.key, item.fileId, item.file.name);
    } else {
      void processItem(item);
    }
  };

  const removeItem = (item: QueueItem) => {
    if (item.status === 'job' && item.jobId && !item.finished) {
      toast.info('Задача продолжит выполняться — она осталась в истории ниже', item.file.name);
    }
    setQueue((prev) => prev.filter((entry) => entry.key !== item.key));
  };

  const clearFinished = () => {
    setQueue((prev) =>
      prev.filter(
        (item) =>
          !(item.status === 'error' || item.finished || (item.status === 'uploaded' && !item.jobId)),
      ),
    );
  };

  const hasClearable = queue.some(
    (item) => item.status === 'error' || item.finished || (item.status === 'uploaded' && !item.jobId),
  );

  const activeCount = queue.filter(
    (item) => item.status === 'uploading' || item.status === 'starting' || item.status === 'pending',
  ).length;

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <h1 className="page-title">Загрузка аудио</h1>
          <p className="page-subtitle">
            До 20 файлов за раз. Файлы сохраняются на сервере, затем ставятся в очередь распознавания.
          </p>
        </div>
        <div className="page-actions">
          <Link className="btn" to="/">
            Открыть библиотеку
          </Link>
        </div>
      </header>

      <div className="upload-grid">
        <section className="panel upload-main">
          <div
            className={`dropzone${dragActive ? ' is-active' : ''}`}
            role="button"
            tabIndex={0}
            aria-label="Перетащите аудиофайлы или нажмите, чтобы выбрать"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                inputRef.current?.click();
              }
            }}
            onDragEnter={(event) => {
              event.preventDefault();
              dragDepth.current += 1;
              setDragActive(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              dragDepth.current = Math.max(0, dragDepth.current - 1);
              if (dragDepth.current === 0) setDragActive(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              dragDepth.current = 0;
              setDragActive(false);
              addFiles(event.dataTransfer.files);
            }}
          >
            <input
              ref={inputRef}
              type="file"
              multiple
              className="sr-only"
              accept=".wav,.mp3,.m4a,.flac,.ogg,.opus,.webm,.mp4,audio/*"
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => {
                if (event.target.files) addFiles(event.target.files);
                event.target.value = '';
              }}
            />
            <span className="dropzone-icon">
              <IconUpload width={26} height={26} />
            </span>
            <div className="dropzone-title">
              {dragActive ? 'Отпустите файлы' : 'Перетащите аудиофайлы сюда'}
            </div>
            <div className="dropzone-hint">или нажмите, чтобы выбрать с диска</div>
            <div className="dropzone-formats">WAV · MP3 · M4A · FLAC · OGG · OPUS · WEBM · MP4</div>
          </div>

          <div className="upload-options">
            <div className="upload-option">
              <div>
                <div className="form-label">Запускать сразу</div>
                <div className="form-hint">После загрузки автоматически создать задачу.</div>
              </div>
              <Toggle checked={autoStart} onChange={setAutoStart} label="Запускать распознавание сразу" />
            </div>
            <div className="upload-option">
              <div>
                <div className="form-label">Диаризация</div>
                <div className="form-hint">Разделять реплики по спикерам.</div>
              </div>
              <Toggle checked={diarization} onChange={setDiarization} label="Диаризация спикеров" />
            </div>
            <div className="upload-option">
              <div>
                <div className="form-label">Спикеров</div>
                <div className="form-hint">Для диаризации, если известно.</div>
              </div>
              <select
                className="select select-narrow"
                value={speakers}
                onChange={(event) => setSpeakers(event.target.value as SpeakerChoice)}
                disabled={!diarization}
                aria-label="Число спикеров"
              >
                {(['auto', '2', '3', '4', '5', '6'] as SpeakerChoice[]).map((choice) => (
                  <option key={choice} value={choice}>
                    {choice === 'auto' ? 'Авто' : choice}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <aside className="panel upload-side">
          <div className="panel-head">
            <h2 className="panel-title">Очередь</h2>
            <span className="muted text-sm">
              {queue.length === 0 ? 'пусто' : `${queue.length} ${activeCount > 0 ? `· ${activeCount} в работе` : ''}`}
            </span>
          </div>
          <div className="panel-body upload-side-body">
            {queue.length === 0 ? (
              <div className="queue-empty">
                <IconFileAudio width={20} height={20} />
                <span>Добавьте файлы — здесь появятся прогресс загрузки и задачи.</span>
              </div>
            ) : (
              <>
                {hasClearable ? (
                  <button type="button" className="btn btn-sm btn-ghost queue-clear" onClick={clearFinished}>
                    <IconX width={13} height={13} />
                    Убрать завершённые
                  </button>
                ) : null}
                <ul className="queue-list">
                  {queue.map((item) => (
                    <li className="queue-item" key={item.key}>
                      <div className="queue-item-head">
                        <div className="queue-item-name">
                          <IconFileAudio width={15} height={15} />
                          <span className="truncate" title={item.file.name}>
                            {item.file.name}
                          </span>
                        </div>
                        <span className="queue-item-size">{formatBytes(item.file.size)}</span>
                        {item.status !== 'uploading' &&
                        item.status !== 'starting' &&
                        item.status !== 'pending' ? (
                          <button
                            type="button"
                            className="icon-btn btn-ghost queue-remove"
                            onClick={() => removeItem(item)}
                            aria-label={`Убрать ${item.file.name} из очереди`}
                          >
                            <IconX width={14} height={14} />
                          </button>
                        ) : null}
                      </div>

                      {item.status === 'uploading' || item.status === 'pending' ? (
                        <div className="queue-progress">
                          <div className="queue-progress-label">
                            <span>Загрузка на сервер</span>
                            <span className="mono">{item.progress}%</span>
                          </div>
                          <ProgressBar value={item.progress} label="Прогресс загрузки" />
                        </div>
                      ) : null}

                      {item.status === 'starting' ? (
                        <div className="queue-progress">
                          <div className="queue-progress-label">
                            <span>Создаём задачу…</span>
                          </div>
                          <ProgressBar value={0} indeterminate />
                        </div>
                      ) : null}

                      {item.status === 'uploaded' ? (
                        <div className="queue-uploaded">
                          <span className="queue-ok">
                            <IconCheck width={13} height={13} /> Файл загружен
                          </span>
                          {item.fileId ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => void startJob(item.key, item.fileId as string, item.file.name)}
                            >
                              Запустить распознавание
                            </button>
                          ) : null}
                        </div>
                      ) : null}

                      {item.status === 'error' ? (
                        <div className="queue-error">
                          <span>{item.error ?? 'Неизвестная ошибка'}</span>
                          <button type="button" className="btn btn-sm" onClick={() => retryItem(item)}>
                            <IconRefresh width={13} height={13} />
                            Повторить
                          </button>
                        </div>
                      ) : null}

                      {item.status === 'job' && item.jobId ? (
                        <JobLiveCard
                          jobId={item.jobId}
                          fileName={item.file.name}
                          onRetried={(job) => updateItem(item.key, { jobId: job.id })}
                          onFinished={() => updateItem(item.key, { finished: true })}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </aside>
      </div>

      <section className="panel" aria-labelledby="history-title">
        <div className="panel-head">
          <div>
            <h2 className="panel-title" id="history-title">
              История задач
            </h2>
            <p className="panel-subtitle">Последние 8 задач на сервере, включая созданные до этой сессии.</p>
          </div>
          <button
            type="button"
            className="icon-btn btn-ghost"
            onClick={() => void historyQuery.refetch()}
            aria-label="Обновить историю"
            title="Обновить"
          >
            <IconRefresh width={15} height={15} />
          </button>
        </div>
        {historyQuery.isLoading ? (
          <SkeletonRows rows={3} />
        ) : historyQuery.isError ? (
          <div className="panel-pad">
            <ErrorNotice
              error={historyQuery.error}
              title="История недоступна"
              onRetry={() => void historyQuery.refetch()}
            />
          </div>
        ) : (historyQuery.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            icon={<IconFileAudio width={22} height={22} />}
            title="Задач ещё нет"
            description="Загрузите первый файл — задача появится в истории сразу после загрузки."
          />
        ) : (
          <div className="job-list">
            {historyQuery.data?.items.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                fileLabel={fileLabelById.get(job.audio_file_id)}
                onChanged={() => void historyQuery.refetch()}
              />
            ))}
          </div>
        )}
      </section>

      <p className="footnote">
        Обработка выполняется на сервере после полной загрузки файла — это не потоковое
        распознавание. История обновлена {formatDateTime(historyQuery.dataUpdatedAt ? new Date(historyQuery.dataUpdatedAt).toISOString() : null)}.
      </p>
    </div>
  );
}
