import { addTraffic } from './mode';
import { IpcChannel, type IpcEvent, type IpcInvoke, type IpcSend } from '@shared/ipc';
import type { ApiTransport } from '@shared/api-bindings';
import { REMOTE_CHANNELS } from '@shared/remote-channels';
import { REMOTE_EVENTS } from '@shared/remote-events';
import { signWithBinding, toBase64 } from './binding';
import type { PartialBlock } from '@shared/chat';
import type { ChatBatch, SessionSummary } from '@shared/ipc';
import { applySessionsDiff, decodePartial, isSessionsDiffWire, type SessionsDiff } from '@shared/remote-diff';

// スマホの画面の window.tanacode の運び役（Issue #464）。Mac の画面の preload（Electron の IPC）の代わりに、遠隔サーバーと WebSocket でやりとりする。
// - 券（1 回限り・30 秒）を取ってつなぐ: /api/ticket/begin で main の乱数を受け、束縛の鍵で署名して /api/ticket に送る → { type: 'hello', ticket }
// - 切れたら、券を取り直してつなぎ直す（少しずつ間をあける）。Cookie のセッションが切れていたら（401）、ログインの画面へ戻す
// - 頼みには、選んだプロファイルと、人の操作の印（active。押す・打つのあと少しの間だけ）を付ける。使わない時間は、印のある頼みでだけ数え直される
// - 遠隔では呼べないもの（表で same でないもの）は、送らずに手元で断る（知らせは捨てる）
// - Uint8Array は { "$bytes": "<base64>" } で運ぶ
// - セッションの一覧と、書いている途中の文は、Mac が差分で送る（remote-diff.ts）。ここで元の形に戻してから画面に渡す。
//   一覧を頼むときは、持っている一覧の印を添える（同じ印の一覧を Mac が覚えていれば、差分で返る）
// - 画面が裏に回ったら（suspend）、返事を待っている頼みが済むのを待って接続を閉じ、前に出る（resume）までつなぎ直さない
//   （裏にいる間は通知を Web Push で受けるだけにして、通信しない）。前に出たら、すぐにつなぎ直して、取りこぼした分を読み直させる

// 人の操作の印を付ける長さ（最後に押した・打ったときから）
export const ACTIVE_MS = 3000;
// つながる前にためておく頼みの数と古さの上限（長く切れていたあとに、古い操作を走らせない）
export const QUEUE_MAX = 100;
export const QUEUE_MS = 30 * 1000;
// つなぎ直したときに送り直すもの（main が接続ごとに覚えるもの。チャンネルごとに最後の 1 つ）: 開いているセッション・画面が前に出ているか
// （送り直さないと、裏にいる間につなぎ直したとき見ている扱いになり、通知が届かない）・開いているファイルの見張り・ウォークスルーを見ているか
const RESEND_ON_READY = new Set<string>([
  IpcChannel.SessionsFocus,
  IpcChannel.RemoteVisible,
  IpcChannel.WatchOpenFiles,
  IpcChannel.WalkthroughShown,
  IpcChannel.WalkthroughViewing,
]);
// 読むだけの頼み。同じ引数の頼みの返事を待っている間に、もう一度頼まれたら、送らずに同じ返事を返す（ファイルの変化の知らせが続くと、
// エクスプローラー・git の状態・開いているファイルが同じものを何度も読む。並行して動くセッションが多いと、頼みが増え続けるため）。
// 書き換える頼みは、まとめない（それぞれ送る）
const COALESCE = new Set<string>([
  IpcChannel.ListDir,
  IpcChannel.ReadFile,
  IpcChannel.GitState,
  IpcChannel.GitBaseline,
  IpcChannel.WorkspaceInfo,
  IpcChannel.WorkspaceClaudeSettings,
  IpcChannel.SessionsSnapshot,
]);
// つなぎ直すまでの間（失敗が続くと伸ばす）
const RETRY_MS = [500, 1000, 2000, 5000, 10000];

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; channel: string; profileId: string };
type Message = { channel: string; payload: unknown };

export type RemoteReady = { profileIds: string[]; language: 'ja' | 'en' };

export type RemoteTransportOptions = {
  // ログインの画面へ戻す（セッションが切れた・束縛の鍵が無い）
  onSignedOut: () => void;
  // つながっているか（画面に出す）
  onConnection?: (connected: boolean) => void;
  // 一度切れてから、つなぎ直した（切れていた間の知らせは届いていないので、画面は読み直す）
  onReconnected?: () => void;
  fetch?: typeof fetch;
  WebSocket?: typeof WebSocket;
  now?: () => number;
  // gzip で縮めた伝文を戻す（無ければ、ブラウザの DecompressionStream。それも無ければ、縮めたものを受けないと Mac に伝える）
  gunzip?: ((data: ArrayBuffer) => Promise<string>) | null;
};

