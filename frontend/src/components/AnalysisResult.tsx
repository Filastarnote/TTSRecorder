import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AnalysisKind } from '../types';
import { formatDuration, humanizeCode } from '../lib/format';
import { IconClock } from './icons';

const FIELD_LABELS: Record<string, string> = {
  summary: 'Кратко',
  text: 'Текст',
  content: 'Содержание',
  title: 'Заголовок',
  name: 'Название',
  topic: 'Тема',
  topics: 'Темы',
  themes: 'Темы',
  description: 'Описание',
  details: 'Детали',
  point: 'Тезис',
  key_points: 'Ключевые тезисы',
  decision: 'Решение',
  decisions: 'Решения',
  rationale: 'Обоснование',
  task: 'Задача',
  action: 'Действие',
  action_items: 'Задачи',
  tasks: 'Задачи',
  owner: 'Ответственный',
  assignee: 'Ответственный',
  responsible: 'Ответственный',
  due: 'Срок',
  due_date: 'Срок',
  deadline: 'Срок',
  priority: 'Приоритет',
  question: 'Вопрос',
  questions: 'Вопросы',
  answer: 'Ответ',
  context: 'Контекст',
  overview: 'Обзор',
  overall: 'Общая оценка',
  verdict: 'Вывод',
  strengths: 'Сильные стороны',
  weaknesses: 'Слабые стороны',
  risks: 'Риски',
  recommendations: 'Рекомендации',
  next_steps: 'Следующие шаги',
  participants: 'Участники',
  agenda: 'Повестка',
  sections: 'Разделы',
  structure: 'Структура',
  highlights: 'Главное',
  keywords: 'Ключевые слова',
  speaker: 'Спикер',
  speakers: 'Спикеры',
  sentiment: 'Тональность',
  start: 'Начало',
  end: 'Конец',
  start_sec: 'Начало',
  end_sec: 'Конец',
};

const SKIP_KEYS = new Set([
  'id',
  'kind',
  'status',
  'provider',
  'model',
  'transcript_id',
  'created_at',
  'updated_at',
  'input_tokens',
  'output_tokens',
]);

const TIME_KEYS = ['start_sec', 'start', 'from_sec', 'time_sec', 'timestamp', 'time', 'start_time'];
const END_KEYS = ['end_sec', 'end', 'to_sec', 'end_time'];
const PRIMARY_KEYS = [
  'title',
  'name',
  'topic',
  'question',
  'decision',
  'task',
  'action',
  'point',
  'item',
  'text',
  'summary',
  'description',
  'content',
  'value',
];
const SECONDARY_KEYS = [
  'description',
  'details',
  'summary',
  'text',
  'rationale',
  'context',
  'note',
  'explanation',
  'answer',
];

const OWNER_KEYS = ['owner', 'assignee', 'responsible', 'person', 'who'];
const DUE_KEYS = ['due', 'due_date', 'deadline', 'when', 'date', 'due_at'];
const PRIORITY_KEYS = ['priority', 'importance', 'urgency', 'severity'];
const TASK_KEYS = ['task', 'action', 'title', 'text', 'description', 'item', 'name'];

const KIND_KEYS: Record<AnalysisKind, string[]> = {
  short_summary: ['short_summary', 'summary', 'text', 'result'],
  detailed_summary: ['detailed_summary', 'summary', 'sections', 'text', 'content'],
  topics: ['topics', 'themes', 'items'],
  key_points: ['key_points', 'points', 'keypoints', 'items'],
  decisions: ['decisions', 'items'],
  action_items: ['action_items', 'actions', 'tasks', 'items'],
  questions: ['questions', 'items'],
  meeting_review: ['meeting_review', 'review', 'overall', 'sections'],
  structure: ['structure', 'sections', 'parts', 'items'],
};

function labelForKey(key: string): string {
  return FIELD_LABELS[key] ?? humanizeCode(key);
}

function asText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() ? value : null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const text = asText(obj[key]);
    if (text) return text;
  }
  return null;
}

function primaryText(item: unknown): string | null {
  const direct = asText(item);
  if (direct) return direct;
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    return pickString(item as Record<string, unknown>, PRIMARY_KEYS);
  }
  return null;
}

function secondaryText(item: unknown, primary: string | null): string | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const text = pickString(item as Record<string, unknown>, SECONDARY_KEYS);
  return text && text !== primary ? text : null;
}

function itemTime(item: unknown): { start: number | null; end: number | null } {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return { start: null, end: null };
  const obj = item as Record<string, unknown>;
  let start: number | null = null;
  for (const key of TIME_KEYS) {
    const value = asNumber(obj[key]);
    if (value !== null) {
      start = value;
      break;
    }
  }
  let end: number | null = null;
  for (const key of END_KEYS) {
    const value = asNumber(obj[key]);
    if (value !== null) {
      end = value;
      break;
    }
  }
  return { start, end };
}

function findArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    for (const candidate of Object.values(value as Record<string, unknown>)) {
      if (Array.isArray(candidate)) return candidate;
    }
  }
  return null;
}

