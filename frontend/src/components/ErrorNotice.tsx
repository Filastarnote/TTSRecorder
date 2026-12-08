import { getErrorCode, getErrorMessage, isNetworkError } from '../api/client';
import { IconAlert, IconRefresh } from './icons';

export function ErrorNotice({
  error,
  title = 'Не удалось загрузить данные',
  hint,
  onRetry,
}: {
  error: unknown;
  title?: string;
  hint?: string;
  onRetry?: () => void;
}) {
  const message = getErrorMessage(error);
  const code = getErrorCode(error);
  return (
    <div className="error-notice" role="alert">
      <div className="error-notice-icon">
        <IconAlert width={18} height={18} />
      </div>
      <div className="error-notice-body">
        <div className="error-notice-title">{title}</div>
        <div className="error-notice-message">{message}</div>
        {code ? <span className="code-chip">{code}</span> : null}
        {isNetworkError(error) || hint ? (
          <p className="error-notice-hint">
            {hint ?? 'Проверьте, что бэкенд и ASR-сервис запущены, затем повторите запрос.'}
          </p>
        ) : null}
      </div>
      {onRetry ? (
        <button type="button" className="btn btn-sm" onClick={onRetry}>
          <IconRefresh width={14} height={14} />
          Повторить
        </button>
      ) : null}
    </div>
  );
}

export function InlineError({ error, hint }: { error: unknown; hint?: string }) {
  const code = getErrorCode(error);
  return (
    <div className="inline-error">
      <div className="inline-error-main">
        <IconAlert width={15} height={15} />
        <span>{getErrorMessage(error)}</span>
        {code ? <span className="code-chip">{code}</span> : null}
      </div>
      {hint ? <div className="inline-error-hint">{hint}</div> : null}
    </div>
  );
}
