// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IpcChannel } from '@shared/ipc';
import { ACTIVE_MS, QUEUE_MAX, QUEUE_MS, RemoteTransport } from '../../src/renderer/src/remote/transport';

// スマホの画面の WebSocket の運び役（src/renderer/src/remote/transport.ts）。WebSocket と fetch は作り物、束縛の鍵の署名は差し替える

const sign = vi.hoisted(() => ({ result: 'signed' as string | null }));
vi.mock('../../src/renderer/src/remote/binding', async (original) => ({
  ...(await original<typeof import('../../src/renderer/src/remote/binding')>()),
  signWithBinding: async () => sign.result,
}));

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
    setTimeout(() => this.onopen?.(), 0);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.onclose?.();
  }
  reply(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
  // gzip で縮めたバイナリの伝文
  replyBinary(data: ArrayBuffer) {
    this.onmessage?.({ data } as never);
  }
}

function setup(status: { begin?: number; ticket?: number } = {}, gunzip: ((data: ArrayBuffer) => Promise<string>) | null = null) {
  FakeSocket.all = [];
  const clock = { now: 1000 };
  const calls: { path: string; body: unknown }[] = [];
  const fetch = vi.fn(async (path: string, init: { body: string }) => {
    calls.push({ path, body: JSON.parse(init.body) });
    const code = path === '/api/ticket/begin' ? (status.begin ?? 200) : (status.ticket ?? 200);
    const body = path === '/api/ticket/begin' ? { challengeId: 'cid', bindingChallenge: 'bc' } : { ticket: `t${calls.length}` };
    return { ok: code === 200, status: code, json: async () => body } as Response;
  });
  const signedOut = vi.fn();
  const connection = vi.fn();
  const reconnected = vi.fn();
  const transport = new RemoteTransport({ onSignedOut: signedOut, onConnection: connection, onReconnected: reconnected, fetch: fetch as never, WebSocket: FakeSocket as never, now: () => clock.now, gunzip });
  return { transport, calls, signedOut, connection, reconnected, clock, socket: () => FakeSocket.all.at(-1)! };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
  sign.result = 'signed';
});

