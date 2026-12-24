import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { uploadFile } from '../api/files';
import { createJobs, DEFAULT_LANGUAGE } from '../api/jobs';
import { getErrorMessage } from '../api/client';
import type { JobOut } from '../types';
import { formatBytes, formatElapsed } from '../lib/format';
import { downloadBlob } from '../lib/download';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import {
  captureErrorMessage,
  isTabAudioSupported,
  startAudioCapture,
  type AudioCapture,
  type CaptureSourceKind,
} from '../lib/audioCapture';
import { useToast } from '../components/Toast';
import { Toggle } from '../components/Toggle';
import { ProgressBar } from '../components/ProgressBar';
import { JobLiveCard } from '../components/JobLiveCard';
import { TranscriptPreview } from '../components/TranscriptPreview';
import { InlineError } from '../components/ErrorNotice';
import { IconAlert, IconDownload, IconInfo, IconMic, IconPause, IconPlay, IconStop } from '../components/icons';

type SpeakerChoice = 'auto' | '2' | '3' | '4' | '5' | '6';
type Phase = 'idle' | 'recording' | 'paused' | 'stopping' | 'review' | 'submitting' | 'job';

interface RecordingData {
  blob: Blob;
  url: string;
  fileName: string;
  mime: string;
  source: CaptureSourceKind;
}

const SPEAKER_CHOICES: SpeakerChoice[] = ['auto', '2', '3', '4', '5', '6'];

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
    'audio/mp4',
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
}

function extensionForMime(mime: string): string {
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4')) return 'm4a';
  return 'webm';
}

function mimeLabel(mime: string): string {
  if (mime.includes('ogg')) return 'OGG / Opus';
  if (mime.includes('mp4')) return 'M4A / AAC';
  return 'WebM / Opus';
}

function timestampForName(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
}

