import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { fileContentUrl, getFile } from '../api/files';
import {
  downloadTranscriptExport,
  getTranscript,
  listSegments,
  listSpeakers,
  mergeSpeakers,
  searchTranscript,
  updateSegment,
  updateSpeaker,
} from '../api/transcripts';
import { getErrorMessage } from '../api/client';
import type { ExportFormat, SegmentOut, SpeakerOut } from '../types';
import { fileBaseName, formatDateTime, formatDuration, formatNumber } from '../lib/format';
import { downloadBlob } from '../lib/download';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { AudioPlayer } from '../components/AudioPlayer';
import { InlineAnalysis } from '../components/InlineAnalysis';
import type { AudioPlayerHandle } from '../components/AudioPlayer';
import { SpeakerChip, speakerName } from '../components/SpeakerChip';
import { HighlightedText } from '../components/HighlightedText';
import { Skeleton, SkeletonRows } from '../components/Skeleton';
import { ErrorNotice, InlineError } from '../components/ErrorNotice';
import { EmptyState } from '../components/EmptyState';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';
import {
  IconArrowLeft,
  IconDownload,
  IconEdit,
  IconSearch,
  IconSparkles,
  IconUsers,
  IconX,
} from '../components/icons';

const SEGMENT_PAGE = 200;
const EXPORT_FORMATS: ExportFormat[] = ['txt', 'srt', 'vtt', 'md'];
const SPEAKER_PALETTE = ['#1456f0', '#a12c7f', '#0f766e', '#b45309', '#6d28d9', '#0284c7', '#be123c', '#4d7c0f'];

function validHex(value: string | null | undefined): string | null {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
}

interface SegmentViewProps {
  segment: SegmentOut;
  active: boolean;
  editing: boolean;
  draftText: string;
  speakers: SpeakerOut[];
  searchQuery: string;
  saving: boolean;
  changingSpeaker: boolean;
  onDraftChange: (value: string) => void;
  onSeek: (segment: SegmentOut) => void;
  onStartEdit: (segment: SegmentOut) => void;
  onCancelEdit: () => void;
  onSave: () => void;
  onSpeakerChange: (segmentId: string, speakerId: string) => void;
  registerRef: (segmentId: string) => (element: HTMLDivElement | null) => void;
}

function SegmentView({
  segment,
  active,
  editing,
  draftText,
  speakers,
  searchQuery,
  saving,
  changingSpeaker,
  onDraftChange,
  onSeek,
  onStartEdit,
  onCancelEdit,
  onSave,
  onSpeakerChange,
  registerRef,
}: SegmentViewProps) {
  const speakerId = segment.speaker?.id ?? '';
  const speakerKnown = segment.speaker ? speakers.some((speaker) => speaker.id === speakerId) : true;

  return (
    <div
      ref={registerRef(segment.id)}
      className={`segment${active ? ' is-active' : ''}${editing ? ' is-editing' : ''}`}
      onClick={() => {
        if (editing) return;
        if (window.getSelection()?.toString()) return;
        onSeek(segment);
      }}
    >
      <div className="segment-time">
        <button
          type="button"
          className="time-btn mono"
          onClick={(event) => {
            event.stopPropagation();
            onSeek(segment);
          }}
          aria-label={`Воспроизвести с ${formatDuration(segment.start_sec)}`}
          title="Перейти к этому моменту"
        >
          {formatDuration(segment.start_sec)}
        </button>
        <span className="segment-end mono">{formatDuration(segment.end_sec)}</span>
      </div>

      <div className="segment-body">
        <div className="segment-head">
          <SpeakerChip speaker={segment.speaker} />
          <select
            className="speaker-select"
            value={speakerId}
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => {
              event.stopPropagation();
              const value = event.target.value;
              if (value && value !== speakerId) onSpeakerChange(segment.id, value);
            }}
            disabled={changingSpeaker || speakers.length === 0}
            aria-label="Сменить спикера у реплики"
            title="Сменить спикера"
          >
            {!speakerId ? <option value="">Без спикера</option> : null}
            {segment.speaker && !speakerKnown ? (
              <option value={speakerId}>{speakerName(segment.speaker)}</option>
            ) : null}
            {speakers.map((speaker) => (
              <option key={speaker.id} value={speaker.id}>
                {speakerName(speaker)}
              </option>
            ))}
          </select>
          {segment.is_edited ? <span className="edited-chip">изменено</span> : null}
          <span className="segment-idx mono">#{segment.idx + 1}</span>
        </div>

        {editing ? (
          <div className="segment-edit" onClick={(event) => event.stopPropagation()}>
            <textarea
              className="textarea segment-textarea"
              value={draftText}
              onChange={(event) => onDraftChange(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  onSave();
                }
                if (event.key === 'Escape') {
                  event.preventDefault();
                  onCancelEdit();
                }
              }}
              rows={Math.min(8, Math.max(3, Math.ceil(draftText.length / 90)))}
              autoFocus
              aria-label="Текст реплики"
            />
            <div className="segment-edit-actions">
              <span className="muted text-sm">Ctrl/⌘ + Enter — сохранить · Esc — отмена</span>
              <div className="segment-edit-buttons">
                <button type="button" className="btn btn-sm" onClick={onCancelEdit} disabled={saving}>
                  Отмена
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={onSave}
                  disabled={saving || !draftText.trim()}
                >
                  {saving ? 'Сохраняем…' : 'Сохранить'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <p className="segment-text">
            <HighlightedText text={segment.text} query={searchQuery} />
          </p>
        )}
      </div>

      {!editing ? (
        <button
          type="button"
          className="icon-btn btn-ghost segment-edit-btn"
          onClick={(event) => {
            event.stopPropagation();
            onStartEdit(segment);
          }}
          aria-label="Редактировать текст реплики"
          title="Редактировать"
        >
          <IconEdit width={15} height={15} />
        </button>
      ) : null}
    </div>
  );
}

