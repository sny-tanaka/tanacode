import { useCallback, useEffect } from 'react';
import type { PendingPermission } from '@shared/questions';
import { useSessionValues } from '../sessionValues';
import { keepIfSame } from '../sameJson';

// セッションごとの、Claude Code が答えを待っている質問でない要求（許可の確認・プランの承認のカード）。
// 描き直すのは選択中のセッションが変わったときだけ
export function useSessionPermissions(selectedId: string | null, listed: ReadonlySet<string> | null): {
  permissionOf: (sessionId: string | null) => PendingPermission | null;
  // fresh: 手元の値があっても、読んだ値で置き換える（つなぎ直したあとに、取りこぼした変化を拾う。スマホの画面）
  load: (sessionId: string, fresh?: boolean) => void;
} {
  const { valueOf, update } = useSessionValues<PendingPermission | null, null>(selectedId, listed, null);

  useEffect(() => window.tanacode.permission.onChanged(({ sessionId, permission }) => update(sessionId, () => permission)), [update]);

  const load = useCallback(
    (sessionId: string, fresh = false) => {
      // 読み込みの返事より先に届いた知らせ（もっと新しい要求・答えたあとの null）を、古い返事で上書きしない
      void window.tanacode.permission.get(sessionId).then((permission) => update(sessionId, (prev) => (prev === undefined ? permission : fresh ? keepIfSame(prev, permission) : prev)));
    },
    [update],
  );

  return { permissionOf: valueOf, load };
}
