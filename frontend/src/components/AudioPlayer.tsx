import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { formatDuration } from '../lib/format';
import { IconPause, IconPlay } from './icons';

export interface AudioPlayerHandle {
  seek: (seconds: number, autoplay?: boolean) => void;
}

interface AudioPlayerProps {
  src: string;
  startAt?: number | null;
  onTimeUpdate?: (time: number) => void;
  onPlayingChange?: (playing: boolean) => void;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

export const AudioPlayer = forwardRef<AudioPlayerHandle, AudioPlayerProps>(function AudioPlayer(
  { src, startAt, onTimeUpdate, onPlayingChange },
  ref,
) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const pendingSeek = useRef<number | null>(startAt ?? null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [rate, setRate] = useState(1);
  const [failed, setFailed] = useState(false);

  const applyPending = () => {
    const audio = audioRef.current;
    if (!audio || pendingSeek.current === null) return;
    const limit = Number.isFinite(audio.duration) ? audio.duration : pendingSeek.current;
    audio.currentTime = Math.max(0, Math.min(pendingSeek.current, limit));
    pendingSeek.current = null;
  };

  useImperativeHandle(
    ref,
    () => ({
      seek(seconds: number, autoplay = true) {
        const audio = audioRef.current;
        if (!audio || !Number.isFinite(seconds)) return;
        if (audio.readyState >= 1) {
          const limit = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : seconds;
          audio.currentTime = Math.max(0, Math.min(seconds, limit));
          setCurrent(audio.currentTime);
        } else {
          pendingSeek.current = seconds;
        }
        if (autoplay) {
          void audio.play().catch((error: unknown) => {
            if (
              error instanceof DOMException &&
              (error.name === 'AbortError' || error.name === 'NotAllowedError')
            ) {
              return;
            }
            setFailed(true);
          });
        }
      },
    }),
    [],
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.playbackRate = rate;
  }, [rate]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch((error: unknown) => {
        if (
          error instanceof DOMException &&
          (error.name === 'AbortError' || error.name === 'NotAllowedError')
        ) {
          return;
        }
        setFailed(true);
      });
    } else {
      audio.pause();
    }
  };

  const percent = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;

  return (
    <div className="player">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (!audio) return;
          setFailed(false);
          setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
          audio.playbackRate = rate;
          applyPending();
        }}
        onDurationChange={() => {
          const audio = audioRef.current;
          if (audio) setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
        }}
        onTimeUpdate={() => {
          const audio = audioRef.current;
          if (!audio) return;
          setCurrent(audio.currentTime);
          onTimeUpdate?.(audio.currentTime);
        }}
        onPlay={() => {
          setPlaying(true);
          onPlayingChange?.(true);
        }}
        onPause={() => {
          setPlaying(false);
          onPlayingChange?.(false);
        }}
        onEnded={() => {
          setPlaying(false);
          onPlayingChange?.(false);
        }}
        onError={() => setFailed(true)}
      />

      <button
        type="button"
        className="player-toggle"
        onClick={toggle}
        aria-label={playing ? 'Пауза' : 'Воспроизвести'}
      >
        {playing ? <IconPause width={18} height={18} /> : <IconPlay width={18} height={18} />}
      </button>

      <div className="player-track">
        <input
          type="range"
          className="range"
          min={0}
          max={duration || 0}
          step={0.1}
          value={Math.min(current, duration || 0)}
          onChange={(event) => {
            const value = Number(event.target.value);
            const audio = audioRef.current;
            if (audio) {
              audio.currentTime = value;
              setCurrent(value);
            }
          }}
          style={{ '--range-progress': `${percent}%` } as CSSProperties}
          aria-label="Позиция воспроизведения"
          disabled={duration === 0}
        />
        <div className="player-time mono">
          <span>{formatDuration(current)}</span>
          <span className="player-time-sep">/</span>
          <span>{formatDuration(duration)}</span>
        </div>
      </div>

      <label className="player-speed">
        <span className="sr-only">Скорость воспроизведения</span>
        <select
          className="select select-compact"
          value={rate}
          onChange={(event) => setRate(Number(event.target.value))}
        >
          {SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed}×
            </option>
          ))}
        </select>
      </label>

      {failed ? (
        <span className="player-error" role="alert">
          Аудио недоступно
        </span>
      ) : null}
    </div>
  );
});
