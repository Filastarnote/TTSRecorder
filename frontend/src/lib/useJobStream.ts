import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getJob, jobEventsUrl } from '../api/jobs';
import type { JobEvent, JobOut } from '../types';

const TERMINAL_STATUSES = new Set(['done', 'succeeded', 'completed', 'failed', 'cancelled', 'canceled']);

export function isTerminalJobStatus(status: string | null | undefined): boolean {
  return Boolean(status && TERMINAL_STATUSES.has(status.toLowerCase()));
}

interface JobStreamState {
  job: JobOut | undefined;
  message: string | null;
  live: boolean;
  polling: boolean;
}

/**
 * Live job state: EventSource for instant updates, polling every 1.5s as a
 * fallback when SSE is unavailable or drops. Everything is closed on unmount.
 * `version` can be bumped to restart the stream after a retry on the same job.
 */
export function useJobStream(
  jobId: string | undefined,
  initial?: JobOut,
  version = 0,
): JobStreamState {
  const [job, setJob] = useState<JobOut | undefined>(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [polling, setPolling] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!jobId) return;
    let disposed = false;
    let source: EventSource | null = null;
    let pollTimer: number | null = null;
    let finished = false;
    let requestSeq = 0;

    setMessage(null);
    setLive(false);
    setPolling(false);

    const stopStream = () => {
      if (source) {
        source.close();
        source = null;
      }
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const refresh = async () => {
      if (disposed) return;
      const seq = ++requestSeq;
      try {
        const next = await getJob(jobId);
        if (disposed || seq !== requestSeq) return;
        setJob(next);
        if (isTerminalJobStatus(next.status)) {
          finished = true;
          stopStream();
          setLive(false);
          setPolling(false);
          void queryClient.invalidateQueries({ queryKey: ['jobs'] });
          void queryClient.invalidateQueries({ queryKey: ['files'] });
          if (next.transcript_id) {
            void queryClient.invalidateQueries({ queryKey: ['transcript', next.transcript_id] });
            void queryClient.invalidateQueries({ queryKey: ['segments', next.transcript_id] });
          }
        }
      } catch {
        // Transient network errors are ignored; polling will retry.
      }
    };

    const startPolling = () => {
      if (disposed || finished || pollTimer !== null) return;
      setPolling(true);
      setLive(false);
      void refresh();
      pollTimer = window.setInterval(() => void refresh(), 1500);
    };

    void refresh();

    try {
      source = new EventSource(jobEventsUrl(jobId));
      source.onopen = () => {
        if (disposed) return;
        setLive(true);
        setPolling(false);
        if (pollTimer !== null) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
      };
      source.onmessage = (event) => {
        if (disposed) return;
        let data: JobEvent;
        try {
          data = JSON.parse(event.data) as JobEvent;
        } catch {
          return;
        }
        setJob((prev) =>
          prev
            ? {
                ...prev,
                status: data.status ?? prev.status,
                stage: data.stage ?? prev.stage,
                progress: typeof data.progress === 'number' ? data.progress : prev.progress,
              }
            : prev,
        );
        if (data.message) setMessage(data.message);
        if (isTerminalJobStatus(data.status)) {
          // Stop SSE, then poll briefly until the full job record (with
          // transcript_id and timings) is persisted and fetched.
          stopStream();
          setLive(false);
          startPolling();
        }
      };
      source.onerror = () => {
        if (disposed || finished) return;
        if (source) {
          source.close();
          source = null;
        }
        startPolling();
      };
    } catch {
      startPolling();
    }

    return () => {
      disposed = true;
      stopStream();
    };
  }, [jobId, queryClient, version]);

  return { job, message, live, polling };
}
