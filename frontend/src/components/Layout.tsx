import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getHealthDeps } from '../api/health';
import {
  IconActivity,
  IconChevronRight,
  IconLibrary,
  IconMic,
  IconRecord,
  IconUpload,
  IconWaveform,
} from './icons';

const NAV = [
  { to: '/', label: 'Библиотека', icon: IconLibrary, end: true },
  { to: '/upload', label: 'Загрузка', icon: IconUpload, end: false },
  { to: '/dictation', label: 'Диктовка', icon: IconMic, end: false },
  { to: '/live', label: 'Live-протокол', icon: IconRecord, end: false },
  { to: '/system', label: 'Система', icon: IconActivity, end: false },
];

function HealthRow({
  label,
  reachable,
  detail,
  title,
}: {
  label: string;
  reachable: boolean | undefined;
  detail: string;
  title: string;
}) {
  const tone = reachable === true ? 'ok' : reachable === false ? 'bad' : 'unknown';
  return (
    <div className="health-row" title={title}>
      <span className={`status-dot status-dot-${tone}`} />
      <span className="health-name">{label}</span>
      <span className="health-detail">{detail}</span>
    </div>
  );
}

export function Layout() {
  const location = useLocation();
  const depsQuery = useQuery({
    queryKey: ['health', 'deps'],
    queryFn: getHealthDeps,
    refetchInterval: 20000,
    staleTime: 10000,
    retry: 1,
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  const deps = depsQuery.data;
  const asr = deps?.asr;
  const llm = deps?.llm;

  const asrDetail = asr?.reachable
    ? [asr.device, asr.model_name].filter(Boolean).join(' · ') || 'доступен'
    : asr?.reachable === false
      ? 'недоступен'
      : 'нет данных';

  const llmDetail = llm?.reachable
    ? [llm.provider, llm.model].filter(Boolean).join(' · ') || 'доступен'
    : llm?.reachable === false
      ? 'недоступен'
      : 'нет данных';

  return (
    <div className="shell">
      <aside className="sidebar">
        <Link to="/" className="brand" aria-label="GigaAM — в библиотеку">
          <span className="brand-mark">
            <IconWaveform width={19} height={19} />
          </span>
          <span className="brand-text">
            <span className="brand-name">GigaAM</span>
            <span className="brand-sub">речь → текст</span>
          </span>
        </Link>

        <nav className="nav" aria-label="Основная навигация">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
              >
                <Icon width={17} height={17} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-spacer" />

        <Link
          to="/system"
          className="health-card"
          aria-label="Статус сервисов: ASR и LLM"
          title={depsQuery.isError ? 'Сервис недоступен' : 'Подробнее о состоянии сервисов'}
        >
          <div className="health-card-title">
            <span>Сервисы</span>
            <IconChevronRight width={14} height={14} />
          </div>
          {depsQuery.isError ? (
            <div className="health-row health-row-error">
              <span className="status-dot status-dot-bad" />
              <span className="health-name">API</span>
              <span className="health-detail">недоступен</span>
            </div>
          ) : (
            <>
              <HealthRow
                label="ASR"
                reachable={asr?.reachable}
                detail={asrDetail}
                title={`ASR: ${asrDetail}${asr?.model_name ? `, модель ${asr.model_name}` : ''}`}
              />
              <HealthRow
                label="LLM"
                reachable={llm?.reachable}
                detail={llmDetail}
                title={
                  llm?.reachable === false && llm.error
                    ? `LLM недоступна: ${llm.error}`
                    : `LLM: ${llmDetail}`
                }
              />
            </>
          )}
        </Link>

        <div className="sidebar-foot">GigaAM-v3 · локальный контур</div>
      </aside>

      <div className="content">
        <main className="page">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
