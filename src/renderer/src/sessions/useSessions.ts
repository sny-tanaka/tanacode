import { useEffect, useState } from 'react';
import type { SessionSummary } from '@shared/ipc';
import { onRemoteResync } from '../remote/mode';
import { stableList } from '../sameJson';

export function useSessions(): SessionSummary[] | null {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  useEffect(() => {
    // 届く一覧は毎回すべてが新しいオブジェクトなので、変わっていないセッションは前のオブジェクトを使い回す（stableList）。
    // 並行して動くセッションの状態が変わるたびに、選んでいるセッションのチャットなどまで描き直さない
    const off = window.tanacode.sessions.onChanged((list) => setSessions((prev) => stableList(prev, list)));
    void window.tanacode.sessions.list().then((list) => setSessions((prev) => prev ?? list));
    // スマホの画面で、つなぎ直したとき（切れていた間の一覧の変化は届いていない）。読んだ一覧で置き換える
    const offResync = onRemoteResync(() => void window.tanacode.sessions.list().then((list) => setSessions((prev) => stableList(prev, list))));
    return () => {
      off();
      offResync();
    };
  }, []);
  return sessions;
}