describe('RemoteTransport', () => {
  it('券を取り（乱数に署名）、hello でつなぐ。握手の返事でプロファイルと言語を返し、ためていた頼みを送る', async () => {
    const t = setup();
    const ready = t.transport.start();
    const api = t.transport.api(() => '', () => 'ja');
    t.transport.useProfile('p1');
    const listed = api.invoke(IpcChannel.SessionsList);
    await vi.waitFor(() => expect(t.socket().sent).toEqual([{ type: 'hello', ticket: 't2' }]));
    expect(t.calls).toEqual([{ path: '/api/ticket/begin', body: {} }, { path: '/api/ticket', body: { challengeId: 'cid', bindingSignature: 'signed' } }]);
    expect(t.socket().url).toBe('ws://localhost:3000/ws');
    t.socket().reply({ type: 'ready', profileIds: ['p1', 'p2'], language: 'en' });
    await expect(ready).resolves.toEqual({ profileIds: ['p1', 'p2'], language: 'en' });
    expect(t.connection).toHaveBeenCalledWith(true);
    expect(t.socket().sent[1]).toEqual({ id: 1, kind: 'invoke', profileId: 'p1', channel: IpcChannel.SessionsList, args: [], active: false });
    t.socket().reply({ id: 1, ok: true, value: [{ id: 's1', image: { $bytes: btoa('ab') } }] });
    await expect(listed).resolves.toEqual([{ id: 's1', image: new Uint8Array([97, 98]) }]);
  });

  it('押した・打ったすぐあとの頼みにだけ、人の操作の印を付ける。Uint8Array は $bytes で送る。断られたら理由で失敗する', async () => {
    const t = setup();
    void t.transport.start();
    const api = t.transport.api(() => '', () => 'ja');
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    t.transport.markInput();
    api.send(IpcChannel.PtyWrite, 's1', 'ls');
    t.clock.now += ACTIVE_MS;
    const saved = api.invoke(IpcChannel.AttachmentSave, 'image/png', new Uint8Array([1, 2, 3]));
    expect(t.socket().sent.slice(1)).toEqual([
      expect.objectContaining({ kind: 'send', channel: IpcChannel.PtyWrite, args: ['s1', 'ls'], active: true }),
      expect.objectContaining({ kind: 'invoke', channel: IpcChannel.AttachmentSave, args: ['image/png', { $bytes: 'AQID' }], active: false }),
    ]);
    t.socket().reply({ id: 2, ok: false, error: 'too big' });
    await expect(saved).rejects.toThrow('too big');
    // 知らない id・形の違う伝文は捨てる
    t.socket().reply({ id: 99, ok: true });
    t.socket().onmessage?.({ data: 'not json' });
  });

  it('読むだけの同じ頼みが返事を待っている間に重なったら、すぐには送らず、返ったあとに 1 回だけ送り直してその返事を返す。返ったあと・引数が違う・書き換える頼みは、それぞれ送る', async () => {
    const t = setup();
    void t.transport.start();
    const api = t.transport.api(() => '', () => 'ja');
    t.transport.useProfile('p1');
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    const a = api.invoke(IpcChannel.ListDir, 's1', 'src');
    const b = api.invoke(IpcChannel.ListDir, 's1', 'src');
    const other = api.invoke(IpcChannel.ListDir, 's1', 'test');
    const listDirs = () => t.socket().sent.filter((m) => (m as { channel?: string }).channel === IpcChannel.ListDir);
    expect(listDirs()).toHaveLength(2);
    // 待っている間に頼んだ側（b）には、返ったあとに 1 回だけ送り直した返事を返す（a の返事は、b を頼む前の中身のことがある）
    const c = api.invoke(IpcChannel.ListDir, 's1', 'src');
    t.socket().reply({ id: 1, ok: true, value: ['a.ts'] });
    t.socket().reply({ id: 2, ok: true, value: ['b.ts'] });
    await expect(a).resolves.toEqual(['a.ts']);
    await expect(other).resolves.toEqual(['b.ts']);
    await vi.waitFor(() => expect(listDirs()).toHaveLength(3));
    t.socket().reply({ id: 3, ok: true, value: ['a.ts', 'new.ts'] });
    await expect(b).resolves.toEqual(['a.ts', 'new.ts']);
    await expect(c).resolves.toEqual(['a.ts', 'new.ts']);
    // 返ったあとは、また送る
    await flush();
    void api.invoke(IpcChannel.ListDir, 's1', 'src');
    expect(listDirs()).toHaveLength(4);
    // 書き換える頼みは、重なってもそれぞれ送る
    void api.invoke(IpcChannel.SessionsRename, 's1', '名前');
    void api.invoke(IpcChannel.SessionsRename, 's1', '名前');
    expect(t.socket().sent.filter((m) => (m as { channel?: string }).channel === IpcChannel.SessionsRename)).toHaveLength(2);
  });

  it('遠隔では呼べないもの（same でないもの）は、送らずに手元で断る', async () => {
    const t = setup();
    void t.transport.start();
    const api = t.transport.api(() => '', () => 'ja');
    await expect(api.invoke(IpcChannel.FolderPick)).rejects.toThrow('is not available on remote');
    api.send(IpcChannel.SessionsFocus, 's1');
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    expect(t.socket().sent).toEqual([{ type: 'hello', ticket: 't2' }]);
  });

  it('知らせは、選んだプロファイルのものとアプリ全体のものだけを受ける。多い知らせ（subscribe）は、受けたいものの全部を頼む', async () => {
    const t = setup();
    void t.transport.start();
    const api = t.transport.api(() => '', () => 'ja');
    t.transport.useProfile('p1');
    const chat = vi.fn();
    const off = api.subscribe(IpcChannel.ChatEvents, chat);
    const pty = vi.fn();
    const offPty = api.subscribe(IpcChannel.PtyData, pty);
    api.subscribe(IpcChannel.PtyData, vi.fn());
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    expect(t.socket().sent.slice(1)).toEqual([{ type: 'subscribe', channels: [IpcChannel.PtyData] }, { type: 'subscribe', channels: [IpcChannel.PtyData] }]);
    t.socket().reply({ event: IpcChannel.ChatEvents, profileId: 'p1', payload: { a: 1 } });
    t.socket().reply({ event: IpcChannel.ChatEvents, profileId: 'p2', payload: { a: 2 } });
    t.socket().reply({ event: IpcChannel.ChatEvents, payload: { a: 3 } });
    expect(chat.mock.calls).toEqual([[{ a: 1 }], [{ a: 3 }]]);
    off();
    t.socket().reply({ event: IpcChannel.ChatEvents, profileId: 'p1', payload: { a: 4 } });
    expect(chat).toHaveBeenCalledTimes(2);
    offPty();
    expect(t.socket().sent).toHaveLength(3);
  });

  it('local は、画面の中だけで受け手に渡す。まだ受け手がいなければ、受け手が付いたときに渡す', () => {
    const t = setup();
    const api = t.transport.api(() => '', () => 'ja');
    t.transport.local(IpcChannel.SessionsSelect, 'early');
    const select = vi.fn();
    const off = api.subscribe(IpcChannel.SessionsSelect, select);
    expect(select.mock.calls).toEqual([['early']]);
    t.transport.local(IpcChannel.SessionsSelect, 'now');
    expect(select.mock.calls).toEqual([['early'], ['now']]);
    // 渡したものは、次に付いた受け手には渡さない
    off();
    const again = vi.fn();
    api.subscribe(IpcChannel.SessionsSelect, again);
    expect(again).not.toHaveBeenCalled();
  });

  it('切れたら、待っていた頼みを断り、券を取り直してつなぎ直す（多い知らせも頼み直す）', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const t = setup();
    void t.transport.start();
    const api = t.transport.api(() => '', () => 'ja');
    api.subscribe(IpcChannel.ShellData, vi.fn());
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    const waiting = api.invoke(IpcChannel.SessionsList);
    const first = t.socket();
    first.close();
    await expect(waiting).rejects.toThrow('disconnected');
    expect(t.connection).toHaveBeenLastCalledWith(false);
    await vi.advanceTimersByTimeAsync(600);
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(2));
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    expect(t.socket().sent[1]).toEqual({ type: 'subscribe', channels: [IpcChannel.ShellData] });
    // 前の接続の閉じる知らせが遅れて来ても、今の接続は切らない
    first.onclose?.();
    t.transport.stop();
  });

  it('つなぎ直したら、開いているセッションを送り直し、つなぎ直したことを知らせる（最初の接続では知らせない）', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const t = setup();
    void t.transport.start();
    t.transport.useProfile('p1');
    const api = t.transport.api(() => '', () => 'ja');
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    expect(t.reconnected).not.toHaveBeenCalled();
    api.send(IpcChannel.SessionsFocus, 'chat-a');
    t.socket().close();
    await vi.advanceTimersByTimeAsync(600);
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(2));
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    expect(t.socket().sent[1]).toMatchObject({ kind: 'send', channel: IpcChannel.SessionsFocus, args: ['chat-a'], profileId: 'p1', active: false });
    expect(t.reconnected).toHaveBeenCalledTimes(1);
    t.transport.stop();
  });

  it('つながる前にためた頼みは、握手の前に切れたら断って捨てる（あとで送らない）。数と古さに上限を置く', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const t = setup();
    void t.transport.start();
    const api = t.transport.api(() => '', () => 'ja');
    const early = api.invoke(IpcChannel.SessionsList);
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().close();
    await expect(early).rejects.toThrow('disconnected');
    await vi.advanceTimersByTimeAsync(600);
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(2));
    // 上限を超えた古いものから断る
    const many = Array.from({ length: QUEUE_MAX + 1 }, () => api.invoke(IpcChannel.SessionsList));
    for (const p of many) p.catch(() => {});
    await expect(many[0]).rejects.toThrow('disconnected');
    // つながったときに古すぎるものは送らずに断る
    t.clock.now += QUEUE_MS + 1;
    const fresh = api.invoke(IpcChannel.SessionsList);
    fresh.catch(() => {});
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    await expect(many[1]).rejects.toThrow('disconnected');
    expect(t.socket().sent.slice(1)).toEqual([expect.objectContaining({ channel: IpcChannel.SessionsList, id: QUEUE_MAX + 3 })]);
    t.transport.stop();
  });

  it('返事を待っている頼みが無くなるまで待つ（長くても決めた時間まで）', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const t = setup();
    void t.transport.start();
    const api = t.transport.api(() => '', () => 'ja');
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    await t.transport.idle();
    const listed = api.invoke(IpcChannel.SessionsList);
    let done = false;
    void t.transport.idle().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(false);
    t.socket().reply({ id: 1, ok: true, value: [] });
    await listed;
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
    // 返らなければ、決めた時間で待つのをやめる
    void api.invoke(IpcChannel.SessionsList).catch(() => {});
    let gaveUp = false;
    void t.transport.idle(300).then(() => (gaveUp = true));
    t.clock.now += 300;
    await vi.advanceTimersByTimeAsync(200);
    expect(gaveUp).toBe(true);
    t.transport.stop();
  });

  it('券を取れなければ、間をあけてやり直す。セッションが切れた（401）・束縛の鍵が無いときは、ログインの画面へ戻す', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const failing = setup({ ticket: 500 });
    void failing.transport.start();
    await vi.waitFor(() => expect(failing.calls).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(600);
    await vi.waitFor(() => expect(failing.calls).toHaveLength(4));
    failing.transport.stop();
    expect(FakeSocket.all).toHaveLength(0);

    for (const status of [{ begin: 401 }, { ticket: 401 }]) {
      const out = setup(status);
      void out.transport.start();
      await vi.waitFor(() => expect(out.signedOut).toHaveBeenCalledTimes(1));
    }
    sign.result = null;
    const noKey = setup();
    void noKey.transport.start();
    await vi.waitFor(() => expect(noKey.signedOut).toHaveBeenCalledTimes(1));
    const broken = setup({ begin: 500 });
    void broken.transport.start();
    await vi.waitFor(() => expect(broken.calls).toHaveLength(1));
    broken.transport.stop();
    await flush();
  });

  it('裏に回ったら、返事を待っている頼みが済んでから閉じ、つなぎ直さない。前に出たら、すぐにつなぎ直して読み直させる', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const t = setup();
    void t.transport.start();
    t.transport.useProfile('p1');
    const api = t.transport.api(() => '', () => 'ja');
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    const waiting = api.invoke(IpcChannel.SessionsList);
    const first = t.socket();
    const close = vi.spyOn(first, 'close');
    t.transport.suspend();
    await vi.advanceTimersByTimeAsync(300);
    // 返事を待っている間は閉じない
    expect(close).not.toHaveBeenCalled();
    first.reply({ id: 1, ok: true, value: [] });
    await expect(waiting).resolves.toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(close).toHaveBeenCalledTimes(1);
    // 裏にいる間は、つなぎ直さない
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    t.transport.resume();
    await vi.waitFor(() => expect(FakeSocket.all).toHaveLength(2));
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    expect(t.reconnected).toHaveBeenCalledTimes(1);
    t.transport.stop();
  });

  it('閉じる前に前に出たら、つなぎ直さずに読み直させる（裏にいる間は Mac が知らせを送らないため）', async () => {
    const t = setup();
    void t.transport.start();
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    const api = t.transport.api(() => '', () => 'ja');
    const waiting = api.invoke(IpcChannel.SessionsList);
    t.transport.suspend();
    t.transport.resume();
    expect(t.reconnected).toHaveBeenCalledTimes(1);
    t.socket().reply({ id: 1, ok: true, value: [] });
    await waiting;
    await flush();
    expect(FakeSocket.all).toHaveLength(1);
    t.transport.stop();
  });

  it('セッションの一覧の差分を当てて、一覧として渡す。一覧を頼むときは持っている印を添え、当てられなければ全部を頼み直す', async () => {
    const t = setup();
    void t.transport.start();
    t.transport.useProfile('p1');
    const api = t.transport.api(() => '', () => 'ja');
    const lists: unknown[] = [];
    api.subscribe(IpcChannel.SessionsChanged, (list) => lists.push(list));
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    const a = { id: 'a', updatedAt: 2 };
    const b = { id: 'b', updatedAt: 1 };
    const listed = api.invoke(IpcChannel.SessionsList);
    expect(t.socket().sent.at(-1)).not.toHaveProperty('listBase');
    t.socket().reply({ id: 1, ok: true, value: { $sessionsDiff: { base: '', version: 'v1', upsert: [a, b], remove: [] } } });
    await expect(listed).resolves.toEqual([a, b]);
    const b2 = { id: 'b', updatedAt: 3 };
    t.socket().reply({ event: IpcChannel.SessionsChanged, profileId: 'p1', payload: { $sessionsDiff: { base: 'v1', version: 'v2', upsert: [b2], remove: [] } } });
    expect(lists).toEqual([[b2, a]]);
    // 次に頼むときは、持っている一覧の印を添える
    const again = api.invoke(IpcChannel.SessionsList);
    expect(t.socket().sent.at(-1)).toMatchObject({ channel: IpcChannel.SessionsList, listBase: 'v2' });
    t.socket().reply({ id: 2, ok: true, value: { $sessionsDiff: { base: 'v2', version: 'v3', upsert: [], remove: ['a'] } } });
    await expect(again).resolves.toEqual([b2]);
    // 持っていない印の差分は当てず、印を添えずに全部を頼み直して、届いた一覧として渡す
    t.socket().reply({ event: IpcChannel.SessionsChanged, profileId: 'p1', payload: { $sessionsDiff: { base: 'v9', version: 'v10', upsert: [], remove: [] } } });
    const refetch = t.socket().sent.at(-1) as { id: number };
    expect(refetch).toMatchObject({ channel: IpcChannel.SessionsList });
    expect(refetch).not.toHaveProperty('listBase');
    t.socket().reply({ id: refetch.id, ok: true, value: { $sessionsDiff: { base: '', version: 'v11', upsert: [a], remove: [] } } });
    await flush();
    expect(lists).toEqual([[b2, a], [a]]);
    t.transport.stop();
  });

  it('書いている途中の文の差分を、前に受けたものに当てて渡す。食い違えば途中の文を渡さない。つなぎ直したら前に受けたものを捨てる', async () => {
    const t = setup();
    void t.transport.start();
    t.transport.useProfile('p1');
    const api = t.transport.api(() => '', () => 'ja');
    const partials: unknown[] = [];
    api.subscribe(IpcChannel.ChatEvents, (batch) => partials.push((batch as { partial?: unknown }).partial));
    await vi.waitFor(() => expect(t.socket().sent).toHaveLength(1));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    const chat = (partial: unknown) => ({ event: IpcChannel.ChatEvents, profileId: 'p1', payload: { sessionId: 'c', fromSeq: 0, events: [], live: true, partial } });
    t.socket().reply(chat([{ id: 'p', kind: 'text', text: 'パンは' }]));
    t.socket().reply(chat([{ id: 'p', kind: 'text', from: 3, add: '小麦' }]));
    t.socket().reply(chat([{ id: 'p', kind: 'text', from: 9, add: 'x' }]));
    expect(partials).toEqual([[{ id: 'p', kind: 'text', text: 'パンは' }], [{ id: 'p', kind: 'text', text: 'パンは小麦' }], undefined]);
    t.transport.stop();
  });

  it('縮めたものを戻せるなら、あいさつで伝える。縮めた伝文（バイナリ）は戻して読み、戻すのを待つ間に届いた伝文は、そのあとに読む（順を崩さない）', async () => {
    let release: () => void = () => {};
    const gunzip = (data: ArrayBuffer) => new Promise<string>((resolve) => (release = () => resolve(new TextDecoder().decode(data))));
    const t = setup({}, gunzip);
    void t.transport.start();
    t.transport.useProfile('p1');
    const api = t.transport.api(() => '', () => 'ja');
    const seen: unknown[] = [];
    api.subscribe(IpcChannel.UsageChanged, (value) => seen.push(value));
    await vi.waitFor(() => expect(t.socket().sent).toEqual([{ type: 'hello', ticket: 't2', gzip: true }]));
    t.socket().reply({ type: 'ready', profileIds: ['p1'], language: 'ja' });
    // 作り物の「縮めた」伝文は、文字をそのままバイト列にしたもの
    t.socket().replyBinary(new TextEncoder().encode(JSON.stringify({ event: IpcChannel.UsageChanged, payload: 'first' })).buffer as ArrayBuffer);
    t.socket().reply({ event: IpcChannel.UsageChanged, payload: 'second' });
    await flush();
    expect(seen).toEqual([]);
    release();
    await vi.waitFor(() => expect(seen).toEqual(['first', 'second']));
    // 待っているものが無くなったら、文字の伝文はすぐ読む
    t.socket().reply({ event: IpcChannel.UsageChanged, payload: 'third' });
    expect(seen).toEqual(['first', 'second', 'third']);
    t.transport.stop();
  });
});
