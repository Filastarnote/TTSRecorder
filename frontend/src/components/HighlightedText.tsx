import type { ReactNode } from 'react';

/** Safely highlights all case-insensitive occurrences of `query` in `text`. */
export function HighlightedText({ text, query }: { text: string; query: string }) {
  const needle = query.trim();
  if (!needle) return <>{text}</>;

  const haystack = text.toLowerCase();
  const target = needle.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let key = 0;

  while (cursor <= text.length) {
    const index = haystack.indexOf(target, cursor);
    if (index === -1) break;
    if (index > cursor) parts.push(text.slice(cursor, index));
    parts.push(<mark key={key++}>{text.slice(index, index + needle.length)}</mark>);
    cursor = index + needle.length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));

  return <>{parts.length > 0 ? parts : text}</>;
}
