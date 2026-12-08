import { IconChevronLeft, IconChevronRight } from './icons';

export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  return (
    <div className="pager">
      <span className="pager-info">
        {from}–{to} из {total}
      </span>
      <div className="pager-controls">
        <button
          type="button"
          className="icon-btn btn"
          onClick={() => onPage(page - 1)}
          disabled={page <= 0}
          aria-label="Предыдущая страница"
        >
          <IconChevronLeft width={16} height={16} />
        </button>
        <span className="pager-page">
          {page + 1} / {pageCount}
        </span>
        <button
          type="button"
          className="icon-btn btn"
          onClick={() => onPage(page + 1)}
          disabled={page >= pageCount - 1}
          aria-label="Следующая страница"
        >
          <IconChevronRight width={16} height={16} />
        </button>
      </div>
    </div>
  );
}
