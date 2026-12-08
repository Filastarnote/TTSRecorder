import { humanizeCode } from '../lib/format';

type Tone = 'accent' | 'success' | 'warning' | 'danger' | 'neutral';

interface StatusMeta {
  label: string;
  tone: Tone;
}

const STATUS_META: Record<string, StatusMeta> = {
  queued: { label: 'В очереди', tone: 'neutral' },
  pending: { label: 'Ожидает', tone: 'neutral' },
  created: { label: 'Создано', tone: 'neutral' },
  uploaded: { label: 'Загружен', tone: 'neutral' },
  ready: { label: 'Готов', tone: 'success' },
  running: { label: 'Обработка', tone: 'accent' },
  processing: { label: 'Обработка', tone: 'accent' },
  transcribing: { label: 'Распознавание', tone: 'accent' },
  done: { label: 'Готово', tone: 'success' },
  succeeded: { label: 'Готово', tone: 'success' },
  completed: { label: 'Готово', tone: 'success' },
  failed: { label: 'Ошибка', tone: 'danger' },
  error: { label: 'Ошибка', tone: 'danger' },
  cancelled: { label: 'Отменено', tone: 'neutral' },
  canceled: { label: 'Отменено', tone: 'neutral' },
  cancel_requested: { label: 'Отмена запрошена', tone: 'warning' },
};

export function statusMeta(status: string | null | undefined): StatusMeta {
  if (!status) return { label: 'Неизвестно', tone: 'neutral' };
  return STATUS_META[status.toLowerCase()] ?? { label: humanizeCode(status), tone: 'neutral' };
}

export function StatusBadge({
  status,
  label,
  tone,
}: {
  status: string | null | undefined;
  label?: string;
  tone?: Tone;
}) {
  const meta = statusMeta(status);
  return (
    <span className={`badge badge-${tone ?? meta.tone}`}>
      <span className="badge-dot" />
      {label ?? meta.label}
    </span>
  );
}

const STAGE_LABELS: Record<string, string> = {
  queued: 'Ожидает в очереди',
  pending: 'Ожидает',
  preparing: 'Подготовка',
  preprocess: 'Подготовка',
  preprocessing: 'Подготовка',
  normalizing: 'Нормализация звука',
  loading: 'Загрузка модели',
  diarization: 'Диаризация',
  diarizing: 'Диаризация',
  transcribing: 'Распознавание',
  asr: 'Распознавание',
  inference: 'Распознавание',
  decoding: 'Распознавание',
  aligning: 'Выравнивание',
  alignment: 'Выравнивание',
  segmenting: 'Сегментация',
  postprocessing: 'Сборка результата',
  saving: 'Сохранение',
  finalizing: 'Сборка результата',
  done: 'Готово',
  completed: 'Готово',
  failed: 'Ошибка',
  cancelled: 'Отменено',
  canceled: 'Отменено',
};

export function stageLabel(stage: string | null | undefined): string {
  if (!stage) return '—';
  return STAGE_LABELS[stage.toLowerCase()] ?? humanizeCode(stage);
}

export function ToneDot({ tone }: { tone: Tone }) {
  return <span className={`status-dot status-dot-${tone}`} />;
}
