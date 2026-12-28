/**
 * Захват звука для записи: микрофон и, по желанию, звук вкладки браузера
 * (встреча, звонок, вебинар). Web Audio смешивает оба потока в один:
 * для «Диктовки» — MediaStream для MediaRecorder, для Live-протокола —
 * моно-блоки PCM через колбэк onAudioChunk.
 */

export type CaptureSourceKind = 'mic' | 'mic+tab';

export type AudioCaptureErrorCode =
  | 'unsupported'
  | 'share-cancelled'
  | 'share-no-audio'
  | 'share-failed'
  | 'mix-failed'
  | 'audio-failed'
  | 'mic-denied'
  | 'mic-missing'
  | 'mic-failed';

export class AudioCaptureError extends Error {
  readonly code: AudioCaptureErrorCode;

  constructor(code: AudioCaptureErrorCode, message: string) {
    super(message);
    this.name = 'AudioCaptureError';
    this.code = code;
  }
}

export interface AudioCapture {
  /** Поток для MediaRecorder: микрофон либо микс «микрофон + звук вкладки». В PCM-режиме не используется. */
  stream: MediaStream;
  source: CaptureSourceKind;
  analyser: AnalyserNode | null;
  /** Вызывается, когда пользователь остановил передачу звука вкладки. */
  onMeetingEnded(listener: () => void): void;
  /** Останавливает только звук вкладки; микрофон продолжает писаться. */
  stopMeetingAudio(): void;
  /** Останавливает все дорожки, отключает граф и закрывает AudioContext. */
  dispose(): void;
}

export interface StartAudioCaptureOptions {
  withMeetingAudio: boolean;
  /**
   * PCM-режим для Live-протокола: вместо MediaStream граф отдаёт моно-блоки
   * смешанного сигнала (микрофон + вкладка). Ресемплинг и отправку делает вызывающая сторона.
   */
  onAudioChunk?: (input: Float32Array, sampleRate: number) => void;
}

const MIC_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

export function isTabAudioSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
}

async function requestMeetingStream(): Promise<MediaStream> {
  if (!isTabAudioSupported()) {
    throw new AudioCaptureError(
      'unsupported',
      'Браузер не умеет записывать звук вкладки. Используйте актуальный Chrome или Edge.',
    );
  }

  let stream: MediaStream;
  try {
    // audio: true — Chrome предлагает «Поделиться звуком вкладки» для вкладок.
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch (caught) {
    if (
      caught instanceof DOMException &&
      (caught.name === 'NotAllowedError' || caught.name === 'AbortError' || caught.name === 'SecurityError')
    ) {
      throw new AudioCaptureError(
        'share-cancelled',
        'Запись отменена: вкладка не выбрана. Нажмите «Начать запись» и выберите вкладку встречи с галочкой «Поделиться звуком вкладки».',
      );
    }
    throw new AudioCaptureError(
      'share-failed',
      `Не удалось получить звук вкладки${caught instanceof Error && caught.message ? `: ${caught.message}` : '.'}`,
    );
  }

  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach((track) => track.stop());
    throw new AudioCaptureError(
      'share-no-audio',
      'В выбранной вкладке нет звука: при выборе вкладки включите «Поделиться звуком вкладки» и попробуйте снова.',
    );
  }

  // Видео не записываем и не анализируем — сразу освобождаем захват экрана.
  stream.getVideoTracks().forEach((track) => track.stop());
  return stream;
}

function mapMicError(caught: unknown): AudioCaptureError {
  if (caught instanceof DOMException) {
    if (caught.name === 'NotAllowedError' || caught.name === 'SecurityError') {
      return new AudioCaptureError(
        'mic-denied',
        'Доступ к микрофону запрещён. Разрешите его в настройках сайта и попробуйте снова.',
      );
    }
    if (caught.name === 'NotFoundError' || caught.name === 'DevicesNotFoundError') {
      return new AudioCaptureError('mic-missing', 'Микрофон не найден. Подключите устройство записи и повторите.');
    }
    return new AudioCaptureError('mic-failed', `Не удалось открыть микрофон: ${caught.message}`);
  }
  return new AudioCaptureError('mic-failed', 'Не удалось открыть микрофон. Проверьте разрешения браузера.');
}

