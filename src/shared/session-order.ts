import type { SessionSummary } from './ipc';

// 並びをロックしているときの一覧。order（ロックした時点の id の並び）にあるものは、その順のまま動かさない。
// order に無いもの（ロックしたあとにできたセッション）は、sessions の並び（最終更新の新しい順）のまま先頭に置く。
// 消えたセッションの id は、order にあっても出てこない
export function inLockedOrder(sessions: SessionSummary[], order: string[]): SessionSummary[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  const added = sessions.filter((s) => !rank.has(s.id));
  const kept = sessions.filter((s) => rank.has(s.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [...added, ...kept];
}

// セッション一覧の 1 行。depth 1 は親の下にぶら下げる子、depth 2 はさらにその下の孫。children: 親の行なら、ぶら下げる子（畳んでいても入れる）。
// parent: 親の下に出せない子（親を一覧から削除した・親と区分が違う）の親。一覧に無ければ null。ぶら下げた行では、上の親の行
export type SessionTreeRow = { session: SessionSummary; depth: 0 | 1 | 2; children: SessionSummary[]; parent: SessionSummary | null };

// ぶら下げる深さの上限（孫まで。@shared/session-tools の MAX_SESSION_DEPTH と同じ）
const MAX_TREE_DEPTH = 2;

// 区分（アクティブ・アーカイブ済み）の中の並び。list はその区分のセッションを、今の一覧の並び（最終更新の新しい順。ロック中はロックした並び）で。
// 親子のない行と親の行は list の並びのまま、子は親の直後に list の並びで（新しい順）出す（孫も同じく子の直後）。collapsed（畳んだ親の id）の子孫は出さない。
// 親が同じ区分にいない子は、いちばん上の段に出す。all は親の名前を引くための、全セッション
export function sessionTree(list: SessionSummary[], all: SessionSummary[], collapsed: ReadonlySet<string>): SessionTreeRow[] {
  const inList = new Map(list.map((s) => [s.id, s]));
  const byId = new Map(all.map((s) => [s.id, s]));
  // 区分の中で、ぶら下げる深さ（いちばん上の段は 0）。親が同じ区分にいなければ 0。上限より深いもの・親子が輪になったものは、上の段に出す
  const depthMemo = new Map<string, number>();
  const depthOf = (s: SessionSummary): number => {
    const memo = depthMemo.get(s.id);
    if (memo !== undefined) return memo;
    const chain: SessionSummary[] = [];
    const seen = new Set<string>();
    for (let at: SessionSummary | undefined = s; at && !seen.has(at.id); at = at.parentId ? inList.get(at.parentId) : undefined) {
      seen.add(at.id);
      chain.push(at);
    }
    const looped = chain.length > 0 && !!chain[chain.length - 1].parentId && seen.has(chain[chain.length - 1].parentId!);
    const depth = looped || chain.length - 1 > MAX_TREE_DEPTH ? 0 : chain.length - 1;
    depthMemo.set(s.id, depth);
    return depth;
  };
  const childrenOf = new Map<string, SessionSummary[]>();
  for (const s of list) {
    if (depthOf(s) > 0) childrenOf.set(s.parentId!, [...(childrenOf.get(s.parentId!) ?? []), s]);
  }
  const rows: SessionTreeRow[] = [];
  const push = (s: SessionSummary, depth: 0 | 1 | 2, parent: SessionSummary | null) => {
    const children = childrenOf.get(s.id) ?? [];
    rows.push({ session: s, depth, children, parent });
    if (collapsed.has(s.id)) return;
    for (const child of children) push(child, (depth + 1) as 1 | 2, s);
  };
  for (const s of list) {
    if (depthOf(s) > 0) continue;
    push(s, 0, s.parentId ? (byId.get(s.parentId) ?? null) : null);
  }
  return rows;
}
