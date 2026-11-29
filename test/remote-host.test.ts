import { describe, expect, it, vi } from 'vitest';
import { IpcChannel } from '@shared/ipc';
import { REMOTE_TICKET_MS, REMOTE_TICKETS_PER_SESSION, type HostMessage, type RemoteSession } from '@shared/remote-protocol';
import { RemoteHost, REMOTE_PARTIAL_MS, type ServerProcess } from '../src/main/remote-host';
import type { PartialBlock } from '@shared/chat';
import { decodePartial } from '@shared/remote-diff';

// main の側の、遠隔サーバーの持ち手（src/main/remote-host.ts）。遠隔サーバーを作り物にして、伝文を送り合う

const CONFIG = { port: 47413, publicOrigin: 'https://mac.example.ts.net', language: 'ja' as const };
const clock = { now: 1_000_000_000 };
const session = (over: Partial<RemoteSession> = {}): RemoteSession => ({ sessionId: 's1', tokenHash: 'ab', registrationId: 'r1', profileIds: ['default'], expiresAt: clock.now + 60 * 60 * 1000, lastActive: clock.now, ...over });

function setup(call: (...args: unknown[]) => Promise<unknown> = async () => 'ok') {
  const posted: HostMessage[] = [];
  let toHost: (message: unknown) => void = () => {};
  let exit: (code: number) => void = () => {};
  const child: ServerProcess = {
    post: (message) => posted.push(message),
    onMessage: (listener) => (toHost = listener),
    onExit: (listener) => (exit = listener),
    kill: vi.fn(),
  };
  const statuses: unknown[] = [];
  const log = vi.fn();
  const onLoginFailures = vi.fn();
  const callSpy = vi.fn(call);
  const connections: number[] = [];
  const auth = vi.fn((request: { op: string }) => {
    if (request.op === 'pair-begin') throw new Error('wrong code');
    return { challengeId: 'c', challenge: 'x' };
  });
  const host = new RemoteHost({ spawn: () => child, call: callSpy, onStatus: (status) => statuses.push(status), onConnections: (count) => connections.push(count), onLoginFailures, log, auth: auth as never }, () => clock.now);
  return { host, child, posted, statuses, connections, log, onLoginFailures, auth, call: callSpy, toHost: (m: unknown) => toHost(m), exit: (code: number) => exit(code) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('RemoteHost', () => {
  it('start で、持っているセッションを渡してから待ち受けを頼み、listening で様子を listening にする', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    expect(t.posted).toEqual([{ type: 'session-add', session: session() }, { type: 'credentials', credentials: [] }, { type: 'listen', config: CONFIG }]);
    t.toHost({ type: 'listening', port: 47413 });
    expect(t.host.current()).toEqual({ state: 'listening', port: 47413 });
  });

  it('ポートが使われていたら in-use、ほかの理由なら failed', () => {
    const t = setup();
    t.host.start(CONFIG);
    t.toHost({ type: 'listen-failed', reason: 'in-use', message: 'EADDRINUSE' });
    expect(t.host.current()).toEqual({ state: 'in-use', port: 47413 });
    t.toHost({ type: 'listen-failed', reason: 'other', message: 'boom' });
    expect(t.host.current()).toEqual({ state: 'failed', message: 'boom' });
  });

  it('形の違う伝文は使わずに記録する', () => {
    const t = setup();
    t.host.start(CONFIG);
    t.toHost({ type: 'listening', port: 'x' });
    t.toHost({ type: 'call', id: 1 });
    expect(t.log).toHaveBeenCalledTimes(2);
    expect(t.host.current()).toEqual({ state: 'starting' });
    // 本人確認の頼みの中身が違えば、待たせずに断る。番号の読めないもの・形の違う伝文には返さない
    const before = t.posted.length;
    t.toHost({ type: 'auth', id: 7, request: { op: 'pair-status', requestId: '' } });
    expect(t.posted.at(-1)).toEqual({ type: 'auth-result', id: 7, ok: false, error: 'malformed request' });
    for (const raw of [{ type: 'auth', id: 0 }, { type: 'auth', id: 1.5 }, { type: 'auth', id: '1' }, null, 'x']) t.toHost(raw);
    expect(t.posted.length).toBe(before + 1);
  });

  it('main が出していない・別のセッションの・使い回した・期限の切れた券の接続は、切らせる', () => {
    const t = setup();
    t.host.start(CONFIG);
    t.host.addSession(session());
    t.host.addSession(session({ sessionId: 's2', registrationId: 'r2' }));
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: 'forged' });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c1' });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: t.host.grantTicket('s2') });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c2' });
    const ticket = t.host.grantTicket('s1');
    t.toHost({ type: 'connected', clientId: 'c3', sessionId: 's1', ticket });
    expect(t.host.connectionCount()).toBe(1);
    t.toHost({ type: 'connected', clientId: 'c4', sessionId: 's1', ticket });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c4' });
    const late = t.host.grantTicket('s1');
    clock.now += REMOTE_TICKET_MS;
    t.toHost({ type: 'connected', clientId: 'c5', sessionId: 's1', ticket: late });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c5' });
    expect(t.host.connectionCount()).toBe(1);
  });

  it('1 つのセッションの券は 4 つまで（古いものから捨てる）。セッションを消すと、その券も捨てる', () => {
    const t = setup();
    t.host.start(CONFIG);
    t.host.addSession(session());
    const first = t.host.grantTicket('s1');
    for (let i = 0; i < REMOTE_TICKETS_PER_SESSION; i++) t.host.grantTicket('s1');
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: first });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c1' });
    const kept = t.host.grantTicket('s1');
    // 期限の切れた券は、次に出すときに捨てる。ほかのセッションの券は、セッションを消しても残す
    const old = t.host.grantTicket('s1');
    clock.now += REMOTE_TICKET_MS;
    t.host.addSession(session({ sessionId: 's2', registrationId: 'r2' }));
    const other = t.host.grantTicket('s2');
    t.toHost({ type: 'connected', clientId: 'c9', sessionId: 's1', ticket: old });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c9' });
    t.host.removeSession('s1');
    t.toHost({ type: 'connected', clientId: 'c8', sessionId: 's2', ticket: other });
    expect(t.host.connectionCount()).toBe(1);
    t.host.addSession(session());
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: kept });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c2' });
    // 生きているセッションの登録だけを返す
    expect(t.host.sessionRegistration('s1')).toBe('r1');
    expect(t.host.sessionRegistration('nope')).toBeNull();
  });

  it('ログインに続けて失敗した知らせを、Mac に渡す。接続の一覧と、全部のセッションを捨てる', () => {
    const t = setup();
    t.host.start(CONFIG);
    t.toHost({ type: 'login-failures', registrationId: 'r1' });
    expect(t.onLoginFailures).toHaveBeenCalledWith('r1');
    t.host.addSession(session());
    t.host.addSession(session({ sessionId: 's2', registrationId: 'r2' }));
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's2', ticket: t.host.grantTicket('s2') });
    expect(t.host.connectedRegistrations()).toEqual(['r1', 'r2']);
    t.host.removeAllSessions();
    expect(t.host.connectedRegistrations()).toEqual([]);
    expect(t.posted.filter((m) => m.type === 'session-remove')).toHaveLength(2);
  });

  it('知らないセッションの接続は、切らせる', () => {
    const t = setup();
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 'unknown', ticket: t.host.grantTicket('unknown') });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c1' });
    expect(t.host.connectionCount()).toBe(0);
  });

  it('頼みは、伝文の値ではなく接続の控えから呼び出し元を組み立てて渡し、返事を返す', async () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'call', id: 3, clientId: 'c1', profileId: 'default', kind: 'invoke', channel: IpcChannel.SessionsList, args: [] });
    await flush();
    expect(t.call).toHaveBeenCalledWith({ kind: 'remote', profileId: 'default', clientId: 'c1', registrationId: 'r1' }, IpcChannel.SessionsList, []);
    expect(t.posted.at(-1)).toEqual({ type: 'result', id: 3, clientId: 'c1', ok: true, value: 'ok' });
  });

  it('許していないプロファイルへの頼みは、受け口を呼ばずに断る', async () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'call', id: 4, clientId: 'c1', profileId: 'other', kind: 'invoke', channel: IpcChannel.SessionsList, args: [] });
    await flush();
    expect(t.call).not.toHaveBeenCalled();
    expect(t.posted.at(-1)).toMatchObject({ type: 'result', id: 4, ok: false });
  });

  it('受け口が投げたら、理由を返す。知らせ（send）には返事を返さない', async () => {
    const t = setup(async () => {
      throw new Error('だめ');
    });
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'call', id: 5, clientId: 'c1', profileId: 'default', kind: 'invoke', channel: 'x', args: [] });
    t.toHost({ type: 'call', id: 6, clientId: 'c1', profileId: 'default', kind: 'send', channel: 'x', args: [] });
    await flush();
    expect(t.posted.filter((m) => m.type === 'result')).toEqual([{ type: 'result', id: 5, clientId: 'c1', ok: false, error: 'だめ' }]);
  });

  it('知らない接続からの頼みは、切らせる', async () => {
    const t = setup();
    t.host.start(CONFIG);
    t.toHost({ type: 'call', id: 1, clientId: 'ghost', profileId: 'default', kind: 'invoke', channel: 'x', args: [] });
    await flush();
    expect(t.call).not.toHaveBeenCalled();
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'ghost' });
  });

  it('知らせは、そのプロファイルを許した接続にだけ送る。Mac だけのものは送らない', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.addSession(session({ sessionId: 's2', profileIds: ['work'] }));
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's2', ticket: t.host.grantTicket('s2') });
    t.posted.length = 0;
    t.host.emit('default', IpcChannel.SessionsChanged, []);
    t.host.emit('default', IpcChannel.McpSettingsOpen, undefined);
    expect(t.posted).toEqual([{ type: 'event', clientIds: ['c1'], channel: IpcChannel.SessionsChanged, payload: { $sessionsDiff: expect.objectContaining({ base: '', upsert: [], remove: [] }) }, profileId: 'default' }]);
  });

  it('1 つの接続にだけ送る（ミラーリングの絵）。そのプロファイルを許していない・知らない接続には送らない。接続の登録を読める', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.addSession(session({ sessionId: 's2', registrationId: 'r2', profileIds: ['work'] }));
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's2', ticket: t.host.grantTicket('s2') });
    t.posted.length = 0;
    const frame = { data: 'jpeg', width: 390, height: 844 };
    expect(t.host.emitToClient('c1', 'default', IpcChannel.BrowserMirrorFrame, frame)).toBe(true);
    expect(t.host.emitToClient('c2', 'default', IpcChannel.BrowserMirrorFrame, frame)).toBe(false);
    expect(t.host.emitToClient('ghost', 'default', IpcChannel.BrowserMirrorFrame, frame)).toBe(false);
    expect(t.posted).toEqual([{ type: 'event', clientIds: ['c1'], channel: IpcChannel.BrowserMirrorFrame, payload: frame, profileId: 'default' }]);
    expect(t.host.registrationOf('c2')).toBe('r2');
    expect(t.host.registrationOf('ghost')).toBe('');
  });

  it('その登録の接続のどれかが、前に出ていてそのセッションを開いていれば、見ている（通知を出さない）', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    expect(t.host.viewing('r1', 'chat-a')).toBe(false);
    t.host.setFocus('c1', 'chat-a');
    expect(t.host.viewing('r1', 'chat-a')).toBe(true);
    expect(t.host.viewing('r1', 'chat-b')).toBe(false);
    expect(t.host.viewing('other', 'chat-a')).toBe(false);
    t.host.setVisible('c1', false);
    expect(t.host.viewing('r1', 'chat-a')).toBe(false);
    t.host.setVisible('ghost', true);
    t.host.setVisible('c1', true);
    expect(t.host.viewing('r1', 'chat-a')).toBe(true);
  });

  it('書いている途中の文だけの知らせは、セッションごとに 300ms に 1 回までにまとめる。イベントのある知らせの前に、残しているものを先に送る', () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.host.addSession(session());
      t.host.start(CONFIG);
      t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
      t.host.setFocus('c1', 'chat-a');
      t.posted.length = 0;
      const partial = (text: string, sessionId = 'chat-a') => ({ sessionId, fromSeq: 5, events: [], live: true, partial: [{ id: 'p', kind: 'text', text }] }) as never;
      // 途中の文は、前に送ったものとの差分で届くので、スマホの運び役と同じに戻して見る
      const sent = () => {
        let prev: PartialBlock[] | undefined;
        return t.posted.map((m) => {
          const payload = (m as { payload: { partial?: unknown[]; events: unknown[] } }).payload;
          if (!payload.partial) return `events:${payload.events.length}`;
          prev = decodePartial(prev, payload.partial) ?? undefined;
          return prev?.[0]?.text;
        });
      };
      t.host.emit('default', IpcChannel.ChatEvents, partial('あ'));
      t.host.emit('default', IpcChannel.ChatEvents, partial('あい'));
      t.host.emit('default', IpcChannel.ChatEvents, partial('あいう'));
      // ほかのセッションは、別に数える（開いていないので送らない）
      t.host.emit('default', IpcChannel.ChatEvents, partial('別', 'chat-b'));
      expect(sent()).toEqual(['あ']);
      vi.advanceTimersByTime(REMOTE_PARTIAL_MS);
      expect(sent()).toEqual(['あ', 'あいう']);
      // 間が明けたあとも、続けて届けば、また間を置く
      t.host.emit('default', IpcChannel.ChatEvents, partial('あいうえ'));
      expect(sent()).toEqual(['あ', 'あいう']);
      // イベントのある知らせが来たら、残しているものを先に送ってから送る
      t.host.emit('default', IpcChannel.ChatEvents, { sessionId: 'chat-a', fromSeq: 5, events: [{ type: 'assistant-text', text: 'あいうえお' }], live: true } as never);
      expect(sent()).toEqual(['あ', 'あいう', 'あいうえ', 'events:1']);
      // 残しているものが無ければ、そのまま送る。間も解く
      vi.advanceTimersByTime(REMOTE_PARTIAL_MS);
      t.host.emit('default', IpcChannel.ChatEvents, partial('次'));
      expect(sent()).toEqual(['あ', 'あいう', 'あいうえ', 'events:1', '次']);
      vi.advanceTimersByTime(REMOTE_PARTIAL_MS);
      expect(sent()).toHaveLength(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('その接続が頼んだことの知らせ（except）は、その接続には送らない。つながっている接続の id を返す', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    expect(t.host.clientIds()).toEqual(['c1', 'c2']);
    t.posted.length = 0;
    const opened = { owner: 'x', id: 'shell-1', name: 'zsh', task: false };
    t.host.emit('default', IpcChannel.ShellOpened, opened, 'c1');
    t.host.emit('default', IpcChannel.ShellOpened, opened, 'mac');
    expect(t.posted).toEqual([
      { type: 'event', clientIds: ['c2'], channel: IpcChannel.ShellOpened, payload: opened, profileId: 'default' },
      { type: 'event', clientIds: ['c1', 'c2'], channel: IpcChannel.ShellOpened, payload: opened, profileId: 'default' },
    ]);
  });

  it('チャットの知らせは、その接続が開いているセッションの分だけ送る。知らない接続の開いているセッションは覚えない', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.host.setFocus('c1', 'chat-a');
    t.host.setFocus('ghost', 'chat-a');
    // 接続のセッションに許したプロファイル（知らない接続なら空）
    expect(t.host.profileIdsOf('c1')).toEqual(['default']);
    expect(t.host.profileIdsOf('ghost')).toEqual([]);
    t.posted.length = 0;
    const batch = (sessionId: string) => ({ sessionId, fromSeq: 0, events: [], live: true });
    t.host.emit('default', IpcChannel.ChatEvents, batch('chat-a'));
    t.host.emit('default', IpcChannel.ChatEvents, batch('chat-b'));
    expect(t.posted).toEqual([{ type: 'event', clientIds: ['c1'], channel: IpcChannel.ChatEvents, payload: batch('chat-a'), profileId: 'default' }]);
    // どれも開いていなければ、送らない
    t.host.setFocus('c1', null);
    t.host.emit('default', IpcChannel.ChatEvents, batch('chat-a'));
    expect(t.posted).toHaveLength(1);
  });

  it('開いているセッションの画面にしか出さない知らせ（ステータスライン・読んだファイル・タスク・ワークフロー・サブエージェント）も、開いているセッションの分だけ送る。質問などは全部送る', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.host.setFocus('c1', 'chat-a');
    t.posted.length = 0;
    const status = (sessionId: string) => ({ sessionId, info: {} as never });
    t.host.emit('default', IpcChannel.StatusLineChanged, status('chat-a'));
    t.host.emit('default', IpcChannel.StatusLineChanged, status('chat-b'));
    t.host.emit('default', IpcChannel.TasksBashChanged, { sessionId: 'chat-b', tasks: [] });
    t.host.emit('default', IpcChannel.WorkflowsChanged, { sessionId: 'chat-b', runs: [] });
    t.host.emit('default', IpcChannel.SubagentsChanged, { sessionId: 'chat-b', runs: [] });
    t.host.emit('default', IpcChannel.KnowledgeChanged, { sessionId: 'chat-b', knowledge: {} as never });
    expect(t.posted.map((p) => (p as { payload: { sessionId: string } }).payload.sessionId)).toEqual(['chat-a']);
    // 答え待ちの数などに使う質問は、開いていないセッションの分も送る
    t.host.emit('default', IpcChannel.QuestionChanged, { sessionId: 'chat-b', question: null });
    expect(t.posted).toHaveLength(2);
  });

  it('多い知らせ（subscribe）は、頼んだ接続にだけ送る。subscribe でないチャンネルは頼めない', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.posted.length = 0;
    t.host.emit('default', IpcChannel.PtyData, { sessionId: 'a', data: 'x' });
    expect(t.posted).toEqual([]);
    t.toHost({ type: 'subscribe', clientId: 'c1', channels: [IpcChannel.PtyData, IpcChannel.McpSettingsOpen] });
    t.host.emit('default', IpcChannel.PtyData, { sessionId: 'a', data: 'x' });
    t.host.emit('default', IpcChannel.McpSettingsOpen, undefined);
    expect(t.posted).toEqual([{ type: 'event', clientIds: ['c1'], channel: IpcChannel.PtyData, payload: { sessionId: 'a', data: 'x' }, profileId: 'default' }]);
  });

  it('アプリ全体の知らせ（emitAll）は、どの接続にも 1 回ずつ送る', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.addSession(session({ sessionId: 's2', profileIds: ['work', 'default'] }));
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's2', ticket: t.host.grantTicket('s2') });
    t.posted.length = 0;
    t.host.emitAll(IpcChannel.ClaudeVersionChanged, null as never);
    expect(t.posted).toEqual([{ type: 'event', clientIds: ['c1', 'c2'], channel: IpcChannel.ClaudeVersionChanged, payload: null }]);
  });

  it('アプリ全体の知らせも、Mac だけのものは送らない。接続が無ければ何も送らない', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.posted.length = 0;
    t.host.emitAll(IpcChannel.ClaudeVersionChanged, null as never);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.host.emitAll(IpcChannel.AppUpdateChecked, undefined);
    expect(t.posted).toEqual([]);
  });

  it('遠隔サーバーが待ち受けをやめたら（closed）、接続の控えを消す', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'closed' });
    expect(t.host.connectionCount()).toBe(0);
  });

  it('アプリ全体の多い知らせ（subscribe）は、頼んだ接続にだけ送る', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'subscribe', clientId: 'c2', channels: [IpcChannel.SystemStats] });
    t.toHost({ type: 'subscribe', clientId: 'ghost', channels: [IpcChannel.SystemStats] });
    t.posted.length = 0;
    t.host.emitAll(IpcChannel.SystemStats, null as never);
    t.toHost({ type: 'subscribe', clientId: 'c2', channels: [] });
    t.host.emitAll(IpcChannel.SystemStats, null as never);
    expect(t.posted).toEqual([{ type: 'event', clientIds: ['c2'], channel: IpcChannel.SystemStats, payload: null }]);
  });

  it('セッションを消しても、ほかのセッションの接続は残す', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.addSession(session({ sessionId: 's2' }));
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's2', ticket: t.host.grantTicket('s2') });
    t.host.removeSession('s1');
    expect(t.host.connectionCount()).toBe(1);
  });

  it('止めたあとの古い遠隔サーバーからの伝文と終わりは、受けない', () => {
    const t = setup();
    t.host.start(CONFIG);
    t.host.stop();
    t.toHost({ type: 'listening', port: 1 });
    t.exit(1);
    expect(t.host.current()).toEqual({ state: 'off' });
  });

  it('始める前にポートが使われていると知らされたら、ポートは 0 にする', () => {
    const t = setup();
    t.host.start(CONFIG);
    (t.host as unknown as { config: null }).config = null;
    t.toHost({ type: 'listen-failed', reason: 'in-use', message: 'x' });
    expect(t.host.current()).toEqual({ state: 'in-use', port: 0 });
  });

  it('受け口が Error でないものを投げても、文字にして返す', async () => {
    const t = setup(async () => {
      throw 'だめ';
    });
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'call', id: 9, clientId: 'c1', profileId: 'default', kind: 'invoke', channel: 'x', args: [] });
    await flush();
    expect(t.posted.at(-1)).toEqual({ type: 'result', id: 9, clientId: 'c1', ok: false, error: 'だめ' });
  });

  it('本人確認の頼みは auth に渡し、返事を返す。投げたら理由を返す', () => {
    const t = setup();
    t.host.start(CONFIG);
    t.posted.length = 0;
    t.toHost({ type: 'auth', id: 1, request: { op: 'challenge', purpose: 'login' } });
    t.toHost({ type: 'auth', id: 2, request: { op: 'pair-begin', code: '12345678' } });
    t.toHost({ type: 'auth', id: 3, request: { op: 'nope' } });
    expect(t.posted).toEqual([
      { type: 'auth-result', id: 1, ok: true, value: { challengeId: 'c', challenge: 'x' } },
      { type: 'auth-result', id: 2, ok: false, error: 'wrong code' },
      // 知らない頼みは、auth に渡さずに断る
      { type: 'auth-result', id: 3, ok: false, error: 'malformed request' },
    ]);
  });

  it('パスキーの一覧を、遠隔サーバーに送り直す。取り消した登録のセッションは消す', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.addSession(session({ sessionId: 's2', registrationId: 'r2' }));
    t.host.start(CONFIG);
    t.posted.length = 0;
    t.host.setCredentials([{ registrationId: 'r1', credentialId: 'c', publicKey: 'p', counter: 0 }]);
    t.host.removeRegistration('r1');
    expect(t.posted).toEqual([
      { type: 'credentials', credentials: [{ registrationId: 'r1', credentialId: 'c', publicKey: 'p', counter: 0 }] },
      { type: 'session-remove', sessionId: 's1' },
    ]);
  });

  it('セッションを消すと、その接続の控えを消し、遠隔サーバーにも知らせる', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.host.removeSession('s1');
    expect(t.host.connectionCount()).toBe(0);
    expect(t.posted.at(-1)).toEqual({ type: 'session-remove', sessionId: 's1' });
  });

  it('遠隔サーバーが落ちたら、起動し直さずに failed にし、接続の控えを消す', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.exit(1);
    expect(t.host.current()).toMatchObject({ state: 'failed' });
    expect(t.host.connectionCount()).toBe(0);
    t.host.emit('default', IpcChannel.SessionsChanged, []);
    expect(t.posted.filter((m) => m.type === 'event')).toEqual([]);
  });

  it('stop で、待ち受けをやめて遠隔サーバーを止め、セッションも捨てる（入れ直したら、ログインし直す）', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.host.stop();
    expect(t.posted.at(-1)).toEqual({ type: 'close' });
    expect(t.child.kill).toHaveBeenCalled();
    expect(t.host.current()).toEqual({ state: 'off' });
    t.posted.length = 0;
    t.host.start(CONFIG);
    expect(t.posted).toEqual([{ type: 'credentials', credentials: [] }, { type: 'listen', config: CONFIG }]);
  });

  it('始め直すと、接続の控えを消し、期限の切れたセッションは送らない。送るセッションは、最後の操作の時刻のまま', async () => {
    const t = setup();
    t.host.addSession(session());
    t.host.addSession(session({ sessionId: 's2', lastActive: clock.now - 31 * 60 * 1000 }));
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'call', id: 1, clientId: 'c1', profileId: 'default', kind: 'send', channel: 'x', args: [], active: true });
    await flush();
    clock.now += 5 * 60 * 1000;
    // 人の操作の印の無い頼み（画面を開いただけの読み取り）では、延ばさない
    t.toHost({ type: 'call', id: 2, clientId: 'c1', profileId: 'default', kind: 'send', channel: 'x', args: [], active: false });
    await flush();
    t.posted.length = 0;
    t.host.start(CONFIG);
    expect(t.host.connectionCount()).toBe(0);
    expect(t.posted).toHaveLength(3);
    expect(t.posted[0]).toMatchObject({ type: 'session-add', session: { sessionId: 's1', lastActive: clock.now - 5 * 60 * 1000 } });
    expect(t.posted[2]).toEqual({ type: 'listen', config: CONFIG });
  });

  it('遠隔サーバーが期限でセッションを捨てたら、main も控えから消す', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'session-expired', sessionId: 's1' });
    expect(t.host.connectionCount()).toBe(0);
    t.posted.length = 0;
    t.host.start(CONFIG);
    expect(t.posted).toEqual([{ type: 'credentials', credentials: [] }, { type: 'listen', config: CONFIG }]);
  });

  it('main でも、使わない時間と期限を確かめる（遠隔サーバーを信じきらない）', async () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    clock.now += 31 * 60 * 1000;
    t.toHost({ type: 'call', id: 1, clientId: 'c1', profileId: 'default', kind: 'invoke', channel: 'x', args: [] });
    await flush();
    expect(t.call).not.toHaveBeenCalled();
    expect(t.posted).toContainEqual({ type: 'session-remove', sessionId: 's1' });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c1' });
  });

  it('もうある接続の id で connected が届いたら、付け替えずに切らせる', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.addSession(session({ sessionId: 's2', profileIds: ['work'] }));
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's2', ticket: t.host.grantTicket('s2') });
    expect(t.posted.at(-1)).toEqual({ type: 'disconnect', clientId: 'c1' });
    t.host.emit('work', IpcChannel.SessionsChanged, []);
    expect(t.posted.filter((m) => m.type === 'event')).toEqual([]);
  });

  it('つながっている数が変わったら知らせる', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'disconnected', clientId: 'c1' });
    expect(t.connections).toEqual([1, 0]);
  });

  it('遠隔への送りが失敗しても、投げずに記録する（Mac の画面への知らせを止めない）', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.child.post = () => {
      throw new Error('closed');
    };
    expect(() => t.host.emit('default', IpcChannel.SessionsChanged, [])).not.toThrow();
    expect(() => t.host.emitAll(IpcChannel.ClaudeVersionChanged, null as never)).not.toThrow();
    expect(t.log).toHaveBeenCalledTimes(2);
  });

  it('裏にいる接続（visible でない）には、知らせを送らない。前に出たら、また送る', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.host.setFocus('c1', 'chat-a');
    t.host.setVisible('c1', false);
    t.posted.length = 0;
    t.host.emit('default', IpcChannel.QuestionChanged, { sessionId: 'chat-a', question: null } as never);
    t.host.emit('default', IpcChannel.ChatEvents, { sessionId: 'chat-a', fromSeq: 0, events: [{ type: 'turn-end' }], live: true });
    t.host.emitAll(IpcChannel.ClaudeVersionChanged, null as never);
    expect(t.posted.map((m) => (m as { clientIds: string[] }).clientIds)).toEqual([['c2'], ['c2']]);
    t.host.setVisible('c1', true);
    t.posted.length = 0;
    t.host.emit('default', IpcChannel.QuestionChanged, { sessionId: 'chat-a', question: null } as never);
    expect(t.posted.map((m) => (m as { clientIds: string[] }).clientIds)).toEqual([['c1', 'c2']]);
  });

  it('セッションの一覧は、接続ごとに前に送ったものとの差分で送る', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    const a = { id: 'a', updatedAt: 2, state: 'idle' } as never;
    const b = { id: 'b', updatedAt: 1, state: 'idle' } as never;
    const diffs = () => t.posted.filter((m) => m.type === 'event').map((m) => (m as { payload: { $sessionsDiff: unknown } }).payload.$sessionsDiff);
    t.posted.length = 0;
    t.host.emit('default', IpcChannel.SessionsChanged, [a, b]);
    // 途中からつないだ接続には、全部
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    const working = { id: 'b', updatedAt: 1, state: 'working' } as never;
    t.host.emit('default', IpcChannel.SessionsChanged, [a, working]);
    const [first, toC1, toC2] = diffs() as { base: string; version: string; upsert: { id: string }[]; remove: string[] }[];
    expect(first).toMatchObject({ base: '', upsert: [a, b], remove: [] });
    expect(toC1).toMatchObject({ base: first.version, upsert: [working], remove: [] });
    expect(toC2).toMatchObject({ base: '', upsert: [a, working] });
  });

  it('一覧の頼みに、スマホが持っている一覧の印が添えてあれば、前の接続に送った最後の一覧との差分で返す。知らない印なら全部', async () => {
    let list: unknown[] = [{ id: 'a', updatedAt: 2 }, { id: 'b', updatedAt: 1 }];
    const t = setup(async () => list);
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'call', id: 1, clientId: 'c1', profileId: 'default', kind: 'invoke', channel: IpcChannel.SessionsList, args: [] });
    await flush();
    const reply = () => (t.posted.at(-1) as { value: { $sessionsDiff: { base: string; version: string; upsert: unknown[] } } }).value.$sessionsDiff;
    const first = reply();
    expect(first).toMatchObject({ base: '', upsert: list });
    // 裏に回って切れ、つなぎ直した
    t.toHost({ type: 'disconnected', clientId: 'c1' });
    list = [{ id: 'a', updatedAt: 2 }, { id: 'b', updatedAt: 1, title: '新' }];
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'call', id: 2, clientId: 'c2', profileId: 'default', kind: 'invoke', channel: IpcChannel.SessionsList, args: [], listBase: first.version });
    await flush();
    const second = reply();
    expect(second).toMatchObject({ base: first.version, upsert: [list[1]], remove: [] });
    t.toHost({ type: 'call', id: 3, clientId: 'c2', profileId: 'default', kind: 'invoke', channel: IpcChannel.SessionsList, args: [], listBase: 'unknown' });
    await flush();
    expect(reply()).toMatchObject({ base: '', upsert: list });
  });

  it('書いている途中の文は、接続ごとに前に送ったものの続きだけを送る（途中から開いた接続には全部）', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.host.setFocus('c1', 'chat-a');
    const batch = (text: string) => ({ sessionId: 'chat-a', fromSeq: 1, events: [{ type: 'info', id: 'i', text: '' }], live: true, partial: [{ id: 'p', kind: 'text', text }] }) as never;
    t.posted.length = 0;
    t.host.emit('default', IpcChannel.ChatEvents, batch('パンは'));
    t.host.setFocus('c2', 'chat-a');
    t.host.emit('default', IpcChannel.ChatEvents, batch('パンは小麦'));
    const partials = t.posted.map((m) => [(m as { clientIds: string[] }).clientIds, (m as { payload: { partial: unknown } }).payload.partial]);
    expect(partials).toEqual([
      [['c1'], [{ id: 'p', kind: 'text', text: 'パンは' }]],
      [['c1'], [{ id: 'p', kind: 'text', from: 3, add: '小麦' }]],
      [['c2'], [{ id: 'p', kind: 'text', text: 'パンは小麦' }]],
    ]);
  });

  it('チェックリストは、開いているセッションの分だけ中身を送り、ほかの接続には未読の数だけを送る', () => {
    const t = setup();
    t.host.addSession(session());
    t.host.start(CONFIG);
    t.toHost({ type: 'connected', clientId: 'c1', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.toHost({ type: 'connected', clientId: 'c2', sessionId: 's1', ticket: t.host.grantTicket('s1') });
    t.host.setFocus('c1', 'chat-a');
    t.posted.length = 0;
    const reply = { kind: 'reply', author: 'claude', text: '済み', at: 2 };
    const lists = [{ id: 'l', name: 'やること', description: '', nextNumber: 2, createdBy: 'human', createdAt: 0, cards: [{ id: 'c', number: 1, title: 't', body: '', checked: false, createdBy: 'human', createdAt: 0, updatedAt: 0, thread: [reply], readByHuman: 1, readByClaude: 1 }] }];
    t.host.emit('default', IpcChannel.ChecklistChanged, { sessionId: 'chat-a', lists } as never);
    expect(t.posted).toEqual([
      { type: 'event', clientIds: ['c2'], channel: IpcChannel.ChecklistChanged, payload: { sessionId: 'chat-a', unread: 1 }, profileId: 'default' },
      { type: 'event', clientIds: ['c1'], channel: IpcChannel.ChecklistChanged, payload: { sessionId: 'chat-a', lists }, profileId: 'default' },
    ]);
  });
});
