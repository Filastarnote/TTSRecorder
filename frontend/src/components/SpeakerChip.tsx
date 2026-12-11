import type { CSSProperties } from 'react';
import type { SpeakerOut } from '../types';

export function speakerName(speaker: SpeakerOut): string {
  const custom = speaker.display_name?.trim();
  if (custom) return custom;
  return speaker.label || 'Спикер';
}

export function SpeakerChip({
  speaker,
  suffix,
}: {
  speaker: SpeakerOut | null | undefined;
  suffix?: string;
}) {
  if (!speaker) {
    return <span className="speaker-chip speaker-chip-empty">Без спикера</span>;
  }
  const color = speaker.color || '#1456f0';
  return (
    <span
      className={`speaker-chip${speaker.is_unknown ? ' speaker-chip-unknown' : ''}`}
      style={{ '--sp-color': color } as CSSProperties}
      title={speaker.is_unknown ? 'Спикер не определён уверенно' : speaker.label}
    >
      <span className="speaker-dot" />
      {speakerName(speaker)}
      {suffix ? <span className="speaker-suffix">{suffix}</span> : null}
    </span>
  );
}
