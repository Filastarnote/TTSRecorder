import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { getHealth, getHealthDeps } from '../api/health';
import type { HealthDepsOut } from '../types';
import { formatDateTime, formatDuration, formatNumber, humanizeCode } from '../lib/format';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { ErrorNotice } from '../components/ErrorNotice';
import { Skeleton } from '../components/Skeleton';
import { IconActivity, IconInfo, IconRefresh } from '../components/icons';

function toneFor(reachable: boolean | undefined): string {
  return reachable === true ? 'success' : reachable === false ? 'danger' : 'neutral';
}

function labelFor(reachable: boolean | undefined): string {
  return reachable === true ? 'Доступен' : reachable === false ? 'Недоступен' : 'Нет данных';
}

function primitiveExtras(
  source: Record<string, unknown>,
  known: string[],
): Array<[string, string]> {
  const extras: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(source)) {
    if (known.includes(key)) continue;
    if (value === null || value === undefined) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      extras.push([key, String(value)]);
    }
  }
  return extras;
}

function DefRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="def-row">
      <span className="def-label">{label}</span>
      <span className="def-value">{children}</span>
    </div>
  );
}

export function SystemPage() {
  useDocumentTitle('Система');

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: getHealth,
    refetchInterval: 15000,
    staleTime: 8000,
    retry: 1,
  });

  const depsQuery = useQuery({
    queryKey: ['health', 'deps'],
    queryFn: getHealthDeps,
    refetchInterval: 20000,
    staleTime: 10000,
    retry: 1,
  });

  const health = healthQuery.data;
  const deps: HealthDepsOut | undefined = depsQuery.data;

  const serviceOk = health ? /^(ok|healthy|up|ready)$/i.test(health.status) : undefined;
  const asrExtras = deps ? primitiveExtras(deps.asr, ['reachable', 'device', 'model_name']) : [];
  const llmExtras = deps ? primitiveExtras(deps.llm, ['reachable', 'provider', 'model', 'error']) : [];
  const diarizerExtras = deps
    ? primitiveExtras(deps.diarizer, ['models_present'])
    : [];

  const refreshing = healthQuery.isFetching || depsQuery.isFetching;

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <h1 className="page-title">Система</h1>
          <p className="page-subtitle">
            Состояние ASR-сервиса, языковой модели и базы данных. Статусы обновляются автоматически.
          </p>
        </div>
        <div className="page-actions">
          <span className="muted text-sm">
            {healthQuery.dataUpdatedAt
              ? `проверено ${formatDateTime(new Date(healthQuery.dataUpdatedAt).toISOString())}`
              : '—'}
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void healthQuery.refetch();
              void depsQuery.refetch();
            }}
            disabled={refreshing}
          >
            <IconRefresh width={15} height={15} />
            {refreshing ? 'Обновляем…' : 'Обновить'}
          </button>
        </div>
      </header>

      {healthQuery.isError ? (
        <ErrorNotice
          error={healthQuery.error}
          title="Сервис не отвечает"
          hint="Проверьте, что backend запущен и доступен через прокси /api."
          onRetry={() => void healthQuery.refetch()}
        />
      ) : null}

      <div className="system-grid">
        <section className="panel">
          <div className="panel-head">
            <div className="panel-title-row">
              <span className="analysis-icon">
                <IconActivity width={17} height={17} />
              </span>
              <h2 className="panel-title">Сервис</h2>
            </div>
            {health ? (
              <span className={`badge badge-${serviceOk ? 'success' : 'warning'}`}>
                <span className="badge-dot" />
                {serviceOk ? 'Работает' : humanizeCode(health.status)}
              </span>
            ) : null}
          </div>
          <div className="panel-body">
            {healthQuery.isLoading ? (
              <div className="stack-sm">
                <Skeleton height={16} />
                <Skeleton height={16} width="70%" />
              </div>
            ) : health ? (
              <div className="def-list">
                <DefRow label="Версия">{health.version || '—'}</DefRow>
                <DefRow label="Аптайм">{formatDuration(health.uptime_sec)}</DefRow>
                <DefRow label="База данных">
                  <span className={`badge badge-${/ok|up|ready|connected/i.test(health.db) ? 'success' : 'warning'}`}>
                    {/ok|up|ready|connected/i.test(health.db) ? 'Подключена' : humanizeCode(health.db)}
                  </span>
                </DefRow>
                <DefRow label="API">/api/v1</DefRow>
              </div>
            ) : (
              <p className="muted text-sm">Нет данных.</p>
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">ASR · GigaAM-v3</h2>
            {deps ? (
              <span className={`badge badge-${toneFor(deps.asr.reachable)}`}>
                <span className="badge-dot" />
                {labelFor(deps.asr.reachable)}
              </span>
            ) : null}
          </div>
          <div className="panel-body">
            {depsQuery.isLoading ? (
              <div className="stack-sm">
                <Skeleton height={16} />
                <Skeleton height={16} width="70%" />
              </div>
            ) : depsQuery.isError ? (
              <p className="muted text-sm">Статус ASR недоступен.</p>
            ) : deps ? (
              <div className="def-list">
                <DefRow label="Устройство">
                  <span className="mono">{deps.asr.device ?? '—'}</span>
                </DefRow>
                <DefRow label="Модель">
                  <span className="mono">{deps.asr.model_name ?? '—'}</span>
                </DefRow>
                {asrExtras.map(([key, value]) => (
                  <DefRow key={key} label={humanizeCode(key)}>
                    <span className="mono">{value}</span>
                  </DefRow>
                ))}
              </div>
            ) : null}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">LLM · анализ</h2>
            {deps ? (
              <span className={`badge badge-${toneFor(deps.llm.reachable)}`}>
                <span className="badge-dot" />
                {labelFor(deps.llm.reachable)}
              </span>
            ) : null}
          </div>
          <div className="panel-body">
            {depsQuery.isLoading ? (
              <div className="stack-sm">
                <Skeleton height={16} />
                <Skeleton height={16} width="70%" />
              </div>
            ) : depsQuery.isError ? (
              <p className="muted text-sm">Статус LLM недоступен.</p>
            ) : deps ? (
              <div className="def-list">
                <DefRow label="Провайдер">{deps.llm.provider ?? '—'}</DefRow>
                <DefRow label="Модель">
                  <span className="mono">{deps.llm.model ?? '—'}</span>
                </DefRow>
                {deps.llm.error ? (
                  <div className="inline-error">
                    <div className="inline-error-main">{deps.llm.error}</div>
                    <div className="inline-error-hint">
                      Проверьте адрес API, ключ и доступность провайдера в конфигурации бэкенда.
                    </div>
                  </div>
                ) : null}
                {llmExtras.map(([key, value]) => (
                  <DefRow key={key} label={humanizeCode(key)}>
                    <span className="mono">{value}</span>
                  </DefRow>
                ))}
              </div>
            ) : null}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Диаризация</h2>
            {deps ? (
              <span
                className={`badge badge-${deps.diarizer.models_present ? 'success' : 'warning'}`}
              >
                <span className="badge-dot" />
                {deps.diarizer.models_present ? 'Модели загружены' : 'Модели отсутствуют'}
              </span>
            ) : null}
          </div>
          <div className="panel-body">
            {depsQuery.isLoading ? (
              <Skeleton height={16} />
            ) : deps ? (
              <div className="def-list">
                <DefRow label="Модели">
                  {deps.diarizer.models_present ? 'доступны' : 'не найдены'}
                </DefRow>
                {diarizerExtras.map(([key, value]) => (
                  <DefRow key={key} label={humanizeCode(key)}>
                    <span className="mono">{value}</span>
                  </DefRow>
                ))}
              </div>
            ) : (
              <p className="muted text-sm">Нет данных.</p>
            )}
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <div className="panel-title-row">
            <span className="analysis-icon">
              <IconInfo width={17} height={17} />
            </span>
            <h2 className="panel-title">Как устроен доступ к API</h2>
          </div>
        </div>
        <div className="panel-body">
          <p className="text-sm muted">
            Фронтенд обращается только к <span className="mono">/api/v1</span>. Токен не хранится в
            браузере: в production nginx добавляет заголовок{' '}
            <span className="mono">Authorization: Bearer …</span> к проксируемым запросам, а в
            development — Vite proxy из переменной окружения <span className="mono">API_TOKEN</span>.
          </p>
          <p className="text-sm muted" style={{ marginTop: 8 }}>
            Здесь же отображается состояние очереди ASR и LLM. Если анализ не запускается,
            проверьте блок LLM выше и логи бэкенда.
          </p>
        </div>
      </section>

      <p className="footnote">
        Все данные остаются в локальном контуре. Аудио и транскрипты не отправляются во внешние
        сервисы, кроме настроенного вами LLM-провайдера.
        {health ? ` Версия API: ${health.version}.` : ''}
        {deps ? ` Аптайм: ${formatNumber(health?.uptime_sec)} с.` : ''}
      </p>
    </div>
  );
}
