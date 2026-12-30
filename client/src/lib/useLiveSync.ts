import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

/** Fallback check while the live stream isn't connected. The answer is a few bytes. */
const PULSE_MS = 8_000;
/** Safety-net check while the stream is connected (in case a phone silently dropped it). */
const PULSE_LIVE_MS = 60_000;

/** Team data that follows teammates' changes. */
const LIVE_KEYS = new Set([
  'matches', 'match', 'calendar', 'teamstats', 'mystats', 'checkin', 'report', 'screenshot', 'scrims', 'session', 'logs',
  'notifications', 'chat', 'chat-unread', 'invites', 'invite', 'challenges', 'inbox', 'badges', 'join-requests', 'dayavail', 'sound-requests', 'tdm-me', 'tdm-board', 'tdm-payments', 'tdm-history', 'tdm-settings', 'tdm-month', 'tdm-day',
]);

/**
 * Instant updates: while the app is on screen it keeps a live stream open to the API (Server-Sent Events).
 * The server pushes the team's revision the moment anything changes (a teammate joined, a room ID was set,
 * results saved, a chat message...), and we refetch the team data on screen straight away.
 * If the stream can't connect, we fall back to checking every 8 seconds, like before.
 */
export function useLiveSync(enabled: boolean) {
  const qc = useQueryClient();
  const last = useRef<string | null>(null);
  const [live, setLive] = useState(false);

  const onRev = useRef((rev: string) => {
    if (last.current !== null && last.current !== rev) {
      void qc.invalidateQueries({ predicate: (query) => LIVE_KEYS.has(String(query.queryKey[0])) });
    }
    last.current = rev;
  });

  // The stream: opened while the app is visible, closed when it's in the background.
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let stopped = false;
    // Straight to the API first; if that never connects, go through this site's own /api (the Vercel rewrite).
    let direct = true;
    let directFails = 0;

    const close = () => {
      if (retry) { clearTimeout(retry); retry = null; }
      es?.close(); es = null;
      setLive(false);
    };
    const open = async () => {
      if (stopped || es || document.visibilityState !== 'visible') return;
      let token: string | null = null;
      let url: string | null = null;
      try { ({ token, url } = await api.liveToken()); } catch { /* server asleep or offline: try again below */ }
      if (stopped || document.visibilityState !== 'visible') return;
      if (!token || !url) { schedule(); return; }
      let opened = false;
      const base = direct ? url : '/api/live';
      es = new EventSource(`${base}?t=${encodeURIComponent(token)}`);
      es.addEventListener('open', () => { opened = true; failures = 0; directFails = 0; setLive(true); });
      es.addEventListener('rev', (e) => onRev.current((e as MessageEvent<string>).data));
      es.addEventListener('error', () => {
        setLive(false);
        if (!opened && direct && ++directFails >= 2) { direct = false; es?.close(); es = null; schedule(); return; }
        // EventSource retries by itself; when it gives up (closed), start again with a fresh token.
        if (es?.readyState === EventSource.CLOSED) { es = null; schedule(); }
      });
    };
    const schedule = () => {
      if (stopped || retry) return;
      failures += 1;
      const wait = Math.min(60_000, 2_000 * 2 ** Math.min(failures, 5));
      retry = setTimeout(() => { retry = null; void open(); }, wait);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void open();
      else close();
    };
    void open();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onVisibility);
      close();
    };
  }, [enabled]);

  // The fallback / safety-net check.
  const q = useQuery({
    queryKey: ['pulse'],
    queryFn: api.pulse,
    enabled,
    refetchInterval: live ? PULSE_LIVE_MS : PULSE_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 0,
    retry: false,
  });
  const rev = q.data?.rev ?? null;
  useEffect(() => { if (rev) onRev.current(rev); }, [rev]);
  return live;
}
