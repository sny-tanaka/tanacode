import { useEffect, useState } from 'react';
import type { SessionSummary } from '@shared/ipc';
import { onRemoteResync } from '../remote/mode';
import { keepIfSame } from '../sameJson';

export function useSessions(): SessionSummary[] | null {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  useEffect(() => {
    const off = window.tanacode.sessions.onChanged(setSessions);
    void window.tanacode.sessions.list().then((list) => setSessions((prev) => prev ?? list));
    // スマホの画面で、つなぎ直したとき（切れていた間の一覧の変化は届いていない）。読んだ一覧で置き換える
    const offResync = onRemoteResync(() => void window.tanacode.sessions.list().then((list) => setSessions((prev) => (prev ? keepIfSame(prev, list) : list))));
    return () => {
      off();
      offResync();
    };
  }, []);
  return sessions;
}