// ブラウザの DecompressionStream で gzip を戻す（Safari 16.4 から）
const browserGunzip =
  typeof DecompressionStream === 'undefined'
    ? null
    : (data: ArrayBuffer) => new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).text();

const encode = (value: unknown): unknown =>
  value instanceof Uint8Array ? { $bytes: toBase64(value) } : Array.isArray(value) ? value.map(encode) : value;

const decode = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(decode);
  if (value === null || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if (typeof record.$bytes === 'string' && Object.keys(record).length === 1) return Uint8Array.from(atob(record.$bytes), (c) => c.charCodeAt(0));
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(record)) out[key] = decode(v);
  return out;
};

export class RemoteTransport {
  private socket: WebSocket | null = null;
  private ready = false;
  private profileId = '';
  private nextId = 1;
  private retry = 0;
  private stopped = false;
  // 画面が裏にいる間（つなぎ直さない）
  private suspended = false;
  // 券を取っている・つないでいる途中か（重ねてつながない）
  private connecting = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastInput = -Infinity;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();
  // 受け手が付く前に local で渡された知らせ（チャンネルごとに最後の 1 つ）
  private readonly held = new Map<string, unknown>();
  private readonly queue: { id: number | null; text: string; at: number }[] = [];
  private readonly resend = new Map<string, unknown[]>();
  // 返事を待っている読むだけの頼み（チャンネルと引数 → 送った頼みの返事と、待っている間に頼まれた分の、返ったあとに送り直す頼みの返事）
  private readonly inFlight = new Map<string, { current: Promise<unknown>; next: Promise<unknown> | null }>();
  private everReady = false;
  // Mac から受けたセッションの一覧と、その印（プロファイルごと。差分を当てる。つなぎ直しても持っておき、頼むときに印を添える）
  private readonly lists = new Map<string, { version: string; list: SessionSummary[] }>();
  // Mac から受けた書いている途中の文（プロファイルとセッションごと。差分を当てる。Mac は接続ごとに数えるので、つなぐたびに捨てる）
  private readonly partials = new Map<string, PartialBlock[]>();
  private readyWaiters: ((ready: RemoteReady) => void)[] = [];
  private readonly fetchImpl: typeof fetch;
  private readonly Socket: typeof WebSocket;
  private readonly now: () => number;
  private readonly gunzip: ((data: ArrayBuffer) => Promise<string>) | null;
  // 届いた伝文を、届いた順に読む（縮めたものを戻すのを待つ間に、あとの伝文を先に読まない）。待っているものが無ければ、すぐ読む
  private reading: Promise<void> = Promise.resolve();
  private unpacking = 0;

  constructor(private readonly options: RemoteTransportOptions) {
    this.fetchImpl = options.fetch ?? ((...args) => fetch(...args));
    this.Socket = options.WebSocket ?? WebSocket;
    this.now = options.now ?? Date.now;
    this.gunzip = options.gunzip === undefined ? browserGunzip : options.gunzip;
  }

  // 人が押した・打ったことを覚える（そのあと少しの間の頼みに、人の操作の印を付ける）
  markInput(): void {
    this.lastInput = this.now();
  }

  // つなぐ。最初につながったときの握手の返事（許したプロファイルと言語）を返す
  start(): Promise<RemoteReady> {
    const first = new Promise<RemoteReady>((resolve) => this.readyWaiters.push(resolve));
    void this.connect();
    return first;
  }

  // 頼みに付けるプロファイル（握手の返事の profileIds のうちの 1 つ）
  useProfile(profileId: string): void {
    this.profileId = profileId;
  }

  // 返事を待っている頼みが無くなるまで待つ（長くても timeout まで。読み込み直す前に、送った頼みを取りこぼさない）
  idle(timeout = 5000): Promise<void> {
    return new Promise((resolve) => {
      const started = this.now();
      const check = () => {
        if (this.pending.size === 0 || this.now() - started >= timeout) resolve();
        else setTimeout(check, 100);
      };
      check();
    });
  }

  stop(): void {
    this.stopped = true;
    this.socket?.close();
  }

