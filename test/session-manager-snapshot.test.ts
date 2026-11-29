import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { snapshotSince } from '../src/main/snapshot-since';
import { line, ScriptedApp } from './helpers/scripted-claude';

// チャットのスナップショットの続きだけ（SessionManager.snapshot の since）。スマホの画面が、開くたび・つなぎ直すたびに会話の全部を
// 読み直さないように、配信したイベントの控え（Runtime.log）から、持っている通し番号の続きだけを返す

let app: ScriptedApp;
beforeEach(() => {
  app = new ScriptedApp();
});
afterEach(() => app.dispose());

// 配信したイベントを、通し番号の順に並べたもの（from から）
const delivered = (id: string, from: number) =>
  app.batches
    .filter((b) => b.sessionId === id && b.events.length > 0)
    .flatMap((b) => b.events.map((event, i) => ({ seq: b.fromSeq + i, event })))
    .filter((e) => e.seq >= from)
    .map((e) => e.event);

describe('スナップショットの続きだけ', () => {
  it('持っている通し番号と印を渡すと、そのあとに配信したイベントだけを返す。印が違えば・先の番号なら全部を返す', async () => {
    app.manager.turnEndWaitMs = 60_000;
    const { id } = app.create();
    await app.ready(id);
    const full = app.manager.snapshot(id);
    expect(full.epoch).toEqual(expect.any(String));
    expect(full.delta).toBeUndefined();
    const seq = full.fromSeq + full.events.length;

    await app.prompt(id, 'パンについて書いて');
    app.say(id, line.text('パンは小麦から作ります'));
    await app.waitFor('応答', () => app.events(id).some((e) => e.type === 'assistant-text'));

    const delta = app.manager.snapshot(id, { seq, epoch: full.epoch! });
    expect(delta).toMatchObject({ sessionId: id, epoch: full.epoch, fromSeq: seq, delta: true });
    expect(delta.events.length).toBeGreaterThan(0);
    expect(delta.events).toEqual(delivered(id, seq));
    // 持っているものが最新なら、空の続き
    const end = seq + delta.events.length;
    expect(app.manager.snapshot(id, { seq: end, epoch: full.epoch! })).toMatchObject({ fromSeq: end, events: [], delta: true });
    // 印が違う（作り直す前の控えのもの）・まだ配信していない番号は、全部
    expect(app.manager.snapshot(id, { seq, epoch: 'other' }).delta).toBeUndefined();
    expect(app.manager.snapshot(id, { seq: end + 1, epoch: full.epoch! }).delta).toBeUndefined();
  });

  it('画面から届いた since は、形を確かめてから使う', () => {
    expect(snapshotSince({ seq: 3, epoch: 'e' })).toEqual({ seq: 3, epoch: 'e' });
    for (const bad of [undefined, null, 'x', { seq: -1, epoch: 'e' }, { seq: 1.5, epoch: 'e' }, { seq: 1 }, { seq: 1, epoch: 'e'.repeat(65) }]) expect(snapshotSince(bad)).toBeUndefined();
  });
});
