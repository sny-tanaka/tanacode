import { useCallback, useEffect } from 'react';
import type { PendingQuestion } from '@shared/questions';
import { useSessionValues } from '../sessionValues';
import { keepIfSame } from '../sameJson';

// セッションごとの、Claude Code が答えを待っている AskUserQuestion（質問のカードに出す）。
// 描き直すのは選択中のセッションが変わったときだけ
export function useSessionQuestions(selectedId: string | null, listed: ReadonlySet<string> | null): {
  questionOf: (sessionId: string | null) => PendingQuestion | null;
  // fresh: 手元の値があっても、読んだ値で置き換える（つなぎ直したあとに、取りこぼした変化を拾う。スマホの画面）
  load: (sessionId: string, fresh?: boolean) => void;
} {
  const { valueOf, update } = useSessionValues<PendingQuestion | null, null>(selectedId, listed, null);

  useEffect(() => window.tanacode.question.onChanged(({ sessionId, question }) => update(sessionId, () => question)), [update]);

  const load = useCallback(
    (sessionId: string, fresh = false) => {
      // 読み込みの返事より先に届いた知らせ（もっと新しい質問・答えたあとの null）を、古い返事で上書きしない
      void window.tanacode.question.get(sessionId).then((question) => update(sessionId, (prev) => (prev === undefined ? question : fresh ? keepIfSame(prev, question) : prev)));
    },
    [update],
  );

  return { questionOf: valueOf, load };
}