export async function startAudioCapture({
  withMeetingAudio,
  onAudioChunk,
}: StartAudioCaptureOptions): Promise<AudioCapture> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new AudioCaptureError('unsupported', 'Браузер не поддерживает запись звука. Используйте актуальный Chrome или Edge.');
  }

  // getDisplayMedia требует жеста пользователя, поэтому вызываем его первым:
  // пока пользователь отвечает на запрос доступа к микрофону, жест успевает истечь.
  let meetingStream: MediaStream | null = null;
  if (withMeetingAudio) {
    meetingStream = await requestMeetingStream();
  }

  let micStream: MediaStream;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
  } catch (caught) {
    meetingStream?.getTracks().forEach((track) => track.stop());
    throw mapMicError(caught);
  }

  let context: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let recordStream: MediaStream = micStream;
  let meetingSource: MediaStreamAudioSourceNode | null = null;
  const graphNodes: AudioNode[] = [];

  try {
    const ctx = new AudioContext();
    context = ctx;
    await ctx.resume().catch(() => undefined);
    const ctxAnalyser = ctx.createAnalyser();
    ctxAnalyser.fftSize = 2048;
    ctxAnalyser.smoothingTimeConstant = 0.75;
    analyser = ctxAnalyser;

    const micSource = ctx.createMediaStreamSource(micStream);
    graphNodes.push(micSource);

    if (onAudioChunk) {
      // Live-протокол: микшируем источники и отдаём смешанный моно-сигнал в ScriptProcessor.
      const mixer = ctx.createGain();
      micSource.connect(mixer);
      graphNodes.push(mixer);
      if (meetingStream) {
        meetingSource = ctx.createMediaStreamSource(meetingStream);
        meetingSource.connect(mixer);
        graphNodes.push(meetingSource);
      }
      mixer.connect(ctxAnalyser);
      graphNodes.push(ctxAnalyser);

      const scriptProcessor = ctx.createScriptProcessor(4096, 1, 1);
      processor = scriptProcessor;
      scriptProcessor.onaudioprocess = (event) => {
        onAudioChunk(event.inputBuffer.getChannelData(0), ctx.sampleRate);
      };
      // Нулевой gain: процессор должен быть подключён к destination, но звук не дублируем в колонки.
      const sink = ctx.createGain();
      sink.gain.value = 0;
      mixer.connect(scriptProcessor);
      scriptProcessor.connect(sink);
      sink.connect(ctx.destination);
      graphNodes.push(scriptProcessor, sink);
    } else if (meetingStream) {
      const mixer = ctx.createGain();
      micSource.connect(mixer);
      meetingSource = ctx.createMediaStreamSource(meetingStream);
      meetingSource.connect(mixer);
      mixer.connect(ctxAnalyser);
      const destination = ctx.createMediaStreamDestination();
      mixer.connect(destination);
      graphNodes.push(mixer, meetingSource, ctxAnalyser, destination);
      recordStream = destination.stream;
    } else {
      micSource.connect(ctxAnalyser);
      graphNodes.push(ctxAnalyser);
    }
  } catch (caught) {
    if (processor) processor.onaudioprocess = null;
    graphNodes.forEach((node) => {
      try {
        node.disconnect();
      } catch {
        // уже отключён
      }
    });
    micStream.getTracks().forEach((track) => track.stop());
    meetingStream?.getTracks().forEach((track) => track.stop());
    if (context) void context.close().catch(() => undefined);
    if (onAudioChunk) {
      throw new AudioCaptureError(
        'audio-failed',
        `Не удалось запустить обработку звука${caught instanceof Error && caught.message ? `: ${caught.message}` : '.'}`,
      );
    }
    if (meetingStream) {
      throw new AudioCaptureError(
        'mix-failed',
        `Не удалось смешать звук микрофона и вкладки${caught instanceof Error && caught.message ? `: ${caught.message}` : '.'}`,
      );
    }
    // Без Web Audio остаётся запись чистого микрофона — это рабочий сценарий.
    return {
      stream: micStream,
      source: 'mic',
      analyser: null,
      onMeetingEnded: () => undefined,
      stopMeetingAudio: () => undefined,
      dispose: () => {
        micStream.getTracks().forEach((track) => track.stop());
      },
    };
  }

  let meetingEndedListener: (() => void) | null = null;
  let meetingTrack: MediaStreamTrack | null = meetingStream?.getAudioTracks()[0] ?? null;
  let meetingActive = Boolean(meetingStream);

  const handleMeetingEnded = () => {
    meetingActive = false;
    meetingTrack = null;
    meetingEndedListener?.();
  };
  meetingTrack?.addEventListener('ended', handleMeetingEnded);

  return {
    stream: recordStream,
    source: meetingActive ? 'mic+tab' : 'mic',
    analyser,
    onMeetingEnded(listener) {
      meetingEndedListener = listener;
    },
    stopMeetingAudio() {
      if (!meetingActive) return;
      meetingActive = false;
      meetingTrack?.removeEventListener('ended', handleMeetingEnded);
      meetingStream?.getTracks().forEach((track) => track.stop());
      try {
        meetingSource?.disconnect();
      } catch {
        // уже отключён
      }
      meetingTrack = null;
      meetingEndedListener?.();
    },
    dispose() {
      meetingTrack?.removeEventListener('ended', handleMeetingEnded);
      if (processor) processor.onaudioprocess = null;
      graphNodes.forEach((node) => {
        try {
          node.disconnect();
        } catch {
          // уже отключён
        }
      });
      micStream.getTracks().forEach((track) => track.stop());
      meetingStream?.getTracks().forEach((track) => track.stop());
      recordStream.getTracks().forEach((track) => track.stop());
      meetingEndedListener = null;
      if (context) void context.close().catch(() => undefined);
    },
  };
}

export function captureErrorMessage(caught: unknown): string {
  if (caught instanceof AudioCaptureError) return caught.message;
  if (caught instanceof DOMException && caught.message) {
    return `Не удалось начать запись: ${caught.message}`;
  }
  return 'Не удалось начать запись. Проверьте разрешения браузера.';
}
