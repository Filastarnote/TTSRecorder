import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getTranscript } from '../api/transcripts';
import { formatDateTime, formatNumber } from '../lib/format';
import { ErrorNotice } from './ErrorNotice';
import { Skeleton } from './Skeleton';
import { IconArrowLeft, IconSparkles } from './icons';

export function TranscriptPreview({ transcriptId }: { transcriptId: string }) {
  const transcriptQuery = useQuery({
    queryKey: ['transcript', transcriptId],
    queryFn: () => getTranscript(transcriptId),
  });

  if (transcriptQuery.isLoading) {
    return (
      <div className="preview-card">
        <Skeleton width={180} height={16} />
        <div style={{ height: 10 }} />
        <Skeleton width="100%" height={12} />
        <div style={{ height: 6 }} />
        <Skeleton width="92%" height={12} />
        <div style={{ height: 6 }} />
        <Skeleton width="64%" height={12} />
      </div>
    );
  }

  if (transcriptQuery.isError) {
    return (
      <ErrorNotice
        error={transcriptQuery.error}
        title="Транскрипт ещё недоступен"
        onRetry={() => void transcriptQuery.refetch()}
      />
    );
  }

  const transcript = transcriptQuery.data;
  if (!transcript) return null;

  return (
    <section className="preview-card" aria-labelledby="preview-title">
      <div className="preview-head">
        <div>
          <h2 className="preview-title" id="preview-title">
            Результат распознавания
          </h2>
          <div className="preview-meta">
            <span>{formatNumber(transcript.word_count)} слов</span>
            <span>{formatNumber(transcript.segment_count)} сегментов</span>
            <span>{transcript.model_name}</span>
            <span>{formatDateTime(transcript.created_at)}</span>
          </div>
        </div>
        <div className="preview-actions">
          <Link className="btn btn-sm" to={`/analysis/${transcript.id}`}>
            <IconSparkles width={14} height={14} />
            AI-анализ
          </Link>
          <Link className="btn btn-sm btn-primary" to={`/transcript/${transcript.id}`}>
            Открыть транскрипт
            <IconArrowLeft width={14} height={14} className="icon-flip" />
          </Link>
        </div>
      </div>

      {transcript.full_text.trim() ? (
        <div className="preview-text">{transcript.full_text}</div>
      ) : (
        <p className="muted text-sm">В записи не удалось распознать речь.</p>
      )}
    </section>
  );
}
