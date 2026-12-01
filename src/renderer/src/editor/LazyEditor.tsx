import { lazy, useEffect, useState } from 'react';

// エディタ（Monaco）を使う部品は、使うときに読み込む（Monaco は 5MB ほどあり、最初に読むと、画面を開いてから描くまでが遅くなる。
// スマホの画面では、iPhone くらいの遅さで JavaScript を読み解くだけで 2 秒ほどかかっていた）。
// App はこの入口から読む（./EditorPane・../scm/DiffPane・./monaco を、App から直接読み込まない）
export const EditorPane = lazy(() => import('./EditorPane').then((m) => ({ default: m.EditorPane })));
export const DiffPane = lazy(() => import('../scm/DiffPane').then((m) => ({ default: m.DiffPane })));

// ステータスバーに出す、開いているファイルの言語の名前。Monaco を読み込んでから決める（読み込むまでは null）
export function useLanguageLabel(path: string | null): string | null {
  const [label, setLabel] = useState<{ path: string; label: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    void import('./monaco').then(({ languageFor, languageLabel }) => {
      if (alive) setLabel({ path, label: languageLabel(languageFor(path)) });
    });
    return () => {
      alive = false;
    };
  }, [path]);
  return path && label?.path === path ? label.label : null;
}
