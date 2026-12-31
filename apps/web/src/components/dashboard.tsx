'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { api, ApiError, isSessionOver } from '@/api/client';
import type { Session } from '@/api/types';
import { chime } from '@/lib/sound';
import { type CairoTime, cairoTime } from '@/lib/time';

const EVERY_MS = 3000;

interface Dashboard {
  session: Session;
  /** Changes when anything in the clinic copy changes */
  revision: number;
  openEmergencies: string[];
  /** The API's clock, moved on by this page */
  nowMs: number;
  now: CairoTime;
  stale: boolean;
  /** Ask for changes at once, after saving something */
  refresh: () => void;
  setSession: (session: Session) => void;
  endSession: () => void;
  reportLoad: (key: string, ok: boolean) => void;
}

const Context = createContext<Dashboard | null>(null);

export function useDashboard(): Dashboard {
  const value = useContext(Context);
  if (!value) throw new Error('useDashboard needs DashboardProvider');
  return value;
}

type Phase = 'loading' | 'ready' | 'none' | 'offline';

export function DashboardProvider({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback: (phase: Exclude<Phase, 'ready'>) => ReactNode;
}) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [session, setSessionState] = useState<Session | null>(null);
  const [updates, setUpdates] = useState<{ revision: number; openEmergencies: string[] } | null>(null);
  const [pollFailed, setPollFailed] = useState(false);
  const [failedLoads, setFailedLoads] = useState<ReadonlySet<string>>(new Set());
  const [nowMs, setNowMs] = useState(0);
  const [clock, setClock] = useState({ server: 0, mark: 0 });
  const heard = useRef(new Set<string>());
  const [asked, setAsked] = useState(0);

  const setSession = useCallback((next: Session) => {
    const server = Date.parse(next.now);
    setClock({ server, mark: performance.now() });
    setNowMs(server);
    setSessionState(next);
  }, []);
  const endSession = useCallback(() => setPhase('none'), []);

  const over = phase === 'none';
  useEffect(() => {
    if (over) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let run = 0;

    const poll = async (withSession: boolean) => {
      clearTimeout(timer);
      if (document.hidden) return;
      const mine = ++run;
      const started = performance.now();
      try {
        // The session holds the API's clock, which a sleeping computer would lose.
        const [found, next] = await Promise.all([withSession ? api.session() : null, api.updates()]);
        if (mine !== run) return;
        if (found) setSession(found);
        withSession = false;
        setUpdates((old) =>
          old?.revision === next.revision && old.openEmergencies.join() === next.openEmergencies.join() ? old : next,
        );
        const unheard = next.openEmergencies.filter((id) => !heard.current.has(id));
        unheard.forEach((id) => heard.current.add(id));
        if (unheard.length > 0) chime();
        setPollFailed(false);
        setPhase('ready');
      } catch (error) {
        if (mine !== run) return;
        if (isSessionOver(error)) return endSession();
        setPollFailed(true);
        setPhase((old) => (old === 'loading' ? 'offline' : old));
      }
      // Counted from the start, so that waiting for an answer that never came is not added to it.
      const spent = performance.now() - started;
      timer = setTimeout(() => void poll(withSession), Math.max(0, EVERY_MS - spent));
    };
    const onVisible = () => {
      if (document.hidden) {
        clearTimeout(timer);
        run++;
      } else void poll(true);
    };

    void poll(true);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      run++;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [over, asked, setSession, endSession]);

  useEffect(() => {
    if (!clock.server) return;
    const timer = setInterval(() => setNowMs(clock.server + performance.now() - clock.mark), 10_000);
    return () => clearInterval(timer);
  }, [clock]);

  const reportLoad = useCallback((key: string, ok: boolean) => {
    setFailedLoads((old) => {
      if (old.has(key) === !ok) return old;
      const next = new Set(old);
      if (ok) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const refresh = useCallback(() => setAsked((n) => n + 1), []);

  const value = useMemo<Dashboard | null>(
    () =>
      session && updates
        ? {
            session,
            revision: updates.revision,
            openEmergencies: updates.openEmergencies,
            nowMs,
            now: cairoTime(nowMs),
            stale: pollFailed || failedLoads.size > 0,
            refresh,
            setSession,
            endSession,
            reportLoad,
          }
        : null,
    [session, updates, nowMs, pollFailed, failedLoads, refresh, setSession, endSession, reportLoad],
  );

  if (phase !== 'ready' || !value) return fallback(phase === 'ready' ? 'loading' : phase);
  return <Context value={value}>{children}</Context>;
}

/**
 * Loads data and loads it again whenever something in the clinic copy changes. While that runs, and
 * when it fails, the old data stays on the screen. `load` may be a new function on every render:
 * only `key` says what is asked for.
 */
export function useData<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
): { data: T | undefined; error: ApiError | undefined } {
  const { revision, endSession, reportLoad } = useDashboard();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; data?: T; error?: ApiError }>({ key });
  const run = useEffectEvent(load);

  useEffect(() => {
    const abort = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    run(abort.signal).then(
      (data) => {
        if (abort.signal.aborted) return;
        reportLoad(key, true);
        setState({ key, data });
      },
      (reason: unknown) => {
        if (abort.signal.aborted) return;
        if (isSessionOver(reason)) return endSession();
        const error = reason instanceof ApiError ? reason : new ApiError('network');
        // The API answered, and asking again would give the same answer.
        if (['not_found', 'validation_failed', 'not_logged_in'].includes(error.code)) {
          reportLoad(key, true);
          return setState({ key, error });
        }
        reportLoad(key, false);
        setState((old) => (old.key === key && old.data !== undefined ? old : { key, error }));
        retry = setTimeout(() => setAttempt((n) => n + 1), EVERY_MS);
      },
    );
    return () => {
      abort.abort();
      clearTimeout(retry);
    };
  }, [key, revision, attempt, endSession, reportLoad]);

  // What was asked for before is not the answer to this.
  useEffect(() => () => reportLoad(key, true), [key, reportLoad]);
  const current = state.key === key ? state : undefined;
  return { data: current?.data, error: current?.error };
}
