import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  createLiveSession,
  deleteLiveSession,
  finalizeLiveSession,
  getLiveSession,
  listLiveSessions,
  liveStreamUrl,
} from '../api/live';
import { getErrorMessage } from '../api/client';
import type { JobOut, LiveSegmentOut, LiveSessionOut, LiveStreamEvent } from '../types';
import { formatElapsed } from '../lib/format';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import {
  AudioCaptureError,
  captureErrorMessage,
  isTabAudioSupported,
  startAudioCapture,
  type AudioCapture,
} from '../lib/audioCapture';
import { useToast } from '../components/Toast';
import { Toggle } from '../components/Toggle';
import { JobLiveCard } from '../components/JobLiveCard';
import { TranscriptPreview } from '../components/TranscriptPreview';
import { InlineError } from '../components/ErrorNotice';
import {
  IconAlert,
  IconClipboard,
  IconInfo,
  IconMic,
  IconPause,
  IconPlay,
  IconStop,
} from '../components/icons';

type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'finalizing' | 'job';

type SpeakerChoice = 'auto' | '2' | '3' | '4' | '5' | '6';

const SPEAKER_CHOICES: SpeakerChoice[] = ['auto', '2', '3', '4', '5', '6'];
const TARGET_RATE = 16000;
const SAMPLES_PER_FRAME = TARGET_RATE; // 1 с PCM = 16000 сэмплов Int16
const VAD_SPEECH_RMS = 0.012;
const VAD_SILENCE_RMS = 0.004;
const PAUSE_AFTER_SILENCE_SEC = 1.2;
const SILENCE_FINALIZE_SEC = 600; // ~10 мин тишины → авто-финализация
const RECONNECT_BUFFER_SEC = 120;
const DRAFT_LINES = 2; // последние строки помечаем черновиком

function toInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const value = Math.max(-1, Math.min(1, input[i]));
    out[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return out;
}

function resampleTo16k(input: Float32Array, fromRate: number): Int16Array {
  if (fromRate === TARGET_RATE) return toInt16(input);
  const ratio = fromRate / TARGET_RATE;
  const outLen = Math.floor(input.length / ratio);
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx];
    const s1 = input[Math.min(idx + 1, input.length - 1)];
    const value = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return out;
}

function lineTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function LiveSessionPage() {
  useDocumentTitle('Live-протокол');

  const [phase, setPhase] = useState<Phase>('idle');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [segments, setSegments] = useState<LiveSegmentOut[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [wsState, setWsState] = useState<'open' | 'connecting' | 'closed'>('closed');
  const [degraded, setDegraded] = useState(false);
  const [limitReached, setLimitReached] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [diarization, setDiarization] = useState(true);
  const [speakers, setSpeakers] = useState<SpeakerChoice>('auto');
  const [meetingAudio, setMeetingAudio] = useState(true);
  const [meetingActive, setMeetingActive] = useState(false);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  const [pendingSession, setPendingSession] = useState<LiveSessionOut | null>(null);
  const [finalizedJob, setFinalizedJob] = useState<JobOut | null>(null);
  const [finalizeInfo, setFinalizeInfo] = useState<{ jobId: string; durationSec: number } | null>(
    null,
  );

  const toast = useToast();
  const queryClient = useQueryClient();

  const wsRef = useRef<WebSocket | null>(null);
  const intentionalCloseRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const captureGateRef = useRef(false); // false = пауза, кадры не отправляются
  const pendingSamplesRef = useRef<number[]>([]);
  const pendingFramesRef = useRef<ArrayBuffer[]>([]); // кадры на время обрыва WS
  const speechStateRef = useRef({
    active: false,
    silenceAccum: 0,
    pauseSent: false,
    lastSpeechAt: 0,
  });
  const captureRef = useRef<AudioCapture | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const baseElapsedRef = useRef(0);
  const segmentsRef = useRef<LiveSegmentOut[]>([]);
  const phaseRef = useRef<Phase>('idle');
  const sessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  // ---- таймер ----
  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = useCallback(() => {
    clearTimer();
    timerRef.current = window.setInterval(() => {
      const runningSince = startedAtRef.current;
      setElapsedMs(baseElapsedRef.current + (runningSince ? performance.now() - runningSince : 0));
    }, 100);
  }, [clearTimer]);

  const pauseTimer = useCallback(() => {
    if (startedAtRef.current) {
      baseElapsedRef.current += performance.now() - startedAtRef.current;
      startedAtRef.current = 0;
    }
    setElapsedMs(baseElapsedRef.current);
    clearTimer();
  }, [clearTimer]);

  // ---- визуализация ----
  const stopDrawing = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas && context) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, []);

  const drawLoop = useCallback(() => {
    const canvas = canvasRef.current;
    const analyser = analyserRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const pixelWidth = Math.floor(width * dpr);
    const pixelHeight = Math.floor(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    const paused = !captureGateRef.current;
    context.strokeStyle = paused ? 'rgba(133, 146, 166, 0.28)' : 'rgba(91, 141, 239, 0.28)';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(0, height / 2);
    context.lineTo(width, height / 2);
    context.stroke();

    if (analyser) {
      const buffer = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(buffer);
      const barCount = Math.max(24, Math.min(110, Math.floor(width / 7)));
      const step = Math.max(1, Math.floor(buffer.length / barCount));
      const slot = width / barCount;
      const barWidth = Math.max(2, slot - 3);
      context.fillStyle = paused ? 'rgba(133, 146, 166, 0.5)' : '#1456f0';
      for (let index = 0; index < barCount; index += 1) {
        let peak = 0;
        for (let offset = 0; offset < step; offset += 1) {
          const sample = Math.abs(buffer[index * step + offset] - 128) / 128;
          if (sample > peak) peak = sample;
        }
        const amplitude = Math.max(0.03, Math.pow(peak, 0.75));
        const barHeight = Math.max(2, amplitude * height * 0.82);
        const x = index * slot + (slot - barWidth) / 2;
        const y = (height - barHeight) / 2;
        context.beginPath();
        if (typeof context.roundRect === 'function') {
          context.roundRect(x, y, barWidth, barHeight, barWidth / 2);
          context.fill();
        } else {
          context.fillRect(x, y, barWidth, barHeight);
        }
      }
    }

    rafRef.current = window.requestAnimationFrame(drawLoop);
  }, []);

  // ---- WebSocket ----
  const sendControl = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const flushPendingFrames = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const frames = pendingFramesRef.current;
    pendingFramesRef.current = [];
    for (const frame of frames) {
      if (ws.readyState === WebSocket.OPEN) ws.send(frame);
      else break;
    }
  }, []);

  const connectStream = useCallback(
    (id: string) => {
      intentionalCloseRef.current = false;
      setWsState('connecting');
      const ws = new WebSocket(liveStreamUrl(id));
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptsRef.current = 0;
        setWsState('open');
        setDegraded(false);
        flushPendingFrames();
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        let payload: LiveStreamEvent;
        try {
          payload = JSON.parse(event.data) as LiveStreamEvent;
        } catch {
          return;
        }
        switch (payload.type) {
          case 'segment':
            setSegments((prev) => [
              ...prev,
              {
                idx: payload.idx,
                start_sec: payload.start_sec,
                end_sec: payload.end_sec,
                text: payload.text,
                is_draft: true,
              },
            ]);
            setDegraded(false);
            break;
          case 'degraded':
            setDegraded(true);
            break;
          case 'recovered':
            setDegraded(false);
            break;
          case 'limit_reached':
            setLimitReached(true);
            break;
          default:
            break;
        }
      };

      ws.onclose = (event) => {
        setWsState('closed');
        if (intentionalCloseRef.current) return;
        if (phaseRef.current !== 'recording' && phaseRef.current !== 'paused') return;
        // авто-переподключение с экспоненциальной задержкой
        const attempt = reconnectAttemptsRef.current + 1;
        reconnectAttemptsRef.current = attempt;
        if (attempt > 10) {
          setError('Не удалось переподключиться к серверу. Аудио продолжает копиться на сервере — после переподключения страницу можно обновить.');
          return;
        }
        const delay = Math.min(10000, 1000 * 2 ** (attempt - 1));
        reconnectTimerRef.current = window.setTimeout(() => {
          if (phaseRef.current === 'recording' || phaseRef.current === 'paused') {
            connectStream(id);
          }
        }, delay);
        void event;
      };

      ws.onerror = () => {
        // детали придёт в onclose
      };
    },
    [flushPendingFrames],
  );

  const closeStream = useCallback(() => {
    intentionalCloseRef.current = true;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      try {
        ws.close();
      } catch {
        // уже закрыт
      }
    }
  }, []);

  // ---- отправка PCM ----
  const sendPcmFrame = useCallback(
    (frame: Int16Array) => {
      if (!captureGateRef.current) return; // пауза
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(frame.buffer.slice(0));
      } else {
        const frames = pendingFramesRef.current;
        frames.push(frame.buffer.slice(0));
        const maxFrames = RECONNECT_BUFFER_SEC; // 1 кадр = 1 с
        if (frames.length > maxFrames) frames.splice(0, frames.length - maxFrames);
      }
    },
    [],
  );

  const handleAudioChunk = useCallback(
    (input: Float32Array, inputRate: number) => {
      const samples = resampleTo16k(input, inputRate);
      if (samples.length === 0) return;

      // VAD по RMS кадра
      let sum = 0;
      for (let i = 0; i < samples.length; i += 1) {
        const value = samples[i] / 32768;
        sum += value * value;
      }
      const rms = Math.sqrt(sum / samples.length);
      const nowSec = performance.now() / 1000;
      const state = speechStateRef.current;
      if (rms > VAD_SPEECH_RMS) {
        state.active = true;
        state.silenceAccum = 0;
        state.pauseSent = false;
        state.lastSpeechAt = nowSec;
      } else if (rms < VAD_SILENCE_RMS) {
        state.silenceAccum += samples.length / TARGET_RATE;
        if (state.active && state.silenceAccum >= PAUSE_AFTER_SILENCE_SEC && !state.pauseSent) {
          state.pauseSent = true;
          sendControl({ type: 'pause' });
        }
      }

      const pending = pendingSamplesRef.current;
      for (let i = 0; i < samples.length; i += 1) pending.push(samples[i]);
      while (pending.length >= SAMPLES_PER_FRAME) {
        sendPcmFrame(new Int16Array(pending.splice(0, SAMPLES_PER_FRAME)));
      }
    },
    [sendControl, sendPcmFrame],
  );

  // ---- захват звука (микрофон + опционально вкладка) ----
  const cleanupCapture = useCallback(() => {
    captureRef.current?.dispose();
    captureRef.current = null;
    analyserRef.current = null;
    setMeetingActive(false);
    stopDrawing();
  }, [stopDrawing]);

  const startCapture = useCallback(async () => {
    if (meetingAudio && !isTabAudioSupported()) {
      throw new AudioCaptureError(
        'unsupported',
        'Этот браузер не записывает звук вкладки. Используйте Chrome или Edge либо выключите «Звук встречи».',
      );
    }
    const capture = await startAudioCapture({
      withMeetingAudio: meetingAudio,
      onAudioChunk: handleAudioChunk,
    });
    captureRef.current = capture;
    analyserRef.current = capture.analyser;
    setMeetingActive(capture.source === 'mic+tab');
    capture.onMeetingEnded(() => {
      setMeetingActive(false);
      setCaptureNotice(
        'Передача звука вкладки остановлена — продолжаем записывать только микрофон. Чтобы снова подключить звук встречи, завершите сессию и начните новую.',
      );
    });
    rafRef.current = window.requestAnimationFrame(drawLoop);
  }, [drawLoop, handleAudioChunk, meetingAudio]);

  // ---- действия ----
  const startSession = async () => {
    setError(null);
    setCaptureNotice(null);
    setSegments([]);
    setDegraded(false);
    setLimitReached(false);
    setFinalizedJob(null);
    setFinalizeInfo(null);
    setPhase('starting');
    captureGateRef.current = false;
    try {
      // Захват — первым, пока жив пользовательский жест: getDisplayMedia для звука вкладки
      // требует свежего действия пользователя, а createLiveSession — сетевой запрос.
      await startCapture();
      const session = await createLiveSession({
        title: `Протокол ${new Date().toLocaleString('ru-RU', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })}`,
        diarization,
        num_speakers: diarization && speakers !== 'auto' ? Number(speakers) : null,
      });
      setSessionId(session.id);
      sessionIdRef.current = session.id;
      captureGateRef.current = true;
      pendingSamplesRef.current = [];
      pendingFramesRef.current = [];
      speechStateRef.current = {
        active: false,
        silenceAccum: 0,
        pauseSent: false,
        lastSpeechAt: performance.now() / 1000,
      };
      baseElapsedRef.current = 0;
      startedAtRef.current = performance.now();
      setElapsedMs(0);
      startTimer();
      connectStream(session.id);
      setPhase('recording');
    } catch (caught) {
      cleanupCapture();
      setPhase('idle');
      if (caught instanceof AudioCaptureError || caught instanceof DOMException) {
        setError(captureErrorMessage(caught));
      } else {
        setError(getErrorMessage(caught));
      }
    }
  };

  const pauseSession = () => {
    if (phase !== 'recording') return;
    captureGateRef.current = false;
    sendControl({ type: 'pause' });
    pauseTimer();
    setPhase('paused');
  };

  const resumeSession = () => {
    if (phase !== 'paused') return;
    captureGateRef.current = true;
    speechStateRef.current.lastSpeechAt = performance.now() / 1000;
    startedAtRef.current = performance.now();
    startTimer();
    setPhase('recording');
  };

  const finishSession = async () => {
    const id = sessionIdRef.current;
    if (!id || phase !== 'recording') return;
    pauseTimer();
    captureGateRef.current = false;
    setPhase('finalizing');
    closeStream();
    cleanupCapture();
    try {
      const result = await finalizeLiveSession(id);
      setFinalizeInfo({ jobId: result.job_id ?? '', durationSec: result.duration_sec });
      setPhase('job');
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['files'] });
      toast.success('Сессия отправлена на полную обработку со спикерами');
    } catch (caught) {
      const message = getErrorMessage(caught);
      setError(message);
      toast.error(message, 'Не удалось финализировать сессию');
      setPhase('idle');
    }
  };

  const discardSession = async () => {
    const id = sessionIdRef.current;
    if (!id) return;
    captureGateRef.current = false;
    closeStream();
    cleanupCapture();
    clearTimer();
    try {
      await deleteLiveSession(id);
    } catch {
      // сессия могла уже исчезнуть
    }
    resetToIdle();
  };

  const resetToIdle = () => {
    setSessionId(null);
    sessionIdRef.current = null;
    setSegments([]);
    segmentsRef.current = [];
    setError(null);
    setCaptureNotice(null);
    setMeetingActive(false);
    setDegraded(false);
    setLimitReached(false);
    setElapsedMs(0);
    setFinalizedJob(null);
    setFinalizeInfo(null);
    pendingSamplesRef.current = [];
    pendingFramesRef.current = [];
    baseElapsedRef.current = 0;
    startedAtRef.current = 0;
    setPhase('idle');
  };

  const copyAll = async () => {
    const text = segmentsRef.current.map((segment) => segment.text).join('\n');
    if (!text) {
      toast.info('Текста пока нет');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Текст протокола скопирован');
    } catch {
      toast.error('Браузер запретил доступ к буферу обмена');
    }
  };

  // активная незавершённая сессия (переживает перезагрузку страницы)
  useEffect(() => {
    let cancelled = false;
    listLiveSessions(10)
      .then((items) => {
        if (cancelled) return;
        const active = items.find((item) => item.status === 'recording');
        if (active) setPendingSession(active);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [phase]);

  const resumePendingSession = async (session: LiveSessionOut) => {
    setError(null);
    setCaptureNotice(null);
    setPhase('starting');
    captureGateRef.current = false;
    try {
      // Сначала захват — пока жив жест пользователя (getDisplayMedia для вкладки).
      await startCapture();
      const detail = await getLiveSession(session.id);
      setSessionId(session.id);
      sessionIdRef.current = session.id;
      setSegments(detail.segments);
      captureGateRef.current = true;
      // таймер continuing от нуля: серверная длительность — из БД
      baseElapsedRef.current = 0;
      startedAtRef.current = performance.now();
      setElapsedMs(0);
      startTimer();
      connectStream(session.id);
      setPendingSession(null);
      setPhase('recording');
      toast.info('Сессия возобновлена — записи продолжаются', session.title);
    } catch (caught) {
      cleanupCapture();
      setPhase('idle');
      if (caught instanceof AudioCaptureError || caught instanceof DOMException) {
        setError(captureErrorMessage(caught));
      } else {
        setError(getErrorMessage(caught));
      }
    }
  };

  const finalizePendingSession = async (session: LiveSessionOut) => {
    try {
      const result = await finalizeLiveSession(session.id);
      setSessionId(session.id);
      setFinalizeInfo({ jobId: result.job_id ?? '', durationSec: result.duration_sec });
      setPhase('job');
      setPendingSession(null);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    } catch (caught) {
      toast.error(getErrorMessage(caught), 'Не удалось финализировать сессию');
    }
  };

  const discardPendingSession = async (session: LiveSessionOut) => {
    try {
      await deleteLiveSession(session.id);
      setPendingSession(null);
      toast.info('Сессия удалена');
    } catch (caught) {
      toast.error(getErrorMessage(caught), 'Не удалось удалить сессию');
    }
  };

  // авто-финализация после ~10 минут тишины
  useEffect(() => {
    if (phase !== 'recording') return;
    const interval = window.setInterval(() => {
      const state = speechStateRef.current;
      const silenceSec = performance.now() / 1000 - state.lastSpeechAt;
      if (silenceSec > SILENCE_FINALIZE_SEC) {
        toast.info('Тишина дольше 10 минут — сессия автоматически отправляется на обработку.');
        void finishSession();
      }
    }, 5000);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // лимит 2 ч
  useEffect(() => {
    if (limitReached && phase === 'recording') {
      toast.info('Достигнут лимит сессии (2 часа) — завершаем запись.');
      void finishSession();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [limitReached]);

  useEffect(() => {
    return () => {
      clearTimer();
      closeStream();
      cleanupCapture();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recordingActive = phase === 'recording' || phase === 'paused';
  const stateLabel =
    phase === 'recording'
      ? wsState === 'open'
        ? meetingActive
          ? 'Идёт запись · микрофон + вкладка'
          : 'Идёт запись'
        : 'Переподключение…'
      : phase === 'paused'
        ? 'Пауза'
        : phase === 'starting'
          ? 'Запуск…'
          : phase === 'finalizing'
            ? 'Финализация…'
            : 'Готов к записи';

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <h1 className="page-title">Live-протокол</h1>
          <p className="page-subtitle">
            Запись с микрофона — при желании вместе со звуком вкладки с созвоном — с
            почти-онлайн распознаванием: текст появляется с задержкой 1–3 с. После завершения вся
            сессия обрабатывается целиком — со спикерами и таймкодами.
          </p>
        </div>
        <div className="page-actions">
          <Link className="btn" to="/dictation">
            Диктовка
          </Link>
        </div>
      </header>

      {pendingSession && !recordingActive && phase !== 'finalizing' && phase !== 'job' ? (
        <section className="panel" aria-label="Незавершённая сессия">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Есть незавершённая сессия</h2>
              <p className="panel-subtitle">{pendingSession.title}</p>
            </div>
          </div>
          <div className="panel-body review-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void resumePendingSession(pendingSession)}
            >
              Продолжить запись
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void finalizePendingSession(pendingSession)}
            >
              Завершить и обработать
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void discardPendingSession(pendingSession)}
            >
              Удалить
            </button>
          </div>
        </section>
      ) : null}

      <div className="dictation-grid">
        {phase !== 'job' ? (
          <section className="panel recorder-panel" aria-label="Запись live-протокола">
            <div className="rec-state">
              {phase === 'recording' ? <span className="rec-dot" /> : null}
              <span>{stateLabel}</span>
              {wsState !== 'open' && recordingActive ? (
                <span className="badge badge-neutral">WS: {wsState === 'connecting' ? 'подключение' : 'обрыв'}</span>
              ) : null}
            </div>

            <div className="rec-timer mono" aria-live="off">
              {formatElapsed(elapsedMs)}
            </div>

            <canvas
              ref={canvasRef}
              className={`waveform${phase === 'paused' ? ' is-paused' : ''}`}
              height={120}
              aria-hidden="true"
            />

            {degraded ? (
              <div className="live-banner live-banner-warn" role="status">
                <IconAlert width={15} height={15} />
                <span>
                  Распознавание временно недоступно — запись продолжается, аудио сохраняется на
                  сервере.
                </span>
              </div>
            ) : null}

            {captureNotice ? (
              <div className="live-banner live-banner-warn" role="status">
                <IconAlert width={15} height={15} />
                <span>{captureNotice}</span>
              </div>
            ) : null}

            {error ? <InlineError error={new Error(error)} /> : null}

            <div className="rec-controls">
              {phase === 'idle' ? (
                <button
                  type="button"
                  className="rec-btn"
                  onClick={() => void startSession()}
                  aria-label="Начать запись"
                >
                  <IconMic width={26} height={26} />
                </button>
              ) : null}

              {phase === 'recording' ? (
                <>
                  <button
                    type="button"
                    className="rec-btn rec-btn-secondary"
                    onClick={pauseSession}
                    aria-label="Пауза"
                  >
                    <IconPause width={22} height={22} />
                  </button>
                  <button
                    type="button"
                    className="rec-btn rec-btn-stop"
                    onClick={() => void finishSession()}
                    aria-label="Завершить сессию"
                  >
                    <IconStop width={22} height={22} />
                  </button>
                </>
              ) : null}

              {phase === 'paused' ? (
                <>
                  <button
                    type="button"
                    className="rec-btn"
                    onClick={resumeSession}
                    aria-label="Продолжить запись"
                  >
                    <IconPlay width={24} height={24} />
                  </button>
                  <button
                    type="button"
                    className="rec-btn rec-btn-stop"
                    onClick={() => void finishSession()}
                    aria-label="Завершить сессию"
                  >
                    <IconStop width={22} height={22} />
                  </button>
                </>
              ) : null}

              {phase === 'finalizing' ? (
                <div className="rec-hint">Собираем аудио и отправляем на полную обработку…</div>
              ) : null}
            </div>

            <div className="rec-controls rec-controls-secondary">
              {recordingActive ? (
                <button type="button" className="btn" onClick={() => void copyAll()}>
                  <IconClipboard width={15} height={15} />
                  Копировать текст
                </button>
              ) : null}
              {recordingActive ? (
                <button type="button" className="btn" onClick={() => void discardSession()}>
                  Отменить сессию
                </button>
              ) : null}
            </div>

            {phase === 'idle' ? (
              <div className="review-options">
                <div className="upload-option">
                  <div>
                    <div className="form-label">Звук встречи</div>
                    <div className="form-hint">
                      Записывать звук вкладки с созвоном и микшировать с микрофоном. В диалоге
                      выбора отметьте «Поделиться звуком вкладки». Выключите, если пишете только
                      себя.
                    </div>
                  </div>
                  <Toggle
                    checked={meetingAudio}
                    onChange={setMeetingAudio}
                    label="Записывать звук вкладки"
                  />
                </div>
                <div className="upload-option">
                  <div>
                    <div className="form-label">Диаризация спикеров</div>
                    <div className="form-hint">Проставить спикеров при финализации.</div>
                  </div>
                  <Toggle
                    checked={diarization}
                    onChange={setDiarization}
                    label="Диаризация спикеров"
                  />
                </div>
                <div className="upload-option">
                  <div>
                    <div className="form-label">Число спикеров</div>
                    <div className="form-hint">Если известно, укажите точное значение.</div>
                  </div>
                  <select
                    className="select select-narrow"
                    value={speakers}
                    onChange={(event) => setSpeakers(event.target.value as SpeakerChoice)}
                    disabled={!diarization}
                    aria-label="Число спикеров"
                  >
                    {SPEAKER_CHOICES.map((choice) => (
                      <option key={choice} value={choice}>
                        {choice === 'auto' ? 'Авто' : choice}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}

            <div className="rec-hint">
              {phase === 'idle'
                ? meetingAudio
                  ? 'Нажмите кнопку, разрешите доступ к микрофону и выберите вкладку с созвоном (с галочкой «Поделиться звуком вкладки»). Текст будет появляться почти в реальном времени.'
                  : 'Нажмите кнопку и разрешите доступ к микрофону. Текст будет появляться почти в реальном времени.'
                : 'Сессия продлится до кнопки «Завершить» либо до 10 минут тишины. Лимит — 2 часа.'}
            </div>
          </section>
        ) : null}

        {phase !== 'job' || segments.length > 0 ? (
          <section className="panel live-panel" aria-label="Черновик протокола">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">Черновик протокола</h2>
                <p className="panel-subtitle">
                  Строки с задержкой 1–3 с; последние {DRAFT_LINES} помечены как черновик и могут
                  уточниться после полной обработки.
                </p>
              </div>
              {segments.length > 0 ? (
                <span className="badge badge-neutral">{segments.length} строк</span>
              ) : null}
            </div>
            <div className="panel-body">
              {segments.length === 0 ? (
                <div className="live-empty">
                  <IconInfo width={16} height={16} />
                  <span>Текст появится, как только вы начнёте говорить.</span>
                </div>
              ) : (
                <div className="live-segments">
                  {segments.map((segment, index) => (
                    <div
                      className="live-line"
                      key={segment.idx}
                      data-draft={index >= segments.length - DRAFT_LINES ? 'true' : undefined}
                    >
                      <span className="live-line-time mono">{lineTime(segment.start_sec)}</span>
                      <span className="live-line-text">{segment.text}</span>
                      {index >= segments.length - DRAFT_LINES ? (
                        <span className="badge badge-neutral live-line-badge">черновик</span>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        ) : null}
      </div>

      {phase === 'job' && finalizeInfo?.jobId ? (
        <section className="panel review-panel" aria-label="Обработка сессии">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Полная обработка сессии</h2>
              <p className="panel-subtitle">
                Аудио ({formatElapsed(finalizeInfo.durationSec * 1000)}) прогоняется через
                пайплайн: сегментация
                {diarization ? ', диаризация спикеров' : ''}, выравнивание.
              </p>
            </div>
          </div>
          <div className="panel-body stack-sm">
            <JobLiveCard
              jobId={finalizeInfo.jobId}
              fileName="live-протокол"
              onFinished={(job) => setFinalizedJob(job)}
            />
            {finalizedJob?.transcript_id ? (
              <>
                <div className="review-actions">
                  <Link className="btn btn-primary" to={`/transcript/${finalizedJob.transcript_id}`}>
                    Открыть транскрипт
                  </Link>
                  <button type="button" className="btn" onClick={resetToIdle}>
                    Новая сессия
                  </button>
                </div>
                <TranscriptPreview transcriptId={finalizedJob.transcript_id} />
              </>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}