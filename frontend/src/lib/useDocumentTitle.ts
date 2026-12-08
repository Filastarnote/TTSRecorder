import { useEffect } from 'react';

export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    const base = 'GigaAM';
    document.title = title ? `${title} · ${base}` : `${base} — распознавание русской речи`;
  }, [title]);
}
