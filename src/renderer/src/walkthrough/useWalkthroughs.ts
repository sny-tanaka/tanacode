import { useEffect, useRef, useState } from 'react';
import type { Walkthrough, WalkthroughShown } from '@shared/walkthrough';
import { onRemoteResync } from '../remote/mode';
import { sameJson } from '../sameJson';

// セッションごとの今のウォークスルー（main がメモリに持つ。画面を作り直したときは読み直す）。
// onClaudeMove: Claude が示す場所を変えた（start_walkthrough・show_code）。prev: 変わる前のもの（追従するかを決めるのに使う）。
// どう扱ったか（動かした・帯だけ・別のセッションを見ている）を返す。main に返し、Claude に返す結果に使う
export function useWalkthroughs(onClaudeMove: (sessionId: string, walkthrough: Walkthrough, prev: Walkthrough | null) => WalkthroughShown): Record<string, Walkthrough> {
  const [walks, setWalks] = useState<Record<string, Walkthrough>>({});
  const walksRef = useRef(walks);
  walksRef.current = walks;
  const onMoveRef = useRef(onClaudeMove);
  onMoveRef.current = onClaudeMove;
  useEffect(() => {
    let alive = true;
    void window.tanacode.walkthrough.list().then(
      (list) => {
        if (!alive) return;
        setWalks((prev) => {
          const next = { ...prev };
          for (const { sessionId, walkthrough } of list) if (walkthrough && !next[sessionId]) next[sessionId] = walkthrough;
          return next;
        });
      },
      () => {},
    );
    const off = window.tanacode.walkthrough.onChanged(({ sessionId, walkthrough }) => {
      const prev = walksRef.current[sessionId] ?? null;
      const next = { ...walksRef.current };
      if (walkthrough) next[sessionId] = walkthrough;
      else delete next[sessionId];
      walksRef.current = next;
      setWalks(next);
      if (walkthrough?.movedBy === 'claude' && walkthrough.seq !== prev?.seq) {
        window.tanacode.walkthrough.shown(sessionId, walkthrough.id, walkthrough.seq, onMoveRef.current(sessionId, walkthrough, prev));
      }
    });
    // スマホの画面で、つなぎ直したとき（切れていた間に始まった・閉じたウォークスルーは届いていない）。一覧で置き換える。
    // 中身が同じウォークスルーは前のものを使い回し、何も変わらなければ入れ替えない（描き直さない）
    const offResync = onRemoteResync(
      () =>
        void window.tanacode.walkthrough.list().then(
          (list) => {
            if (!alive) return;
            const prev = walksRef.current;
            const next: Record<string, Walkthrough> = {};
            for (const { sessionId, walkthrough } of list) if (walkthrough) next[sessionId] = sameJson(prev[sessionId], walkthrough) ? prev[sessionId] : walkthrough;
            const keys = Object.keys(next);
            if (keys.length === Object.keys(prev).length && keys.every((k) => next[k] === prev[k])) return;
            walksRef.current = next;
            setWalks(next);
          },
          () => {},
        ),
    );
    return () => {
      alive = false;
      off();
      offResync();
    };
  }, []);
  return walks;
}
