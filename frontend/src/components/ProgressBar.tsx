export function ProgressBar({
  value,
  indeterminate = false,
  label,
}: {
  value: number;
  indeterminate?: boolean;
  label?: string;
}) {
  return (
    <div
      className="progress"
      role="progressbar"
      aria-label={label ?? 'Прогресс'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(value)}
    >
      <div
        className={`progress-bar${indeterminate ? ' is-indeterminate' : ''}`}
        style={indeterminate ? undefined : { width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}