export function TranscriptPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const toast = useToast();

  const initialTime = useMemo(() => {
    const raw = searchParams.get('t');
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : null;
  }, [searchParams]);

  const [searchText, setSearchText] = useState('');
  const debouncedSearch = useDebouncedValue(searchText.trim(), 300);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [speakerDrafts, setSpeakerDrafts] = useState<Record<string, { name: string; color: string }>>({});
  const [mergeTarget, setMergeTarget] = useState('');
  const [mergeSources, setMergeSources] = useState<Set<string>>(new Set());
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);

  const playerRef = useRef<AudioPlayerHandle>(null);
  const segmentRefs = useRef(new Map<string, HTMLDivElement>());

  const transcriptQuery = useQuery({
    queryKey: ['transcript', id],
    queryFn: () => getTranscript(id as string),
    enabled: Boolean(id),
  });
  const transcript = transcriptQuery.data;

  const fileQuery = useQuery({
    queryKey: ['file', transcript?.audio_file_id],
    queryFn: () => getFile(transcript?.audio_file_id as string),
    enabled: Boolean(transcript?.audio_file_id),
  });

  const speakersQuery = useQuery({
    queryKey: ['speakers', id],
    queryFn: () => listSpeakers(id as string),
    enabled: Boolean(id),
  });
  const speakers = speakersQuery.data ?? [];

  const segmentsQuery = useInfiniteQuery({
    queryKey: ['segments', id],
    queryFn: ({ pageParam }) =>
      listSegments(id as string, { limit: SEGMENT_PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (lastPage) =>
      lastPage.offset + lastPage.items.length < lastPage.total
        ? lastPage.offset + lastPage.items.length
        : undefined,
    enabled: Boolean(id),
  });

  const segments = useMemo(
    () => segmentsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [segmentsQuery.data],
  );
  const totalSegments = segmentsQuery.data?.pages[0]?.total ?? transcript?.segment_count ?? 0;

  const searchQuery = useQuery({
    queryKey: ['transcript-search', id, debouncedSearch],
    queryFn: () => searchTranscript(id as string, debouncedSearch, 50),
    enabled: Boolean(id) && debouncedSearch.length >= 2,
  });

  const activeSegmentId = useMemo(() => {
    let found: SegmentOut | null = null;
    for (const segment of segments) {
      if (segment.start_sec <= currentTime + 0.05) found = segment;
      else break;
    }
    if (found && currentTime <= found.end_sec + 0.35) return found.id;
    return null;
  }, [segments, currentTime]);

  useEffect(() => {
    if (!autoScroll || !isPlaying || !activeSegmentId || editingId) return;
    const element = segmentRefs.current.get(activeSegmentId);
    element?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeSegmentId, autoScroll, isPlaying, editingId]);

  useEffect(() => {
    if (initialTime === null) return;
    const timer = window.setTimeout(() => playerRef.current?.seek(initialTime, false), 120);
    return () => window.clearTimeout(timer);
  }, [initialTime, id]);

  useEffect(() => {
    setSearchText('');
    setEditingId(null);
    setMergeTarget('');
    setMergeSources(new Set());
    setCurrentTime(0);
  }, [id]);

  useEffect(() => {
    if (!speakersQuery.data) return;
    setSpeakerDrafts((prev) => {
      const next = { ...prev };
      speakersQuery.data?.forEach((speaker, index) => {
        if (!next[speaker.id]) {
          next[speaker.id] = {
            name: speaker.display_name ?? '',
            color: validHex(speaker.color) ?? SPEAKER_PALETTE[index % SPEAKER_PALETTE.length],
          };
        }
      });
      return next;
    });
  }, [speakersQuery.data]);

  const refreshTranscriptData = () => {
    if (!id) return;
    void queryClient.invalidateQueries({ queryKey: ['transcript', id] });
    void queryClient.invalidateQueries({ queryKey: ['segments', id] });
    void queryClient.invalidateQueries({ queryKey: ['transcript-search', id] });
  };

  const saveSegment = useMutation({
    mutationFn: (input: { segmentId: string; text: string }) =>
      updateSegment(input.segmentId, { text: input.text }),
    onSuccess: () => {
      toast.success('Реплика сохранена, полный текст обновлён');
      setEditingId(null);
      refreshTranscriptData();
    },
    onError: (error) => toast.error(getErrorMessage(error), 'Не удалось сохранить реплику'),
  });

  const changeSpeaker = useMutation({
    mutationFn: (input: { segmentId: string; speakerId: string }) =>
      updateSegment(input.segmentId, { speaker_id: input.speakerId }),
    onSuccess: (segment) => {
      toast.success(
        segment.speaker
          ? `Спикер реплики: ${speakerName(segment.speaker)}`
          : 'Спикер реплики обновлён',
      );
      refreshTranscriptData();
    },
    onError: (error) => toast.error(getErrorMessage(error), 'Не удалось сменить спикера'),
  });

  const saveSpeaker = useMutation({
    mutationFn: (input: { speakerId: string; name: string; color: string }) =>
      updateSpeaker(input.speakerId, {
        display_name: input.name.trim() ? input.name.trim() : null,
        color: input.color,
      }),
    onSuccess: (speaker) => {
      toast.success('Спикер сохранён', speaker.display_name ?? speaker.label);
      setSpeakerDrafts((prev) => ({
        ...prev,
        [speaker.id]: {
          name: speaker.display_name ?? '',
          color: validHex(speaker.color) ?? prev[speaker.id]?.color ?? '#1456f0',
        },
      }));
      void queryClient.invalidateQueries({ queryKey: ['speakers', id] });
      refreshTranscriptData();
    },
    onError: (error) => toast.error(getErrorMessage(error), 'Не удалось сохранить спикера'),
  });

  const mergeMutation = useMutation({
    mutationFn: () => {
      if (!id) throw new Error('Транскрипт не найден');
      return mergeSpeakers(id, {
        target_speaker_id: mergeTarget,
        source_speaker_ids: Array.from(mergeSources),
      });
    },
    onSuccess: (updatedSpeakers) => {
      toast.success('Спикеры объединены');
      queryClient.setQueryData(['speakers', id], updatedSpeakers);
      setConfirmMerge(false);
      setMergeTarget('');
      setMergeSources(new Set());
      refreshTranscriptData();
    },
    onError: (error) => {
      setConfirmMerge(false);
      toast.error(getErrorMessage(error), 'Не удалось объединить спикеров');
    },
  });

  const seekTo = (segment: SegmentOut) => {
    playerRef.current?.seek(segment.start_sec, true);
    setCurrentTime(segment.start_sec);
  };

  const handleSearchSeek = (start: number, segmentId: string) => {
    playerRef.current?.seek(start, true);
    setCurrentTime(start);
    const element = segmentRefs.current.get(segmentId);
    element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const startEdit = (segment: SegmentOut) => {
    setEditingId(segment.id);
    setDraftText(segment.text);
  };

  const saveEditing = () => {
    if (!editingId) return;
    const text = draftText.trim();
    if (!text) return;
    saveSegment.mutate({ segmentId: editingId, text });
  };

  const updateSpeakerDraft = (speakerId: string, patch: Partial<{ name: string; color: string }>) => {
    setSpeakerDrafts((prev) => {
      const base = prev[speakerId] ?? { name: '', color: '#1456f0' };
      return { ...prev, [speakerId]: { ...base, ...patch } };
    });
  };

  const toggleMergeSource = (speakerId: string) => {
    setMergeSources((prev) => {
      const next = new Set(prev);
      if (next.has(speakerId)) next.delete(speakerId);
      else next.add(speakerId);
      return next;
    });
  };

  const handleExport = async (format: ExportFormat) => {
    if (!transcript) return;
    setExporting(format);
    try {
      const { blob, filename } = await downloadTranscriptExport(transcript.id, format, true);
      const base = fileQuery.data
        ? fileBaseName(fileQuery.data.original_name)
        : `transcript-${transcript.id.slice(0, 8)}`;
      downloadBlob(blob, filename ?? `${base}.${format}`);
      toast.success(`Файл ${format.toUpperCase()} скачан`);
    } catch (error) {
      toast.error(getErrorMessage(error), 'Не удалось выполнить экспорт');
    } finally {
      setExporting(null);
    }
  };

  const registerSegmentRef = (segmentId: string) => (element: HTMLDivElement | null) => {
    if (element) segmentRefs.current.set(segmentId, element);
    else segmentRefs.current.delete(segmentId);
  };

  useDocumentTitle(fileQuery.data ? fileQuery.data.original_name : 'Транскрипт');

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
        <Skeleton width={280} height={28} />
        <Skeleton width={460} height={14} />
        <div className="panel panel-pad">
          <Skeleton width="100%" height={52} radius={10} />
        </div>
        <div className="panel">
          <div className="panel-body">
            <SkeletonRows rows={4} />
          </div>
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

  const fileName = fileQuery.data?.original_name ?? `Транскрипт ${transcript.id.slice(0, 8)}`;
  const searchMatches = searchQuery.data?.matches ?? [];
  const targetSpeaker = speakers.find((speaker) => speaker.id === mergeTarget);
  const canMerge = Boolean(mergeTarget) && mergeSources.size > 0;

  return (
    <div className="stack">
      <header className="page-header transcript-header">
        <div className="header-with-back">
          <Link to="/" className="icon-btn btn-ghost back-link" aria-label="Вернуться в библиотеку">
            <IconArrowLeft width={17} height={17} />
          </Link>
          <div className="min-width-0">
            <h1 className="page-title truncate" title={fileName}>
              {fileName}
            </h1>
            <div className="meta-chips">
              <span className="meta-chip">{transcript.language.toUpperCase()}</span>
              <span className="meta-chip">{transcript.model_name}</span>
              {transcript.device ? <span className="meta-chip">{transcript.device}</span> : null}
              <span>{formatNumber(transcript.word_count)} слов</span>
              <span>{formatNumber(totalSegments)} реплик</span>
              <span title={formatDateTime(transcript.updated_at)}>
                обновлён {formatDateTime(transcript.updated_at)}
              </span>
            </div>
          </div>
        </div>
        <div className="page-actions">
          <Link className="btn" to={`/analysis/${transcript.id}`}>
            <IconSparkles width={15} height={15} />
            AI-анализ
          </Link>
          <div className="export-group" role="group" aria-label="Экспорт транскрипта">
            <span className="export-label">
              <IconDownload width={14} height={14} />
              Экспорт
            </span>
            {EXPORT_FORMATS.map((format) => (
              <button
                key={format}
                type="button"
                className="export-btn"
                onClick={() => void handleExport(format)}
                disabled={exporting !== null}
                title={`Скачать ${format.toUpperCase()}`}
              >
                {exporting === format ? '…' : format.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </header>

      <InlineAnalysis transcriptId={transcript.id} />

      <div className="transcript-toolbar">
        <div className="search transcript-search">
          <IconSearch width={15} height={15} className="search-icon" />
          <input
            type="search"
            className="input search-input"
            placeholder="Поиск по репликам — не меньше 2 символов"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            aria-label="Поиск по транскрипту"
          />
          {searchText ? (
            <button
              type="button"
              className="search-clear"
              onClick={() => setSearchText('')}
              aria-label="Очистить поиск"
            >
              <IconX width={13} height={13} />
            </button>
          ) : null}
        </div>
        <div className="toolbar-note">
          {searchText.trim().length === 1
            ? 'Введите ещё один символ'
            : 'Клик по реплике — воспроизведение с этого места'}
        </div>
      </div>

      {debouncedSearch.length >= 2 ? (
        <section className="panel search-panel" aria-label="Результаты поиска">
          <div className="panel-head search-panel-head">
            <h2 className="panel-title">
              Поиск: «{debouncedSearch}»
              {searchQuery.data ? (
                <span className="muted"> · {formatNumber(searchQuery.data.total)}</span>
              ) : null}
            </h2>
            {searchQuery.isFetching ? <span className="muted text-sm">Ищем…</span> : null}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSearchText('')}>
              Очистить
            </button>
          </div>
          {searchQuery.isError ? (
            <div className="panel-pad">
              <InlineError error={searchQuery.error} />
            </div>
          ) : searchMatches.length === 0 && !searchQuery.isLoading ? (
            <div className="search-status">Совпадений не найдено. Попробуйте другую формулировку.</div>
          ) : (
            <div className="search-results">
              {searchMatches.map((match) => (
                <button
                  key={`${match.segment_id}-${match.start_sec}`}
                  type="button"
                  className="search-hit"
                  onClick={() => handleSearchSeek(match.start_sec, match.segment_id)}
                >
                  <span className="search-hit-time mono">{formatDuration(match.start_sec)}</span>
                  <span className="search-hit-body">
                    {match.speaker_label ? (
                      <span className="search-hit-speaker">{match.speaker_label}</span>
                    ) : null}
                    <span className="search-hit-text">
                      <HighlightedText text={match.snippet} query={debouncedSearch} />
                    </span>
                  </span>
                  <span className="search-hit-arrow">→</span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : null}

      <div className="player-sticky">
        <div className="panel player-panel">
          <AudioPlayer
            ref={playerRef}
            src={fileContentUrl(transcript.audio_file_id)}
            startAt={initialTime}
            onTimeUpdate={setCurrentTime}
            onPlayingChange={setIsPlaying}
          />
          <div className="player-options">
            <label className="check">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(event) => setAutoScroll(event.target.checked)}
              />
              Следовать за воспроизведением
            </label>
            <span className="muted text-sm">
              {segments.length > 0
                ? `Загружено ${formatNumber(segments.length)} из ${formatNumber(totalSegments)} реплик`
                : 'Реплики загружаются'}
            </span>
          </div>
        </div>
      </div>

      <div className="transcript-grid">
        <section className="panel segments-panel" aria-label="Реплики транскрипта">
          {segmentsQuery.isLoading ? (
            <div className="panel-body">
              <SkeletonRows rows={5} />
            </div>
          ) : segmentsQuery.isError ? (
            <div className="panel-pad">
              <ErrorNotice
                error={segmentsQuery.error}
                title="Не удалось загрузить реплики"
                onRetry={() => void segmentsQuery.refetch()}
              />
            </div>
          ) : segments.length === 0 ? (
            <EmptyState
              icon={<IconUsers width={22} height={22} />}
              title="В транскрипте нет реплик"
              description="Похоже, в записи не распознана речь. Проверьте аудиофайл и при необходимости создайте задачу заново."
            />
          ) : (
            <>
              <div className="segment-list">
                {segments.map((segment) => (
                  <SegmentView
                    key={segment.id}
                    segment={segment}
                    active={segment.id === activeSegmentId}
                    editing={editingId === segment.id}
                    draftText={draftText}
                    speakers={speakers}
                    searchQuery={debouncedSearch.length >= 2 ? debouncedSearch : ''}
                    saving={saveSegment.isPending}
                    changingSpeaker={changeSpeaker.isPending}
                    onDraftChange={setDraftText}
                    onSeek={seekTo}
                    onStartEdit={startEdit}
                    onCancelEdit={() => setEditingId(null)}
                    onSave={saveEditing}
                    onSpeakerChange={(segmentId, speakerId) =>
                      changeSpeaker.mutate({ segmentId, speakerId })
                    }
                    registerRef={registerSegmentRef}
                  />
                ))}
              </div>
              {segmentsQuery.hasNextPage ? (
                <div className="load-more">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void segmentsQuery.fetchNextPage()}
                    disabled={segmentsQuery.isFetchingNextPage}
                  >
                    {segmentsQuery.isFetchingNextPage
                      ? 'Загружаем…'
                      : `Показать ещё · ${formatNumber(segments.length)} из ${formatNumber(totalSegments)}`}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </section>

        <aside className="panel speakers-panel" aria-label="Спикеры">
          <div className="panel-head">
            <h2 className="panel-title">Спикеры</h2>
            <span className="muted text-sm">{speakers.length || '—'}</span>
          </div>
          <div className="panel-body">
            {speakersQuery.isLoading ? (
              <div className="stack-sm">
                <Skeleton height={34} />
                <Skeleton height={34} />
                <Skeleton height={34} />
              </div>
            ) : speakersQuery.isError ? (
              <ErrorNotice
                error={speakersQuery.error}
                title="Спикеры недоступны"
                onRetry={() => void speakersQuery.refetch()}
              />
            ) : speakers.length === 0 ? (
              <p className="muted text-sm">
                Спикеры не найдены. Если в записи несколько голосов, создайте новую задачу с
                включённой диаризацией.
              </p>
            ) : (
              <div className="stack-sm">
                <ul className="speaker-list">
                  {speakers.map((speaker, index) => {
                    const fallbackColor = SPEAKER_PALETTE[index % SPEAKER_PALETTE.length];
                    const savedColor = validHex(speaker.color) ?? fallbackColor;
                    const draft =
                      speakerDrafts[speaker.id] ?? {
                        name: speaker.display_name ?? '',
                        color: savedColor,
                      };
                    const dirty =
                      draft.name !== (speaker.display_name ?? '') ||
                      draft.color.toLowerCase() !== savedColor.toLowerCase();
                    return (
                      <li className="speaker-edit" key={speaker.id}>
                        <div className="speaker-edit-row">
                          <span
                            className="speaker-color"
                            style={{ background: draft.color }}
                            aria-hidden="true"
                          />
                          <input
                            className="input input-sm"
                            value={draft.name}
                            placeholder={speaker.label}
                            onChange={(event) =>
                              updateSpeakerDraft(speaker.id, { name: event.target.value })
                            }
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                saveSpeaker.mutate({
                                  speakerId: speaker.id,
                                  name: draft.name,
                                  color: draft.color,
                                });
                              }
                            }}
                            aria-label={`Имя спикера ${speaker.label}`}
                          />
                          <input
                            type="color"
                            className="color-input"
                            value={validHex(draft.color) ?? fallbackColor}
                            onChange={(event) =>
                              updateSpeakerDraft(speaker.id, { color: event.target.value })
                            }
                            aria-label={`Цвет спикера ${speaker.label}`}
                          />
                        </div>
                        <div className="speaker-edit-foot">
                          <span className="muted text-sm">
                            {speaker.is_unknown ? 'не определён уверенно' : speaker.label}
                          </span>
                          {dirty ? (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                saveSpeaker.mutate({
                                  speakerId: speaker.id,
                                  name: draft.name,
                                  color: draft.color,
                                })
                              }
                              disabled={saveSpeaker.isPending}
                            >
                              Сохранить
                            </button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {speakers.length >= 2 ? (
                  <div className="merge-box">
                    <div className="merge-title">Объединить спикеров</div>
                    <p className="form-hint">
                      Все реплики выбранных источников перейдут к целевому спикеру.
                    </p>
                    <label className="form-label" htmlFor="merge-target">
                      Целевой спикер
                    </label>
                    <select
                      id="merge-target"
                      className="select select-compact"
                      value={mergeTarget}
                      onChange={(event) => {
                        const value = event.target.value;
                        setMergeTarget(value);
                        setMergeSources((prev) => {
                          const next = new Set(prev);
                          next.delete(value);
                          return next;
                        });
                      }}
                    >
                      <option value="">Выберите спикера…</option>
                      {speakers.map((speaker) => (
                        <option key={speaker.id} value={speaker.id}>
                          {speakerName(speaker)}
                        </option>
                      ))}
                    </select>
                    <div className="merge-sources">
                      {speakers
                        .filter((speaker) => speaker.id !== mergeTarget)
                        .map((speaker) => (
                          <label className="check" key={speaker.id}>
                            <input
                              type="checkbox"
                              checked={mergeSources.has(speaker.id)}
                              onChange={() => toggleMergeSource(speaker.id)}
                              disabled={!mergeTarget}
                            />
                            {speakerName(speaker)}
                          </label>
                        ))}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!canMerge}
                      onClick={() => setConfirmMerge(true)}
                    >
                      Объединить {mergeSources.size > 0 ? `(${mergeSources.size})` : ''}
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmMerge}
        title="Объединить спикеров?"
        message={
          <>
            Реплики выбранных спикеров ({mergeSources.size}) будут перенесены к{' '}
            <strong>{targetSpeaker ? speakerName(targetSpeaker) : 'выбранному спикеру'}</strong>.
            Исходные спикеры исчезнут из транскрипта.
          </>
        }
        confirmLabel="Объединить"
        busy={mergeMutation.isPending}
        onConfirm={() => mergeMutation.mutate()}
        onClose={() => setConfirmMerge(false)}
      />
    </div>
  );
}