function unwrapResult(kind: AnalysisKind, result: unknown): unknown {
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const obj = result as Record<string, unknown>;
    for (const key of KIND_KEYS[kind]) {
      if (obj[key] !== undefined && obj[key] !== null) return obj[key];
    }
  }
  return result;
}

function TimeLink({
  start,
  end,
  transcriptId,
}: {
  start: number;
  end: number | null;
  transcriptId: string;
}) {
  return (
    <Link
      className="time-link"
      to={`/transcript/${transcriptId}?t=${Math.max(0, Math.floor(start))}`}
      title="Открыть этот фрагмент в транскрипте"
    >
      <IconClock width={11} height={11} />
      {formatDuration(start)}
      {end !== null ? `–${formatDuration(end)}` : ''}
    </Link>
  );
}

function ObjectFields({ obj }: { obj: Record<string, unknown> }) {
  const entries = Object.entries(obj).filter(
    ([key, value]) => value !== null && value !== undefined && !SKIP_KEYS.has(key),
  );
  if (entries.length === 0) return null;
  return (
    <div className="kv-list">
      {entries.map(([key, value]) => (
        <div className="kv-row" key={key}>
          <div className="kv-key">{labelForKey(key)}</div>
          <div className="kv-value">{renderValue(value)}</div>
        </div>
      ))}
    </div>
  );
}

function renderValue(value: unknown, depth = 0): ReactNode {
  const text = asText(value);
  if (text !== null) return <p className="result-text">{text}</p>;
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    return (
      <ul className="result-bullets">
        {value.map((item, index) => (
          <li key={index}>
            <span className="result-bullet" aria-hidden="true" />
            <div className="result-bullet-body">{renderValue(item, depth + 1)}</div>
          </li>
        ))}
      </ul>
    );
  }
  if (value && typeof value === 'object') {
    if (depth > 2) return <span className="muted">…</span>;
    return <ObjectFields obj={value as Record<string, unknown>} />;
  }
  return null;
}

