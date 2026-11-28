import { useCallback, useEffect, useRef, useState } from 'react';
import type { GitState } from '@shared/ipc';
import { isRemoteMode, onRemoteResync, REMOTE_FILES_DELAY_MS } from '../remote/mode';

const POLL_MS = 5000;

// 選択中のセッションのフォルダの git の状態。ファイルの変更・ウィンドウのフォーカス・一定間隔で読み直す
export function useGitState(sessionId: string | null, root: string | null): { state: GitState | null; refresh: () => void } {
  const [state, setState] = useState<GitState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // いま見ているビュー。読み直しの返事が来るまでにビューが変わっていたら、前のビューの結果なので入れない
  const current = useRef(sessionId);
  current.current = sessionId;

  // 5 秒ごとに読み直すので、変わっていなければ入れ替えない（入れ替えると App 全体とエディタの差分表示が作り直される）
  const update = useCallback((next: GitState) => setState((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next)), []);
  const refresh = useCallback(() => {
    if (!sessionId) return;
    const apply = (next: GitState) => {
      if (current.current === sessionId) update(next);
    };
    // 読めなかったとき: 前の状態があれば残す（スマホの画面で切れた・断られたときに「リポジトリではない」を入れて、つなぎ直したときに
    // また入れ替える、で App とエディタの差分表示を 2 回作り直さない）。まだ無ければ、リポジトリではないとする
    void window.tanacode.git.state(sessionId).then(apply, () => {
      if (current.current === sessionId) setState((prev) => prev ?? { isRepo: false });
    });
  }, [sessionId, update]);

  useEffect(() => {
    setState(null);
    refresh();
    const later = () => {
      if (timer.current) clearTimeout(timer.current);
      // スマホの画面では、もう少し長く待って、続いた変化をまとめる（通信量と Mac の負荷を増やさない）
      timer.current = setTimeout(refresh, isRemoteMode() ? REMOTE_FILES_DELAY_MS : 300);
    };
    const offFiles = window.tanacode.workspace.onFilesChanged((p) => p.root === root && later());
    // スマホの画面で、つなぎ直したとき（切れていた間の変化は届いていない）
    const offResync = onRemoteResync(refresh);
    const interval = setInterval(() => document.visibilityState === 'visible' && refresh(), POLL_MS);
    window.addEventListener('focus', refresh);
    return () => {
      offFiles();
      offResync();
      clearInterval(interval);
      window.removeEventListener('focus', refresh);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [refresh, root]);

  return { state, refresh };
}

// root（セッションのフォルダ）の中の path（root からの相対）が、ディスク上で変わった回数。差分の画面が、Claude・ターミナル・
// ほかのエディタが変えたファイルを読み直すのに使う（git の状態の印や増減の行数は、変えても同じことがあるので、それだけでは気づけない）
export function useFileRevision(root: string | null, path: string): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!root) return;
    return window.tanacode.workspace.onFilesChanged((p) => {
      if (p.root === root && p.paths.includes(path)) setRevision((n) => n + 1);
    });
  }, [root, path]);
  return revision;
}

// エクスプローラーに出す git の状態（ファイル名の色）
export type GitMark = 'modified' | 'added' | 'untracked' | 'deleted' | 'conflict';

export function gitMarks(state: GitState | null): Record<string, GitMark> {
  if (!state?.isRepo) return {};
  const marks: Record<string, GitMark> = {};
  for (const e of state.entries) {
    const code = `${e.index}${e.worktree}`;
    marks[e.path] = code.includes('U') || code === 'AA' || code === 'DD'
      ? 'conflict'
      : e.index === '?'
        ? 'untracked'
        : code.includes('D')
          ? 'deleted'
          : e.index === 'A'
            ? 'added'
            : 'modified';
  }
  return marks;
}
