import { useEffect, useState } from 'react';
import type { StudentContext } from '../../../shared/types';

export function useStudySession(context?: StudentContext) {
  const key = context ? 'motion-session:' + [context.profile.id, context.semester.id, context.today].join(':') : '';
  const [session, setSession] = useState<{ key: string; start: number; ending: boolean } | null>(null);
  useEffect(() => {
    try {
      const stored = key && localStorage.getItem(key);
      setSession(stored ? { key, ...JSON.parse(stored) } : null);
    } catch { setSession(null); }
  }, [key]);
  const current = session?.key === key ? session : null;
  function press() {
    const next = current ? { ...current, ending: true } : { key, start: Date.now(), ending: false };
    setSession(next);
    try { localStorage.setItem(key, JSON.stringify({ start: next.start, ending: next.ending })); } catch {}
  }
  function complete() {
    try { localStorage.removeItem(key); } catch {}
    setSession(null);
  }
  return { complete, press, current };
}

function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [start]);
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  const hours = Math.floor(seconds / 3600);
  return <span className="session-elapsed" aria-label="Session elapsed time">
    {hours > 0 && hours + ':'}{String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
  </span>;
}

export function StudySessionControls({ session, busy, open }: {
  session: ReturnType<typeof useStudySession>; busy: boolean; open: () => void;
}) {
  return <div className="study-session-controls">
    {session.current && <Elapsed start={session.current.start}/>}
    <button disabled={busy} className="secondary" onClick={() => { session.press(); if (session.current) open(); }}>
      {session.current ? (session.current.ending ? 'Continue check-in' : 'Finish and check in') : 'Start study timer'}
    </button>
  </div>;
}