function SimpleList({ value, transcriptId }: { value: unknown; transcriptId: string }) {
  if (typeof value === 'string') return <p className="result-text">{value}</p>;
  const items = findArray(value) ?? (value ? [value] : []);
  if (items.length === 0) return <p className="muted text-sm">Нет данных.</p>;
  return (
    <ol className="result-numbered">
      {items.map((item, index) => {
        const primary = primaryText(item);
        const secondary = secondaryText(item, primary);
        const time = itemTime(item);
        return (
          <li key={index}>
            <span className="result-num">{index + 1}</span>
            <div className="result-item-body">
              <div className="result-item-top">
                <span>{primary ?? `Пункт ${index + 1}`}</span>
                {time.start !== null ? (
                  <TimeLink start={time.start} end={time.end} transcriptId={transcriptId} />
                ) : null}
              </div>
              {secondary ? <div className="result-item-sub">{secondary}</div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function SummaryView({ value, transcriptId }: { value: unknown; transcriptId: string }) {
  if (typeof value === 'string') return <p className="result-text result-lead">{value}</p>;
  if (Array.isArray(value)) return <SimpleList value={value} transcriptId={transcriptId} />;
  if (!value || typeof value !== 'object') return null;

  const obj = value as Record<string, unknown>;
  const lead = pickString(obj, ['summary', 'text', 'overview', 'content', 'verdict']);
  const sections = Array.isArray(obj.sections) ? obj.sections : null;
  const rest = Object.fromEntries(
    Object.entries(obj).filter(
      ([key]) => !['summary', 'text', 'overview', 'content', 'sections'].includes(key),
    ),
  );

  return (
    <div className="result-stack">
      {lead ? <p className="result-text result-lead">{lead}</p> : null}
      {sections?.map((section, index) => {
        if (typeof section === 'string') {
          return (
            <p className="result-text" key={index}>
              {section}
            </p>
          );
        }
        if (section && typeof section === 'object') {
          const sectionObj = section as Record<string, unknown>;
          const title = pickString(sectionObj, ['title', 'heading', 'name']);
          const sectionRest = Object.fromEntries(
            Object.entries(sectionObj).filter(
              ([key]) => !['title', 'heading', 'name'].includes(key),
            ),
          );
          return (
            <div className="result-subsection" key={index}>
              {title ? <div className="result-subtitle">{title}</div> : null}
              <ObjectFields obj={sectionRest} />
            </div>
          );
        }
        return null;
      })}
      {Object.keys(rest).length > 0 ? <ObjectFields obj={rest} /> : null}
    </div>
  );
}

function TopicsView({ value, transcriptId }: { value: unknown; transcriptId: string }) {
  if (typeof value === 'string') return <p className="result-text">{value}</p>;
  const items = findArray(value) ?? (value ? [value] : []);
  if (items.length === 0) return <p className="muted text-sm">Темы не выделены.</p>;
  return (
    <ul className="topic-list">
      {items.map((item, index) => {
        const primary = primaryText(item) ?? `Тема ${index + 1}`;
        const secondary = secondaryText(item, primary);
        const time = itemTime(item);
        let keywords: string[] = [];
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const raw = (item as Record<string, unknown>).keywords;
          if (Array.isArray(raw)) {
            keywords = raw.map((entry) => asText(entry)).filter((entry): entry is string => Boolean(entry));
          }
        }
        return (
          <li className="topic-item" key={index}>
            <div className="topic-head">
              <span className="topic-name">{primary}</span>
              {time.start !== null ? (
                <TimeLink start={time.start} end={time.end} transcriptId={transcriptId} />
              ) : null}
            </div>
            {secondary ? <div className="topic-desc">{secondary}</div> : null}
            {keywords.length > 0 ? (
              <div className="chip-row">
                {keywords.map((keyword) => (
                  <span className="soft-chip" key={keyword}>
                    {keyword}
                  </span>
                ))}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

interface ActionRow {
  task: string;
  owner: string | null;
  due: string | null;
  priority: string | null;
  time: { start: number | null; end: number | null };
}

function ActionItemsView({ value, transcriptId }: { value: unknown; transcriptId: string }) {
  if (typeof value === 'string') return <p className="result-text">{value}</p>;
  const items = findArray(value) ?? [];
  if (items.length === 0) return <p className="muted text-sm">Задачи не найдены.</p>;

  const rows: ActionRow[] = items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { task: asText(item) ?? '—', owner: null, due: null, priority: null, time: { start: null, end: null } };
    }
    const obj = item as Record<string, unknown>;
    return {
      task: pickString(obj, TASK_KEYS) ?? '—',
      owner: pickString(obj, OWNER_KEYS),
      due: pickString(obj, DUE_KEYS),
      priority: pickString(obj, PRIORITY_KEYS),
      time: itemTime(item),
    };
  });

  const showOwner = rows.some((row) => row.owner);
  const showDue = rows.some((row) => row.due);
  const showPriority = rows.some((row) => row.priority);

  return (
    <div className="table-scroll">
      <table className="action-table">
        <thead>
          <tr>
            <th>Задача</th>
            {showOwner ? <th>Ответственный</th> : null}
            {showDue ? <th>Срок</th> : null}
            {showPriority ? <th>Приоритет</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              <td>
                <div>{row.task}</div>
                {row.time.start !== null ? (
                  <TimeLink start={row.time.start} end={row.time.end} transcriptId={transcriptId} />
                ) : null}
              </td>
              {showOwner ? <td>{row.owner ?? '—'}</td> : null}
              {showDue ? <td>{row.due ?? '—'}</td> : null}
              {showPriority ? <td>{row.priority ?? '—'}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReviewView({ value }: { value: unknown }) {
  if (typeof value === 'string') return <p className="result-text result-lead">{value}</p>;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  const lead = pickString(obj, ['overall', 'verdict', 'summary', 'text', 'content']);
  const rest = Object.fromEntries(
    Object.entries(obj).filter(
      ([key]) => !['overall', 'verdict', 'summary', 'text', 'content'].includes(key),
    ),
  );
  return (
    <div className="result-stack">
      {lead ? <p className="result-text result-lead">{lead}</p> : null}
      <ObjectFields obj={rest} />
    </div>
  );
}

function StructureView({ value, transcriptId }: { value: unknown; transcriptId: string }) {
  if (typeof value === 'string') return <p className="result-text">{value}</p>;
  const items = findArray(value) ?? [];
  if (items.length === 0) {
    if (value && typeof value === 'object') return <ObjectFields obj={value as Record<string, unknown>} />;
    return <p className="muted text-sm">Структура не выделена.</p>;
  }
  return (
    <ol className="structure-list">
      {items.map((item, index) => {
        const primary = primaryText(item) ?? `Часть ${index + 1}`;
        const secondary = secondaryText(item, primary);
        const time = itemTime(item);
        return (
          <li key={index}>
            <span className="structure-marker">{index + 1}</span>
            <div className="structure-body">
              <div className="structure-head">
                <span>{primary}</span>
                {time.start !== null ? (
                  <TimeLink start={time.start} end={time.end} transcriptId={transcriptId} />
                ) : null}
              </div>
              {secondary ? <div className="structure-desc">{secondary}</div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function AnalysisResultView({
  kind,
  result,
  transcriptId,
}: {
  kind: AnalysisKind;
  result: unknown;
  transcriptId: string;
}) {
  const value = unwrapResult(kind, result);
  if (value === null || value === undefined) {
    return <p className="muted text-sm">Модель вернула пустой результат.</p>;
  }

  switch (kind) {
    case 'short_summary':
    case 'detailed_summary':
      return <SummaryView value={value} transcriptId={transcriptId} />;
    case 'topics':
      return <TopicsView value={value} transcriptId={transcriptId} />;
    case 'key_points':
    case 'decisions':
    case 'questions':
      return <SimpleList value={value} transcriptId={transcriptId} />;
    case 'action_items':
      return <ActionItemsView value={value} transcriptId={transcriptId} />;
    case 'meeting_review':
      return <ReviewView value={value} />;
    case 'structure':
      return <StructureView value={value} transcriptId={transcriptId} />;
    default:
      return <>{renderValue(value)}</>;
  }
}
