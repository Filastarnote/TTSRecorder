interface SkeletonProps {
  width?: string | number;
  height?: string | number;
  radius?: number;
  className?: string;
}

export function Skeleton({ width = '100%', height = 14, radius = 5, className }: SkeletonProps) {
  return (
    <span
      className={`skeleton${className ? ` ${className}` : ''}`}
      style={{ width, height, borderRadius: radius }}
      aria-hidden="true"
    />
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="skeleton-rows" aria-busy="true" aria-label="Загрузка">
      {Array.from({ length: rows }, (_, index) => (
        <div className="skeleton-row" key={index}>
          <Skeleton width={34} height={34} radius={8} />
          <div className="skeleton-row-body">
            <Skeleton width={`${52 + ((index * 13) % 30)}%`} height={13} />
            <Skeleton width={`${28 + ((index * 7) % 20)}%`} height={11} />
          </div>
          <Skeleton width={84} height={26} radius={7} />
        </div>
      ))}
    </div>
  );
}
