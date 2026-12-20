// Thin API client. The operator identity (actor) is presentation state only;
// every label the server stores records it as provenance.
import { useCallback, useEffect, useState } from 'react';

export const actorKey = 'motion-lab-actor';
export const getActor = () => localStorage.getItem(actorKey) || 'human:developer';
export const setActor = (value: string) => localStorage.setItem(actorKey, value);

export class ApiError extends Error { constructor(public code: string, message: string, public details?: unknown) { super(message); } }

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actor: getActor(), ...(body as object) }),
  });
  const payload = await response.json().catch(() => ({ ok: false, error: { code: 'NETWORK', message: `Request failed (${response.status}).` } }));
  if (!payload.ok) throw new ApiError(payload.error?.code ?? 'ERROR', payload.error?.message ?? 'Request failed.', payload.error?.details);
  return payload.result as T;
}

/** Fetch on mount and whenever `deps` change; `reload` refetches. */
export function useApi<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try { setData(await api<T>(path)); setError(undefined); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, [path]);
  useEffect(() => { void reload(); }, [reload, ...deps]);
  return { data, error, loading, reload, setData };
}

/** Poll a background job (training/evaluation) until it finishes. */
export function useJob(onDone?: (job: any) => void) {
  const [job, setJob] = useState<any>();
  useEffect(() => {
    if (!job || job.status !== 'running') return;
    const timer = window.setTimeout(async () => {
      try {
        const next = await api(`/jobs/${job.id}`);
        setJob(next);
        if (next.status !== 'running') onDone?.(next);
      } catch { /* keep polling */ }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [job, onDone]);
  return [job, setJob] as const;
}

export const pct = (x: number | null | undefined) => x === null || x === undefined ? '—' : `${(x * 100).toFixed(1)}%`;
export const fmt = (x: unknown) => x === null || x === undefined || x === '' ? '—' : Array.isArray(x) ? x.join(', ') || '—' : String(x);
