import { useCallback, useEffect, useState } from 'react';
import { unreadCount, type Checklist, type ChecklistUnread } from '@shared/checklist';
import { t } from '@shared/i18n';
import { errorMessage } from '../errorMessage';
import { onRemoteResync } from '../remote/mode';
import { useSessionValues } from '../sessionValues';
import { keepIfSame } from '../sameJson';

const NO_LISTS: Checklist[] = [];

// セッションごとのチェックリストと、セッションごとの Claude からの未読の返信の数（セッション一覧とアクティビティバーの印）。
// リストを描き直すのは選択中のセッションが変わったときだけ
export function useChecklists(selectedId: string | null, listed: ReadonlySet<string> | null): {
  listsOf: (sessionId: string | null) => Checklist[];
  load: (sessionId: string) => void;
  unread: ChecklistUnread;
} {
  const { valueOf, update } = useSessionValues<Checklist[], Checklist[]>(selectedId, listed, NO_LISTS);
  const [unread, setUnread] = useState<ChecklistUnread>({});
  const setCount = useCallback((sessionId: string, count: number) => {
    setUnread((prev) => {
      if ((prev[sessionId] ?? 0) === count) return prev;
      const { [sessionId]: _, ...rest } = prev;
      return count > 0 ? { ...rest, [sessionId]: count } : rest;
    });
  }, []);
  const set = useCallback(
    (sessionId: string, lists: Checklist[]) => {
      // 中身が同じなら入れ替えない（読み直し・つなぎ直しで、App を描き直さない）
      update(sessionId, (prev) => (prev === undefined ? lists : keepIfSame(prev, lists)));
      setCount(sessionId, unreadCount(lists));
    },
    [update, setCount],
  );
  useEffect(() => {
    const readUnread = () => void window.tanacode.checklist.unread().then((next) => setUnread((prev) => keepIfSame(prev, next)), () => {});
    readUnread();
    const off = window.tanacode.checklist.onChanged((changed) => {
      if ('lists' in changed) return set(changed.sessionId, changed.lists);
      // 未読の数だけ（スマホの画面で、開いていないセッション）。持っている中身は古くなったので捨てる（開いたら読み直す。App の loadSelected）
      update(changed.sessionId, () => undefined as unknown as Checklist[]);
      setCount(changed.sessionId, changed.unread);
    });
    // スマホの画面で、つなぎ直したとき（切れていた間の、ほかのセッションの未読の数の変化は届いていない）
    const offResync = onRemoteResync(readUnread);
    return () => {
      off();
      offResync();
    };
  }, [set, update, setCount]);
  const load = useCallback(
    (sessionId: string) => {
      void window.tanacode.checklist.get(sessionId).then((lists) => set(sessionId, lists), () => {});
    },
    [set],
  );
  return { listsOf: valueOf, load, unread };
}

// 画面からの書き換え。できなかったら理由を出す
export function applyChecklist(sessionId: string, op: Parameters<typeof window.tanacode.checklist.apply>[1]): Promise<boolean> {
  return window.tanacode.checklist.apply(sessionId, op).then(
    () => true,
    (error: unknown) => {
      window.alert(t('checklist.apply.failed', { error: errorMessage(error) }));
      return false;
    },
  );
}
