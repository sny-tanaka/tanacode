import type { PartialBlock } from './chat';
import type { SessionSummary } from './ipc';

// 遠隔の接続（スマホ）に送る、大きくて少しずつしか変わらないものの差分（通信量を減らすため）。
// main の遠隔の持ち手（remote-host.ts）が作り、スマホの運び役（remote/transport.ts）が元の形に戻してから画面に渡す。
// 画面（App）から見た形は、Mac の画面と同じまま

// ---- セッションの一覧 ----
// 一覧は、アーカイブしたものを含めて全部のセッション（数百件・数百 KB になる）で、状態が 1 つ変わるたびに全部が届く。
// 変わった項目だけを送る。version: この一覧の印 / base: 当てる前の一覧の印（空の文字なら、空の一覧に当てる＝全部）

export type SessionsDiff = {
  base: string;
  version: string;
  // 変わった・増えた項目（今の中身の全部）
  upsert: SessionSummary[];
  // 無くなった項目の id
  remove: string[];
  // 並び。当てたあとの並び（下の applySessionsDiff の決まり）が今の並びと違うときだけ付ける
  order?: string[];
};

// 運ぶときの包み（ほかの値と取り違えない）
export type SessionsDiffWire = { $sessionsDiff: SessionsDiff };

export function isSessionsDiffWire(value: unknown): value is SessionsDiffWire {
  if (typeof value !== 'object' || value === null || !('$sessionsDiff' in value)) return false;
  const diff = (value as SessionsDiffWire).$sessionsDiff;
  return (
    typeof diff === 'object' &&
    diff !== null &&
    typeof diff.base === 'string' &&
    typeof diff.version === 'string' &&
    Array.isArray(diff.upsert) &&
    Array.isArray(diff.remove) &&
    (diff.order === undefined || Array.isArray(diff.order))
  );
}

// 差分を当てる。並びは、order があればそれ。無ければ、前の並びのまま新しい項目を後ろに足し、更新の新しい順（main の一覧と同じ）に
// 並べ替える（同じ時刻なら前の並びのまま）
export function applySessionsDiff(prev: readonly SessionSummary[], diff: SessionsDiff): SessionSummary[] {
  const removed = new Set(diff.remove);
  const byId = new Map<string, SessionSummary>();
  for (const s of prev) if (!removed.has(s.id)) byId.set(s.id, s);
  const added: SessionSummary[] = [];
  for (const s of diff.upsert) {
    if (!byId.has(s.id)) added.push(s);
    byId.set(s.id, s);
  }
  if (diff.order) return diff.order.map((id) => byId.get(id)).filter((s): s is SessionSummary => s !== undefined);
  const ids = [...prev.filter((s) => byId.has(s.id)).map((s) => s.id), ...added.map((s) => s.id)];
  return ids
    .map((id, index) => ({ s: byId.get(id)!, index }))
    .sort((a, b) => b.s.updatedAt - a.s.updatedAt || a.index - b.index)
    .map(({ s }) => s);
}

// 送った一覧の控え（差分を作る側が持つ）。json: 項目ごとの JSON（変わったかを比べる）
export type SessionsBase = { version: string; list: SessionSummary[]; json: Map<string, string> };

export function sessionsBase(version: string, list: SessionSummary[], json?: Map<string, string>): SessionsBase {
  return { version, list, json: json ?? new Map(list.map((s) => [s.id, JSON.stringify(s)])) };
}

// prev（無ければ空の一覧）から next への差分と、送ったあとの控え
export function diffSessions(prev: SessionsBase | null, next: SessionSummary[], version: string): { diff: SessionsDiff; base: SessionsBase } {
  const json = new Map<string, string>();
  const upsert: SessionSummary[] = [];
  for (const s of next) {
    const text = JSON.stringify(s);
    json.set(s.id, text);
    if (prev?.json.get(s.id) !== text) upsert.push(s);
  }
  const remove = prev ? prev.list.filter((s) => !json.has(s.id)).map((s) => s.id) : [];
  const diff: SessionsDiff = { base: prev?.version ?? '', version, upsert, remove };
  const applied = applySessionsDiff(prev?.list ?? [], diff);
  if (applied.length !== next.length || applied.some((s, i) => s.id !== next[i].id)) diff.order = next.map((s) => s.id);
  return { diff, base: { version, list: next, json } };
}

// ---- 書いている途中の文 ----
// 途中の文は、届くたびに今の全部（0.3 秒ごと）なので、長い応答では同じ文を何度も送る。前に送ったものの続きなら、足した分だけにする。
// from: 前に送った同じ id のブロックの文の長さ（その続きに add を足す）。続きでなければ、ブロックの全部を送る

export type PartialWire = PartialBlock | { id: string; kind: PartialBlock['kind']; from: number; add: string };

export function encodePartial(prev: readonly PartialBlock[] | undefined, next: readonly PartialBlock[]): PartialWire[] {
  return next.map((block) => {
    const before = prev?.find((p) => p.id === block.id);
    if (!before || before.kind !== block.kind || before.text.length === 0 || !block.text.startsWith(before.text)) return block;
    return { id: block.id, kind: block.kind, from: before.text.length, add: block.text.slice(before.text.length) };
  });
}

// 戻す。前に受けたものと食い違えば（届かなかった・順が崩れた）null
export function decodePartial(prev: readonly PartialBlock[] | undefined, wire: readonly unknown[]): PartialBlock[] | null {
  const out: PartialBlock[] = [];
  for (const item of wire) {
    if (typeof item !== 'object' || item === null) return null;
    const block = item as Record<string, unknown>;
    if (typeof block.id !== 'string' || (block.kind !== 'text' && block.kind !== 'thinking')) return null;
    if (typeof block.text === 'string') {
      out.push({ id: block.id, kind: block.kind, text: block.text });
      continue;
    }
    if (typeof block.from !== 'number' || typeof block.add !== 'string') return null;
    const before = prev?.find((p) => p.id === block.id);
    if (!before || before.text.length !== block.from) return null;
    out.push({ id: block.id, kind: block.kind, text: before.text + block.add });
  }
  return out;
}