  // 画面が裏に回った。返事を待っている頼みが済んだら（長くても idle の上限まで）、接続を閉じ、前に出るまでつなぎ直さない
  suspend(): void {
    if (this.stopped || this.suspended) return;
    this.suspended = true;
    this.clearRetry();
    void this.idle().then(() => {
      if (this.suspended) this.socket?.close();
    });
  }

  // 画面が前に出た。閉じていれば、すぐにつなぎ直す（つながったら onReconnected で読み直させる）。
  // 閉じる前に戻ったときも、裏にいる間は Mac が知らせを送っていないので、読み直させる
  resume(): void {
    if (this.stopped || !this.suspended) return;
    this.suspended = false;
    if (this.ready && this.socket) {
      if (this.everReady) this.options.onReconnected?.();
      return;
    }
    if (this.socket || this.connecting) return;
    this.clearRetry();
    this.retry = 0;
    void this.connect();
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  // window.tanacode を組み立てるための運び方
  api(pathForFile: ApiTransport['pathForFile'], language: ApiTransport['language']): ApiTransport {
    return {
      invoke: ((channel: keyof IpcInvoke, ...args: unknown[]) => this.call('invoke', channel, args)) as ApiTransport['invoke'],
      send: ((channel: keyof IpcSend, ...args: unknown[]) => void this.call('send', channel, args).catch(() => {})) as ApiTransport['send'],
      subscribe: ((channel: keyof IpcEvent, listener: (payload: unknown) => void) => this.on(channel, listener)) as ApiTransport['subscribe'],
      pathForFile,
      language,
    };
  }

  private call(kind: 'invoke' | 'send', channel: string, args: unknown[]): Promise<unknown> {
    // 遠隔では呼べないもの（Mac だけのもの・まだ置き換えていないもの）は、送らずに断る
    if (REMOTE_CHANNELS[channel as keyof typeof REMOTE_CHANNELS]?.use !== 'same') return Promise.reject(new Error(`${channel} is not available on remote`));
    if (kind === 'invoke' && COALESCE.has(channel)) return this.coalesce(channel, args);
    return this.send(kind, channel, args);
  }

  // 読むだけの頼みをまとめる。返事を待っている間に同じ頼みが来たら、すぐには送らず、返ったあとに 1 回だけ送り直し、
  // 待っている間に頼んだ側には、その送り直した返事を返す（先に送った頼みの返事は、頼まれたときより前の中身のことがあるため）。
  // 送り直しを待っている間にさらに頼まれたら、同じ送り直しにまとめる
  private coalesce(channel: string, args: unknown[]): Promise<unknown> {
    const key = `${channel}\0${JSON.stringify(args)}`;
    const entry = this.inFlight.get(key);
    if (entry) {
      entry.next ??= entry.current.then(
        () => this.send('invoke', channel, args),
        () => this.send('invoke', channel, args),
      );
      return entry.next;
    }
    const created = { current: this.send('invoke', channel, args), next: null as Promise<unknown> | null };
    this.inFlight.set(key, created);
    const settled = (done: Promise<unknown>) =>
      void done.then(
        () => advance(),
        () => advance(),
      );
    const advance = () => {
      if (!created.next) return void this.inFlight.delete(key);
      created.current = created.next;
      created.next = null;
      settled(created.current);
    };
    settled(created.current);
    return created.current;
  }

  // full: セッションの一覧を、印を添えずに頼む（全部が返る）
  private send(kind: 'invoke' | 'send', channel: string, args: unknown[], full = false): Promise<unknown> {
    const id = this.nextId++;
    const active = this.now() - this.lastInput < ACTIVE_MS;
    const profileId = this.profileId;
    const listBase = kind === 'invoke' && channel === IpcChannel.SessionsList && !full ? this.lists.get(profileId)?.version : undefined;
    const text = JSON.stringify({ id, kind, profileId, channel, args: args.map(encode), active, ...(listBase ? { listBase } : {}) });
    const result =
      kind === 'invoke'
        ? new Promise<unknown>((resolve, reject) => this.pending.set(id, { resolve, reject, channel, profileId }))
        : Promise.resolve(undefined);
    if (RESEND_ON_READY.has(channel)) this.resend.set(channel, args);
    this.write(text, id);
    return result;
  }

  // スマホの画面の中だけで、知らせを受け手に渡す（通知を押したときに、そのセッションを開かせるなど）。まだ受け手がいなければ、
  // 受け手が付いたときに渡す（画面を描く前に届いたとき）
  local(channel: keyof IpcEvent, payload: unknown): void {
    const set = this.listeners.get(channel);
    if (set && set.size > 0) {
      for (const listener of [...set]) listener(payload);
      return;
    }
    this.held.set(channel, payload);
  }

  private on(channel: string, listener: (payload: unknown) => void): () => void {
    const set = this.listeners.get(channel) ?? new Set();
    const added = set.size === 0;
    set.add(listener);
    this.listeners.set(channel, set);
    if (added && REMOTE_EVENTS[channel as keyof typeof REMOTE_EVENTS] === 'subscribe') this.sendSubscriptions();
    if (this.held.has(channel)) {
      const payload = this.held.get(channel);
      this.held.delete(channel);
      listener(payload);
    }
    return () => {
      set.delete(listener);
      if (set.size === 0) {
        this.listeners.delete(channel);
        if (REMOTE_EVENTS[channel as keyof typeof REMOTE_EVENTS] === 'subscribe') this.sendSubscriptions();
      }
    };
  }

  // 多い知らせ（subscribe）のうち、今受けたいものの全部を送る（遠隔サーバーは、毎回全部を置き換える）
  private sendSubscriptions(): void {
    const channels = [...this.listeners.keys()].filter((c) => REMOTE_EVENTS[c as keyof typeof REMOTE_EVENTS] === 'subscribe');
    this.write(JSON.stringify({ type: 'subscribe', channels }));
  }

  // つながっていれば送り、つながっていなければ、つながるまでためる（数に上限を置き、古いものから断る）
  private write(text: string, id: number | null = null): void {
    if (this.ready && this.socket) return this.socket.send(text);
    this.queue.push({ id, text, at: this.now() });
    while (this.queue.length > QUEUE_MAX) this.drop(this.queue.shift()!);
  }

  // ためていた頼みを送らずに捨てる（返事を待っていれば断る）
  private drop(entry: { id: number | null }): void {
    if (entry.id === null) return;
    this.pending.get(entry.id)?.reject(new Error('disconnected'));
    this.pending.delete(entry.id);
  }

  private async ticket(): Promise<string | 'signed-out' | null> {
    const post = (path: string, body: unknown) =>
      this.fetchImpl(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
    try {
      const begun = await post('/api/ticket/begin', {});
      if (begun.status === 401) return 'signed-out';
      if (!begun.ok) return null;
      const { challengeId, bindingChallenge } = (await begun.json()) as { challengeId: string; bindingChallenge: string };
      const bindingSignature = await signWithBinding(bindingChallenge);
      if (!bindingSignature) return 'signed-out';
      const res = await post('/api/ticket', { challengeId, bindingSignature });
      if (res.status === 401) return 'signed-out';
      if (!res.ok) return null;
      return ((await res.json()) as { ticket: string }).ticket;
    } catch {
      return null;
    }
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.suspended || this.connecting) return;
    this.connecting = true;
    const ticket = await this.ticket();
    this.connecting = false;
    if (ticket === 'signed-out') {
      this.stopped = true;
      this.options.onSignedOut();
      return;
    }
    if (!ticket) return this.later();
    // 券を取っている間に裏に回ったら、つながない（前に出たら resume がつなぐ）
    if (this.suspended) return;
    const url = new URL('/ws', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new this.Socket(url.toString());
    this.socket = socket;
    socket.binaryType = 'arraybuffer';
    // 大きい伝文を縮めて送ってよいと伝える（戻せるときだけ）
    socket.onopen = () => socket.send(JSON.stringify({ type: 'hello', ticket, ...(this.gunzip ? { gzip: true } : {}) }));
    socket.onmessage = (event) => {
      const data: unknown = event.data;
      if (typeof data === 'string') {
        addTraffic(data.length);
        if (this.unpacking === 0) this.received(data);
        else this.reading = this.reading.then(() => this.received(data));
        return;
      }
      // 縮めた伝文（バイナリ）。数えるのは届いた大きさ
      const bytes = data as ArrayBuffer;
      addTraffic(bytes.byteLength);
      const gunzip = this.gunzip;
      const text = gunzip ? gunzip(bytes).catch(() => null) : Promise.resolve(null);
      this.unpacking += 1;
      this.reading = this.reading.then(async () => {
        const plain = await text;
        this.unpacking -= 1;
        if (plain !== null && this.socket === socket) this.received(plain);
      });
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      const wasReady = this.ready;
      this.ready = false;
      if (wasReady) this.options.onConnection?.(false);
      // 返事を待っていた頼みは、つなぎ直しても返らないので断る。ためていた頼みも、断ったものを送らないよう捨てる
      for (const waiter of this.pending.values()) waiter.reject(new Error('disconnected'));
      this.pending.clear();
      this.queue.splice(0);
      this.later();
    };
  }

  private later(): void {
    if (this.stopped || this.suspended) return;
    const wait = RETRY_MS[Math.min(this.retry, RETRY_MS.length - 1)];
    this.retry += 1;
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, wait);
  }

  private received(text: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    if (message.type === 'ready') {
      this.ready = true;
      // 途中の文の差分は、接続ごと（Mac は新しい接続には全部を送る）
      this.partials.clear();
      this.retry = 0;
      this.options.onConnection?.(true);
      // つなぎ直したら、多い知らせと、接続ごとに覚えるもの（開いているセッション）を送り直してから、ためていたものを送る（古すぎるものは断る）
      if ([...this.listeners.keys()].some((c) => REMOTE_EVENTS[c as keyof typeof REMOTE_EVENTS] === 'subscribe')) this.sendSubscriptions();
      for (const [channel, args] of this.resend) this.socket?.send(JSON.stringify({ id: this.nextId++, kind: 'send', profileId: this.profileId, channel, args: args.map(encode), active: false }));
      const now = this.now();
      for (const queued of this.queue.splice(0)) {
        if (now - queued.at > QUEUE_MS) this.drop(queued);
        else this.socket?.send(queued.text);
      }
      const reconnected = this.everReady;
      this.everReady = true;
      if (reconnected) this.options.onReconnected?.();
      const ready: RemoteReady = { profileIds: Array.isArray(message.profileIds) ? (message.profileIds as string[]) : [], language: message.language === 'en' ? 'en' : 'ja' };
      for (const waiter of this.readyWaiters.splice(0)) waiter(ready);
      return;
    }
    if (typeof message.id === 'number') {
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.ok === true) {
        const value = decode(message.value);
        if (waiter.channel === IpcChannel.SessionsList && isSessionsDiffWire(value)) {
          // 持っている一覧に当てられなければ（印が食い違う）、全部を頼み直す
          const list = this.applyList(waiter.profileId, value.$sessionsDiff);
          waiter.resolve(list ?? this.send('invoke', IpcChannel.SessionsList, [], true));
        } else waiter.resolve(value);
      } else waiter.reject(new Error(typeof message.error === 'string' ? message.error : 'failed'));
      return;
    }
    if (typeof message.event === 'string') {
      // プロファイルの知らせは、選んだプロファイルのものだけを受ける（アプリ全体の知らせには profileId が無い）
      if (typeof message.profileId === 'string' && message.profileId !== this.profileId) return;
      const event: Message = { channel: message.event, payload: decode(message.payload) };
      if (event.channel === IpcChannel.SessionsChanged && isSessionsDiffWire(event.payload)) {
        const list = this.applyList(this.profileId, event.payload.$sessionsDiff);
        if (!list) {
          // 当てられなければ、全部を頼み直して、届いた一覧として渡す
          void this.send('invoke', IpcChannel.SessionsList, [], true).then(
            (full) => this.dispatch(IpcChannel.SessionsChanged, full),
            () => {},
          );
          return;
        }
        event.payload = list;
      }
      if (event.channel === IpcChannel.ChatEvents) event.payload = this.decodeChat(event.payload as ChatBatch);
      this.dispatch(event.channel, event.payload);
    }
  }

  private dispatch(channel: string, payload: unknown): void {
    for (const listener of [...(this.listeners.get(channel) ?? [])]) listener(payload);
  }

  // セッションの一覧の差分を、持っている一覧に当てる（当てられなければ null）
  private applyList(profileId: string, diff: SessionsDiff): SessionSummary[] | null {
    const have = this.lists.get(profileId);
    if (diff.base !== '' && have?.version !== diff.base) return null;
    const list = applySessionsDiff(diff.base === '' ? [] : have!.list, diff);
    this.lists.set(profileId, { version: diff.version, list });
    return list;
  }

  // 書いている途中の文の差分を、前に受けたものに当てる。食い違えば（起こらないはず）途中の文を渡さない（書き終わった文は、会話のイベントで届く）
  private decodeChat(batch: ChatBatch): ChatBatch {
    if (!batch.partial) return batch;
    const key = `${this.profileId}\n${batch.sessionId}`;
    const partial = decodePartial(this.partials.get(key), batch.partial);
    if (!partial) {
      this.partials.delete(key);
      const { partial: _, ...rest } = batch;
      return rest;
    }
    this.partials.set(key, partial);
    return { ...batch, partial };
  }
}
