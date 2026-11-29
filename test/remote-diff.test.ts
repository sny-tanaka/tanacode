import { describe, expect, it } from 'vitest';
import type { PartialBlock } from '@shared/chat';
import type { SessionSummary } from '@shared/ipc';
import { applySessionsDiff, decodePartial, diffSessions, encodePartial, isSessionsDiffWire, type SessionsBase } from '@shared/remote-diff';

// 遠隔の接続に送る差分（src/shared/remote-diff.ts）。セッションの一覧と、書いている途中の文。
// 差分を作る側（Mac）と当てる側（スマホ）で、当てたあとが元と同じになるか

const summary = (id: string, updatedAt: number, over: Partial<SessionSummary> = {}) => ({ id, title: id, updatedAt, state: 'idle', archived: false, ...over }) as unknown as SessionSummary;

// 乱数（毎回同じ並び）
function random(seed: number): () => number {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

describe('セッションの一覧の差分', () => {
  it('はじめは全部、次からは変わった項目と消えた id だけを送り、当てると元と同じになる', () => {
    const first = [summary('a', 3), summary('b', 2), summary('c', 1)];
    const one = diffSessions(null, first, 'v1');
    expect(one.diff).toMatchObject({ base: '', version: 'v1', upsert: first, remove: [] });
    expect(one.diff.order).toBeUndefined();
    expect(applySessionsDiff([], one.diff)).toEqual(first);

    const second = [summary('b', 5, { state: 'working' } as never), summary('a', 3), summary('d', 0)];
    const two = diffSessions(one.base, second, 'v2');
    expect(two.diff.base).toBe('v1');
    expect(two.diff.upsert.map((s) => s.id)).toEqual(['b', 'd']);
    expect(two.diff.remove).toEqual(['c']);
    // 更新の新しい順に並べ替えれば今の並びになるので、並びは送らない
    expect(two.diff.order).toBeUndefined();
    expect(applySessionsDiff(first, two.diff)).toEqual(second);

    // 何も変わらなければ、空の差分
    const three = diffSessions(two.base, second, 'v3');
    expect(three.diff).toEqual({ base: 'v2', version: 'v3', upsert: [], remove: [] });
  });

  it('当てたあとの並びが今の並びと違えば（同じ時刻の入れ替わりなど）、並びを付ける', () => {
    const first = [summary('a', 1), summary('b', 1)];
    const one = diffSessions(null, first, 'v1');
    const second = [summary('b', 1), summary('a', 1)];
    const two = diffSessions(one.base, second, 'v2');
    expect(two.diff.order).toEqual(['b', 'a']);
    expect(applySessionsDiff(first, two.diff)).toEqual(second);
  });

  it('でたらめに変えても、当てたあとはいつも元と同じ', () => {
    const next = random(7);
    let list: SessionSummary[] = [];
    let base: SessionsBase | null = null;
    let held: SessionSummary[] = [];
    for (let round = 0; round < 300; round++) {
      const ids = new Set(list.map((s) => s.id));
      list = list.filter(() => next() > 0.1).map((s) => (next() < 0.2 ? summary(s.id, Math.floor(next() * 5), { state: next() < 0.5 ? 'idle' : 'working' } as never) : s));
      for (let i = 0; i < 3; i++) if (next() < 0.4) list.push(summary(`s${round}-${i}${ids.size}`, Math.floor(next() * 5)));
      // main の一覧と同じく、だいたい更新の新しい順。ときどき崩す
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      if (next() < 0.2 && list.length > 1) list.reverse();
      const { diff, base: after } = diffSessions(base, list, `v${round}`);
      held = applySessionsDiff(held, diff);
      expect(held).toEqual(list);
      base = after;
    }
  });

  it('運ぶときの包みを見分ける', () => {
    expect(isSessionsDiffWire({ $sessionsDiff: { base: '', version: 'v', upsert: [], remove: [] } })).toBe(true);
    for (const value of [[], null, { $sessionsDiff: null }, { $sessionsDiff: { base: '', version: 'v', upsert: {}, remove: [] } }]) expect(isSessionsDiffWire(value)).toBe(false);
  });
});

describe('書いている途中の文の差分', () => {
  const block = (text: string, id = 'm:0', kind: PartialBlock['kind'] = 'text'): PartialBlock => ({ id, kind, text });

  it('前に送ったものの続きなら、足した分だけにし、戻すと今の全部になる', () => {
    const prev = [block('パンは'), block('考え', 'm:1', 'thinking')];
    const next = [block('パンは小麦から'), block('考え中', 'm:1', 'thinking'), block('新しい', 'm:2')];
    const wire = encodePartial(prev, next);
    expect(wire).toEqual([
      { id: 'm:0', kind: 'text', from: 3, add: '小麦から' },
      { id: 'm:1', kind: 'thinking', from: 2, add: '中' },
      block('新しい', 'm:2'),
    ]);
    expect(decodePartial(prev, wire)).toEqual(next);
  });

  it('続きでない（書き直した・種類が違う）・前が無ければ、全部を送る', () => {
    expect(encodePartial([block('パンは')], [block('ご飯は')])).toEqual([block('ご飯は')]);
    expect(encodePartial([block('パン', 'm:0', 'thinking')], [block('パンは')])).toEqual([block('パンは')]);
    expect(encodePartial(undefined, [block('パンは')])).toEqual([block('パンは')]);
    expect(encodePartial([block('パンは')], [])).toEqual([]);
  });

  it('前に受けたものと食い違えば、戻せない（null）', () => {
    expect(decodePartial([block('パン')], [{ id: 'm:0', kind: 'text', from: 3, add: 'は' }])).toBeNull();
    expect(decodePartial(undefined, [{ id: 'm:0', kind: 'text', from: 3, add: 'は' }])).toBeNull();
    expect(decodePartial([], [{ id: 'm:0', kind: 'other', text: 'x' }])).toBeNull();
  });
});
