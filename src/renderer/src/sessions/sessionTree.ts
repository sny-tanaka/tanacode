import type { SessionSummary } from '@shared/ipc';
import type { SessionStatus } from '../chat/chatState';

// 一覧の並び（子を親の直後に出す）は shared/session-order.ts の sessionTree

// Claude Code が動いていて、手が離せない状態か（作業中・操作待ち・バックグラウンドの完了待ち・起動中）。
// 子セッションを親と一緒にアーカイブするとき、確かめるかどうかに使う
export function isWorking(s: SessionSummary, status: SessionStatus): boolean {
  // worktree の準備の途中は、まだ Claude Code が動いていなくても起動中
  if (s.worktree?.preparing) return true;
  if (!s.running) return false;
  return status === 'running' || status === 'starting' || s.attention !== null || s.backgroundTasks > 0;
}

// アーカイブしていない子孫のセッション（子と孫。親と一緒にアーカイブされるもの）。アーカイブ済みの子の下の孫も
// 一緒にアーカイブされるので、たどる。親子が輪になっていても止まる
export function liveDescendantsOf(sessions: SessionSummary[], id: string): SessionSummary[] {
  const found: SessionSummary[] = [];
  const seen = new Set([id]);
  for (let queue = [id]; queue.length > 0; ) {
    const children = sessions.filter((s) => s.parentId !== undefined && s.parentId !== null && queue.includes(s.parentId) && !seen.has(s.id));
    for (const child of children) seen.add(child.id);
    found.push(...children.filter((s) => !s.archived));
    queue = children.map((s) => s.id);
  }
  return found;
}