export function DictationPage() {
  useDocumentTitle('Диктовка');

  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState<RecordingData | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobInitial, setJobInitial] = useState<JobOut | undefined>(undefined);
  const [finishedJob, setFinishedJob] = useState<JobOut | null>(null);
  const [uploadedFileId, setUploadedFileId] = useState<string | null>(null);
  const [diarization, setDiarization] = useState(false);
  const [speakers, setSpeakers] = useState<SpeakerChoice>('auto');
  const [meetingAudio, setMeetingAudio] = useState(false);
  const [meetingActive, setMeetingActive] = useState(false);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const captureRef = useRef<AudioCapture | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const baseElapsedRef = useRef(0);
  const blobUrlRef = useRef<string | null>(null);

  const toast = useToast();
  const queryClient = useQueryClient();

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopDrawing = () => {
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
  };

  const cleanupStream = () => {
    captureRef.current?.dispose();
    captureRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    analyserRef.current = null;
    setMeetingActive(false);
  };

  const drawLoop = () => {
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

    const paused = recorderRef.current?.state === 'paused';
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
        const rounded = context as CanvasRenderingContext2D & {
          roundRect?: (rx: number, ry: number, rw: number, rh: number, radii: number) => void;
        };
        context.beginPath();
        if (typeof rounded.roundRect === 'function') {
          rounded.roundRect(x, y, barWidth, barHeight, barWidth / 2);
          context.fill();
        } else {
          context.fillRect(x, y, barWidth, barHeight);
        }
      }
    }

    rafRef.current = window.requestAnimationFrame(drawLoop);
  };

  const startDrawing = () => {
    stopDrawing();
    rafRef.current = window.requestAnimationFrame(drawLoop);
  };

  const finalizeRecording = () => {
    clearTimer();
    stopDrawing();
    const recorder = recorderRef.current;
    const mime = recorder?.mimeType || chunksRef.current[0]?.type || 'audio/webm';
    const blob = new Blob(chunksRef.current, { type: mime });
    const source = captureRef.current?.source ?? 'mic';
    chunksRef.current = [];
    cleanupStream();

    if (blob.size === 0) {
      setError('Запись получилась пустой: микрофон не передал данные. Попробуйте ещё раз.');
      setPhase('idle');
      return;
    }

    if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    const url = URL.createObjectURL(blob);
    blobUrlRef.current = url;
    const extension = extensionForMime(mime);
    setRecording({
      blob,
      url,
      fileName: `dictation-${timestampForName()}.${extension}`,
      mime,
      source,
    });
    setPhase('review');
  };

  const startTimer = () => {
    clearTimer();
    timerRef.current = window.setInterval(() => {
      const runningSince = startedAtRef.current;
      setElapsedMs(baseElapsedRef.current + (runningSince ? performance.now() - runningSince : 0));
    }, 100);
  };

  const startRecording = async () => {
    setError(null);
    setCaptureNotice(null);
    setUploadProgress(0);
    setFinishedJob(null);
    setJobId(null);
    setJobInitial(undefined);
    setUploadedFileId(null);

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Браузер не поддерживает запись с микрофона. Используйте актуальный Chrome, Edge или Safari.');
      return;
    }
    if (meetingAudio && !isTabAudioSupported()) {
      setError('Этот браузер не записывает звук вкладки. Используйте Chrome или Edge либо выключите «Звук встречи».');
      return;
    }

    try {
      const capture = await startAudioCapture({ withMeetingAudio: meetingAudio });
      captureRef.current = capture;
      streamRef.current = capture.stream;
      analyserRef.current = capture.analyser;
      setMeetingActive(capture.source === 'mic+tab');
      capture.onMeetingEnded(() => {
        setMeetingActive(false);
        setCaptureNotice(
          'Передача звука вкладки остановлена — записываем только микрофон. Остановите запись и начните заново, чтобы снова подключить звук встречи.',
        );
      });

      const mime = pickMimeType();
      const recorder = mime
        ? new MediaRecorder(capture.stream, { mimeType: mime, audioBitsPerSecond: 128000 })
        : new MediaRecorder(capture.stream);
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setError('Произошла ошибка записи. Проверьте доступ к микрофону и попробуйте снова.');
        clearTimer();
        stopDrawing();
        cleanupStream();
        setPhase('idle');
      };
      recorder.onstop = () => finalizeRecording();

      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
      setRecording(null);
      baseElapsedRef.current = 0;
      startedAtRef.current = performance.now();
      setElapsedMs(0);
      setPhase('recording');
      recorder.start(1000);
      startTimer();
      startDrawing();
    } catch (caught) {
      cleanupStream();
      setPhase('idle');
      setError(captureErrorMessage(caught));
    }
  };

  const pauseRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== 'recording') return;
    recorder.pause();
    if (startedAtRef.current) {
      baseElapsedRef.current += performance.now() - startedAtRef.current;
      startedAtRef.current = 0;
    }
    setElapsedMs(baseElapsedRef.current);
    clearTimer();
    setPhase('paused');
  };

  const resumeRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== 'paused') return;
    recorder.resume();
    startedAtRef.current = performance.now();
    startTimer();
    setPhase('recording');
  };

  const stopRecording = () => {
    if (startedAtRef.current) {
      baseElapsedRef.current += performance.now() - startedAtRef.current;
      startedAtRef.current = 0;
    }
    setElapsedMs(baseElapsedRef.current);
    clearTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      setPhase('stopping');
      recorder.stop();
    } else {
      setPhase('idle');
    }
  };

  const resetDictation = () => {
    if (phase === 'job' && !finishedJob) {
      toast.info(
        'Текущая задача продолжит выполняться на сервере. Прогресс и результат доступны в библиотеке.',
        'Новая запись',
      );
    }
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setRecording(null);
    setElapsedMs(0);
    setUploadProgress(0);
    setError(null);
    setCaptureNotice(null);
    setMeetingActive(false);
    setJobId(null);
    setJobInitial(undefined);
    setFinishedJob(null);
    setUploadedFileId(null);
    setPhase('idle');
    baseElapsedRef.current = 0;
    startedAtRef.current = 0;
  };

  const submitDictation = async () => {
    if (!recording || phase === 'submitting') return;
    setError(null);
    setUploadProgress(0);
    setPhase('submitting');
    try {
      let fileId = uploadedFileId;
      if (!fileId) {
        const file = new File([recording.blob], recording.fileName, {
          type: recording.mime || recording.blob.type || 'audio/webm',
        });
        const result = await uploadFile(file, setUploadProgress);
        const created = result.items[0];
        const duplicate =
          result.duplicates.find((entry) => entry.original_name === recording.fileName) ??
          result.duplicates[0];
        fileId = created?.id ?? duplicate?.existing_id ?? null;
        if (!fileId) {
          throw new Error('Сервер не вернул загруженный файл.');
        }
        if (!created && duplicate) {
          toast.info('Такая запись уже есть в библиотеке — используем существующий файл.');
        }
        setUploadedFileId(fileId);
        void queryClient.invalidateQueries({ queryKey: ['files'] });
      }

      const jobs = await createJobs({
        audio_file_ids: [fileId],
        options: {
          diarization,
          language: DEFAULT_LANGUAGE,
          num_speakers: diarization && speakers !== 'auto' ? Number(speakers) : null,
        },
      });
      const job = jobs[0];
      if (!job) throw new Error('Сервер не вернул задачу распознавания.');

      setJobId(job.id);
      setJobInitial(job);
      setPhase('job');
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      toast.success('Запись загружена, распознавание запущено');
    } catch (caught) {
      setPhase('review');
      const message = getErrorMessage(caught);
      setError(message);
      toast.error(message, 'Не удалось отправить запись');
    }
  };

  useEffect(() => {
    return () => {
      clearTimer();
      stopDrawing();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        try {
          recorder.stop();
        } catch {
          // already stopped
        }
      }
      cleanupStream();
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recordingStateLabel =
    phase === 'recording'
      ? meetingActive
        ? 'Идёт запись · микрофон + вкладка'
        : 'Идёт запись'
      : phase === 'paused'
        ? 'Пауза'
        : phase === 'stopping'
          ? 'Сохраняем запись…'
          : 'Готов к записи';

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <h1 className="page-title">Диктовка</h1>
          <p className="page-subtitle">
            Запись с микрофона в браузере; при необходимости можно добавить звук вкладки с созвоном,
            чтобы в запись попали собеседники. После остановки файл загрузится на сервер и будет
            распознан — результат откроется здесь же.
          </p>
        </div>
        <div className="page-actions">
          <Link className="btn" to="/upload">
            Загрузить файл
          </Link>
        </div>
      </header>

      <div className="dictation-grid">
        {phase === 'idle' || phase === 'recording' || phase === 'paused' || phase === 'stopping' ? (
          <section className="panel recorder-panel" aria-label="Запись с микрофона">
            <div className="rec-state">
              {phase === 'recording' ? <span className="rec-dot" /> : null}
              <span>{recordingStateLabel}</span>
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

            {error ? <InlineError error={new Error(error)} /> : null}

            <div className="rec-source">
              <div className="rec-source-text">
                <div className="form-label">Звук встречи</div>
                <div className="form-hint">
                  {phase === 'idle'
                    ? 'Микрофон пишет только вас. Включите, чтобы добавить звук вкладки с созвоном — в диалоге выбора отметьте «Поделиться звуком вкладки».'
                    : meetingActive
                      ? 'Пишем микрофон и звук вкладки.'
                      : 'Пишем только микрофон.'}
                </div>
              </div>
              <Toggle
                checked={meetingAudio}
                onChange={setMeetingAudio}
                label="Записывать звук вкладки"
                disabled={phase !== 'idle'}
              />
            </div>

            {captureNotice ? (
              <div className="notice notice-warning rec-notice" role="status">
                <span className="notice-icon">
                  <IconAlert width={16} height={16} />
                </span>
                <div className="notice-body">
                  <div className="notice-text">{captureNotice}</div>
                </div>
              </div>
            ) : null}

            <div className="rec-controls">
              {phase === 'idle' ? (
                <button
                  type="button"
                  className="rec-btn"
                  onClick={() => void startRecording()}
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
                    onClick={pauseRecording}
                    aria-label="Пауза"
                  >
                    <IconPause width={22} height={22} />
                  </button>
                  <button
                    type="button"
                    className="rec-btn rec-btn-stop"
                    onClick={stopRecording}
                    aria-label="Остановить запись"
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
                    onClick={resumeRecording}
                    aria-label="Продолжить запись"
                  >
                    <IconPlay width={24} height={24} />
                  </button>
                  <button
                    type="button"
                    className="rec-btn rec-btn-stop"
                    onClick={stopRecording}
                    aria-label="Остановить запись"
                  >
                    <IconStop width={22} height={22} />
                  </button>
                </>
              ) : null}
            </div>

            <div className="rec-hint">
              {phase === 'idle'
                ? 'Нажмите кнопку и разрешите доступ к микрофону. Запись идёт локально в браузере.'
                : phase === 'stopping'
                  ? 'Файл формируется…'
                  : 'Остановите запись, проверьте звук и отправьте на распознавание.'}
            </div>

            <p className="rec-honest">
              Это не потоковое распознавание: аудио загружается на сервер целиком и обрабатывается
              в очереди после остановки записи.
            </p>
          </section>
        ) : null}

        {(phase === 'review' || phase === 'submitting' || phase === 'job') && recording ? (
          <section className="panel review-panel" aria-label="Проверка записи">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">Запись готова</h2>
                <p className="panel-subtitle">
                  Прослушайте фрагмент, при необходимости измените параметры и отправьте на
                  распознавание.
                </p>
              </div>
              <span className="badge badge-neutral">
                {formatElapsed(elapsedMs)} · {formatBytes(recording.blob.size)}
              </span>
            </div>
            <div className="panel-body stack-sm">
              <audio className="review-audio" controls src={recording.url} preload="metadata" />

              <div className="review-facts">
                <span>{mimeLabel(recording.mime)}</span>
                <span>{recording.source === 'mic+tab' ? 'Микрофон + звук вкладки' : 'Микрофон'}</span>
                <span className="mono">{recording.fileName}</span>
              </div>

              <div className="review-options">
                <div className="upload-option">
                  <div>
                    <div className="form-label">Диаризация спикеров</div>
                    <div className="form-hint">Разделять реплики по голосам.</div>
                  </div>
                  <Toggle
                    checked={diarization}
                    onChange={setDiarization}
                    label="Диаризация спикеров"
                    disabled={phase !== 'review'}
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
                    disabled={!diarization || phase !== 'review'}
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

              {phase === 'submitting' ? (
                <div className="queue-progress">
                  <div className="queue-progress-label">
                    <span>Загрузка записи на сервер</span>
                    <span className="mono">{uploadProgress}%</span>
                  </div>
                  <ProgressBar value={uploadProgress} label="Прогресс загрузки записи" />
                </div>
              ) : null}

              {error ? <InlineError error={new Error(error)} /> : null}

              <div className="review-actions">
                <button
                  type="button"
                  className="btn"
                  onClick={resetDictation}
                  disabled={phase === 'submitting'}
                >
                  Перезаписать
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => downloadBlob(recording.blob, recording.fileName)}
                >
                  <IconDownload width={15} height={15} />
                  Скачать
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void submitDictation()}
                  disabled={phase !== 'review'}
                >
                  {phase === 'submitting'
                    ? 'Отправляем…'
                    : phase === 'job'
                      ? 'Распознавание запущено'
                      : 'Транскрибировать'}
                </button>
              </div>

              {phase === 'job' && jobId ? (
                <div className="review-job">
                  <JobLiveCard
                    jobId={jobId}
                    fileName={recording.fileName}
                    initial={jobInitial}
                    onFinished={(job) => setFinishedJob(job)}
                  />
                  {finishedJob?.transcript_id ? (
                    <TranscriptPreview transcriptId={finishedJob.transcript_id} />
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        <aside className="panel dictation-aside">
          <div className="panel-head">
            <h2 className="panel-title">Как это работает</h2>
          </div>
          <div className="panel-body">
            <ol className="steps">
              <li>
                <span className="step-num">1</span>
                <div>
                  <div className="step-title">Запись в браузере</div>
                  <div className="step-text">
                    MediaRecorder пишет звук локально, без отправки во время записи.
                  </div>
                </div>
              </li>
              <li>
                <span className="step-num">2</span>
                <div>
                  <div className="step-title">Загрузка файла</div>
                  <div className="step-text">
                    После остановки запись уходит на ваш сервер: {mimeLabel(pickMimeType())}.
                  </div>
                </div>
              </li>
              <li>
                <span className="step-num">3</span>
                <div>
                  <div className="step-title">Распознавание GigaAM-v3</div>
                  <div className="step-text">
                    Обработка идёт в очереди на сервере. Прогресс обновляется автоматически.
                  </div>
                </div>
              </li>
            </ol>
            <div className="aside-note">
              <IconInfo width={15} height={15} />
              <span>
                Для диаризации укажите число спикеров или оставьте «Авто». Чем длиннее запись, тем
                дольше обработка.
              </span>
            </div>
            <div className="aside-limit">
              Рекомендуемая длина одной записи — до 60 минут. Файл до 2 ГБ.
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
