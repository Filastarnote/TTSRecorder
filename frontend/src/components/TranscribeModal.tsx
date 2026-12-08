import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ASR_MODEL, createJobs, DEFAULT_LANGUAGE } from '../api/jobs';
import { getErrorMessage } from '../api/client';
import type { FileOut, JobOut } from '../types';
import { Modal } from './Modal';
import { Toggle } from './Toggle';
import { useToast } from './Toast';
import { IconFileAudio } from './icons';

type SpeakerChoice = 'auto' | '2' | '3' | '4' | '5' | '6';

const SPEAKER_CHOICES: SpeakerChoice[] = ['auto', '2', '3', '4', '5', '6'];

export function TranscribeModal({
  file,
  onClose,
  onCreated,
}: {
  file: FileOut | null;
  onClose: () => void;
  onCreated?: (job: JobOut) => void;
}) {
  const [diarization, setDiarization] = useState(false);
  const [speakers, setSpeakers] = useState<SpeakerChoice>('auto');
  const toast = useToast();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: () => {
      if (!file) throw new Error('Файл не выбран');
      return createJobs({
        audio_file_ids: [file.id],
        options: {
          diarization,
          language: DEFAULT_LANGUAGE,
          num_speakers: diarization && speakers !== 'auto' ? Number(speakers) : null,
        },
      });
    },
    onSuccess: (jobs) => {
      const job = jobs[0];
      toast.success('Задача создана и поставлена в очередь', file?.original_name);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      if (job) onCreated?.(job);
      onClose();
    },
    onError: (error) => {
      toast.error(getErrorMessage(error), 'Не удалось создать задачу');
    },
  });

  if (!file) return null;

  return (
    <Modal
      open
      onClose={onClose}
      title="Транскрибировать файл"
      description={file.original_name}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={mutation.isPending}>
            Отмена
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending}
            data-autofocus
          >
            {mutation.isPending ? 'Создаём задачу…' : 'Запустить распознавание'}
          </button>
        </>
      }
    >
      <div className="transcribe-file">
        <span className="transcribe-file-icon">
          <IconFileAudio width={18} height={18} />
        </span>
        <div>
          <div className="transcribe-file-name truncate">{file.original_name}</div>
          <div className="muted text-sm">
            {file.extension?.toUpperCase()}
            {file.codec ? ` · ${file.codec}` : ''}
            {file.sample_rate ? ` · ${Math.round(file.sample_rate / 1000)} кГц` : ''}
          </div>
        </div>
      </div>

      <div className="form-row">
        <div className="form-row-text">
          <div className="form-label">Диаризация спикеров</div>
          <div className="form-hint">
            Разделяет реплики по голосам. Точнее для встреч и интервью, но обработка идёт дольше.
          </div>
        </div>
        <Toggle
          checked={diarization}
          onChange={setDiarization}
          label="Диаризация спикеров"
        />
      </div>

      <div className="form-row">
        <div className="form-row-text">
          <label className="form-label" htmlFor="speakers-count">
            Число спикеров
          </label>
          <div className="form-hint">Оставьте «Авто», если точное число неизвестно.</div>
        </div>
        <select
          id="speakers-count"
          className="select select-narrow"
          value={speakers}
          onChange={(event) => setSpeakers(event.target.value as SpeakerChoice)}
          disabled={!diarization}
        >
          {SPEAKER_CHOICES.map((choice) => (
            <option key={choice} value={choice}>
              {choice === 'auto' ? 'Авто' : choice}
            </option>
          ))}
        </select>
      </div>

      <div className="meta-grid">
        <div className="meta-cell">
          <span className="meta-label">Модель</span>
          <span className="meta-value mono">{ASR_MODEL}</span>
        </div>
        <div className="meta-cell">
          <span className="meta-label">Язык</span>
          <span className="meta-value">Русский · {DEFAULT_LANGUAGE}</span>
        </div>
      </div>

      <p className="form-note">
        Файл обрабатывается на сервере в очереди. Прогресс появится в разделе задач; после завершения
        откроется транскрипт.
      </p>
    </Modal>
  );
}
