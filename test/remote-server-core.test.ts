import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { RemoteSession, ServerMessage } from '@shared/remote-protocol';
import { CUT_CALLS_PER_10S, GZIP_MIN_BYTES, IDLE_MS, MAX_CALLS_PER_10S, MAX_TICKETS_PER_SESSION, RemoteServerCore, SESSION_COOKIE, TICKET_MS } from '../src/main/remote-server-core';

// 遠隔サーバーの中身（src/main/remote-server-core.ts）を、本物の HTTP・WebSocket で動かす（127.0.0.1 の空いたポート）

const ORIGIN = 'https://mac.example.ts.net';
const HOST = 'mac.example.ts.net';
const TOKEN = 'secret-token';
// 期限は now から数える。サーバーの時計（start の clock）で判定するテストでは、now に clock.now を渡す
// （本物の時計とずれると、期限のちょうど境目を確かめるテストが、ずれの分だけ通ったり落ちたりする）
const session = (over: Partial<RemoteSession> = {}, now = Date.now()): RemoteSession => ({
  sessionId: 's1',
  tokenHash: createHash('sha256').update(TOKEN).digest('hex'),
  registrationId: 'r1',
  profileIds: ['default'],
  expiresAt: now + 60 * 60 * 1000,
  lastActive: now,
  ...over,
});

type Started = { core: RemoteServerCore; port: number; posted: ServerMessage[]; clock: { now: number }; main: { refuse: boolean; failCall: boolean } };
let current: Started | null = null;

afterEach(() => {
  current?.core.handle({ type: 'close' });
  current = null;
});

async function start(appRoot: string | null = null): Promise<Started> {
  const posted: ServerMessage[] = [];
  const clock = { now: Date.now() };
  // main の代わりに、本人確認の頼みに答える（券の乱数と券。refuse なら断る）
  // failCall: main へ頼みを渡すところで投げる（プロセスの間の複製に失敗したときの代わり）
  const main = { refuse: false, failCall: false };
  const core: RemoteServerCore = new RemoteServerCore((message) => {
    if (main.failCall && message.type === 'call') throw new RangeError('Maximum call stack size exceeded');
    posted.push(message);
    if (message.type !== 'auth') return;
    const { id, request } = message;
    setImmediate(() => {
      if (main.refuse) return core.handle({ type: 'auth-result', id, ok: false, error: 'refused' });
      if (request.op === 'challenge') return core.handle({ type: 'auth-result', id, ok: true, value: { challengeId: 'cid', challenge: 'bc' } });
      if (request.op === 'ticket' && request.bindingSignature === 'signed') return core.handle({ type: 'auth-result', id, ok: true, value: { ticket: randomBytes(16).toString('base64url') } });
      core.handle({ type: 'auth-result', id, ok: false, error: 'bad' });
    });
  }, () => clock.now, appRoot);
  core.handle({ type: 'session-add', session: session({}, clock.now) });
  core.handle({ type: 'listen', config: { port: 0, publicOrigin: ORIGIN, language: 'ja' } });
  const port = await waitFor(() => {
    const listening = posted.find((m) => m.type === 'listening');
    return listening?.type === 'listening' ? listening.port : undefined;
  });
  current = { core, port, posted, clock, main };
  return current;
}

async function waitFor<T>(get: () => T | undefined, timeout = 2000): Promise<T> {
  const until = Date.now() + timeout;
  for (;;) {
    const value = get();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error('待ちきれませんでした');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

// 頼みを送る。何も返さずに切られたら status: null
function send(port: number, method: string, path: string, headers: Record<string, string>, payload?: string): Promise<{ status: number | null; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? null, headers: res.headers, body }));
    });
    req.on('error', () => resolve({ status: null, headers: {}, body: '' }));
    req.end(payload);
  });
}

// 中身をバイト列のまま受ける（圧縮した応答を読む）
function sendRaw(port: number, path: string, headers: Record<string, string>): Promise<{ headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: 'GET', path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

const cookie = `${SESSION_COOKIE}=${TOKEN}`;

// 券を取る（main の券用の乱数を受け、束縛の鍵で署名したことにして送る）
async function ticketFor(port: number, cookieHeader = cookie, signature = 'signed'): Promise<{ status: number | null; ticket: string }> {
  const headers = { host: HOST, origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' };
  const begun = await send(port, 'POST', '/api/ticket/begin', headers);
  if (begun.status !== 200) return { status: begun.status, ticket: '' };
  const { challengeId } = JSON.parse(begun.body) as { challengeId: string };
  const res = await send(port, 'POST', '/api/ticket', headers, JSON.stringify({ challengeId, bindingSignature: signature }));
  return { status: res.status, ticket: res.status === 200 ? (JSON.parse(res.body) as { ticket: string }).ticket : '' };
}

async function ticket(port: number): Promise<string> {
  return (await ticketFor(port)).ticket;
}

// WebSocket でつなぐ。開けなければ opened: false
// 縮めた伝文（バイナリ）は gzip を戻して読む。binary に、どれがバイナリで届いたかを控える
function open(port: number, headers: Record<string, string>): Promise<{ ws: WebSocket; opened: boolean; messages: unknown[]; binary: boolean[]; closed: Promise<number> }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    const messages: unknown[] = [];
    const binary: boolean[] = [];
    const closed = new Promise<number>((done) => ws.on('close', (code) => done(code)));
    ws.on('message', (data, isBinary) => {
      binary.push(isBinary);
      messages.push(JSON.parse(isBinary ? gunzipSync(data as Buffer).toString() : data.toString()));
    });
    ws.on('open', () => resolve({ ws, opened: true, messages, binary, closed }));
    ws.on('error', () => resolve({ ws, opened: false, messages, binary, closed }));
  });
}

async function connect(port: number, hello: Record<string, unknown> = {}) {
  const value = await ticket(port);
  const client = await open(port, { host: HOST, origin: ORIGIN, cookie });
  client.ws.send(JSON.stringify({ type: 'hello', ticket: value, ...hello }));
  await waitFor(() => (client.messages.length > 0 ? true : undefined));
  return client;
}

describe('HTTP の口', () => {
  it('ログアウト: セッションを消して main に知らせ、接続を切り、Cookie とキャッシュを消させる（束縛の鍵の入るストレージは消させない）', async () => {
    const { port, posted } = await start();
    const client = await connect(port);
    const res = await send(port, 'POST', '/api/logout', { host: HOST, origin: ORIGIN, cookie });
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toEqual([`${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`]);
    expect(res.headers['clear-site-data']).toBe('"cache", "cookies"');
    expect(posted).toContainEqual({ type: 'session-expired', sessionId: 's1' });
    expect(await client.closed).toBe(4001);
    // もう券は取れない。Cookie が無い・古いログアウトも、同じく Cookie を消して返す
    expect((await ticketFor(port)).status).toBe(401);
    expect((await send(port, 'POST', '/api/logout', { host: HOST, origin: ORIGIN })).status).toBe(200);
    // 別のサイトから頼ませるログアウト（Origin が違う）は受けない
    // （つなぎを切るだけで、返事をしない）
    expect((await send(port, 'POST', '/api/logout', { host: HOST, origin: 'https://evil.example', cookie })).status).toBeNull();
  });

  it('Host が公開する URL と同じなら、認証の前の画面を、バージョンを出さず、守りのヘッダー付きで返す', async () => {
    const { port } = await start();
    const res = await send(port, 'GET', '/', { host: HOST });
    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    // HSTS は付けない（同じ名前のほかのポートの http まで巻き込むため）
    expect(res.headers['strict-transport-security']).toBeUndefined();
    expect(res.body).not.toMatch(/\d+\.\d+\.\d+/);
  });

  it('認証の前の画面（ログイン・登録のページと、そのスクリプト・スタイル・マニフェスト・アイコン）を、外へつながない CSP で配る', async () => {
    const { port } = await start();
    const page = await send(port, 'GET', '/', { host: HOST });
    expect(page.body).toContain('<script src="/login.js"></script>');
    expect(page.body).toContain('ログイン');
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    expect(page.headers['content-security-policy']).toContain("connect-src 'self'");
    for (const [path, type] of [
      ['/login.js', 'text/javascript'],
      ['/login.css', 'text/css'],
      ['/manifest.webmanifest', 'application/manifest+json'],
      ['/icon.png', 'image/png'],
    ]) {
      const res = await send(port, 'GET', path, { host: HOST });
      expect(res.headers['content-type'], path).toContain(type);
    }
  });

  it('本人確認の口は、本文が JSON でない・大きすぎる・知らない口なら断る', async () => {
    const { port } = await start();
    const body = (text: string, path = '/api/pair/begin') =>
      new Promise<number | null>((resolve) => {
        const req = request({ host: '127.0.0.1', port, method: 'POST', path, headers: { host: HOST, origin: ORIGIN, 'content-type': 'application/json' } }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? null));
        });
        req.on('error', () => resolve(null));
        req.end(text);
      });
    expect(await body('{nope')).toBe(400);
    expect(await body('[]')).toBe(400);
    expect(await body(JSON.stringify({ code: 'x'.repeat(70 * 1024) }))).toBe(400);
    expect(await body('{}', '/api/login/nope')).toBe(404);
  });

  it.each([
    ['Host が違う（DNS rebinding）', { host: 'evil.example.com' }],
    ['Host にポートが付いている', { host: `${HOST}:443` }],
    ['Funnel（公開のインターネット）から届いた', { host: HOST, 'tailscale-funnel-request': '?1' }],
  ])('%s なら、何も返さずに切る', async (_name, headers) => {
    const { port } = await start();
    expect((await send(port, 'GET', '/', headers)).status).toBeNull();
  });

  it('状態を変える頼み（POST）は、Origin も公開する URL と同じでなければ切る', async () => {
    const { port } = await start();
    expect((await send(port, 'POST', '/api/ticket', { host: HOST, cookie })).status).toBeNull();
    expect((await send(port, 'POST', '/api/ticket', { host: HOST, origin: 'https://other.example.ts.net', cookie })).status).toBeNull();
  });

  it('ログインしたあとの画面（/app/）は、セッションの Cookie があるときだけ配る（無ければ入口はログインの画面へ、ほかは 401）。置き場所が無ければ 404', async () => {
    const { port } = await start();
    const page = await send(port, 'GET', '/app/', { host: HOST });
    expect(page.status).toBe(302);
    expect(page.headers.location).toBe('/');
    expect((await send(port, 'GET', '/app/assets/remote.js', { host: HOST })).status).toBe(401);
    // テストの遠隔サーバーには、画面のファイルの置き場所が無い
    expect((await send(port, 'GET', '/app/', { host: HOST, cookie })).status).toBe(404);
  });

  it('Service Worker（/app/sw.js）は、セッションの Cookie があるときだけ、キャッシュさせずに、同じ origin へのつなぎだけを許して配る。HEAD は中身を返さない', async () => {
    const { port } = await start();
    expect((await send(port, 'GET', '/app/sw.js', { host: HOST })).status).toBe(401);
    const sw = await send(port, 'GET', '/app/sw.js', { host: HOST, cookie });
    expect(sw.status).toBe(200);
    expect(sw.headers['cache-control']).toBe('no-store');
    expect(sw.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(sw.body).toContain("addEventListener('push'");
    // 画面のファイルを取るつなぎだけを許す（動きは test/remote-service-worker.test.ts）
    expect(sw.headers['content-security-policy']).toBe("default-src 'none'; connect-src 'self'");
    expect((await send(port, 'HEAD', '/app/sw.js', { host: HOST, cookie })).body).toBe('');
  });

  it('assets の文字のファイルは、相手が受ける方式（br を先に）で圧縮して送る。入口の HTML・フォントは圧縮しない', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tanacode-app-zip-'));
    mkdirSync(join(root, 'assets'));
    const js = 'export const 長い = "'.concat('あいうえお'.repeat(2000), '";');
    writeFileSync(join(root, 'remote.html'), '<html>app</html>');
    writeFileSync(join(root, 'assets', 'a.js'), js);
    writeFileSync(join(root, 'assets', 'f.woff2'), Buffer.from([1, 2, 3]));
    try {
      const { port } = await start(root);
      const br = await sendRaw(port, '/app/assets/a.js', { host: HOST, cookie, 'accept-encoding': 'gzip, deflate, br' });
      expect(br.headers['content-encoding']).toBe('br');
      expect(br.headers.vary).toBe('Accept-Encoding');
      expect(brotliDecompressSync(br.body).toString()).toBe(js);
      expect(br.body.length).toBeLessThan(Buffer.byteLength(js) / 10);
      // 2 回目は、覚えておいたものを送る
      expect((await sendRaw(port, '/app/assets/a.js', { host: HOST, cookie, 'accept-encoding': 'br' })).body.equals(br.body)).toBe(true);
      const gz = await sendRaw(port, '/app/assets/a.js', { host: HOST, cookie, 'accept-encoding': 'gzip;q=1.0' });
      expect(gz.headers['content-encoding']).toBe('gzip');
      expect(gunzipSync(gz.body).toString()).toBe(js);
      const plain = await sendRaw(port, '/app/assets/a.js', { host: HOST, cookie });
      expect(plain.headers['content-encoding']).toBeUndefined();
      expect(plain.body.toString()).toBe(js);
      expect((await sendRaw(port, '/app/assets/f.woff2', { host: HOST, cookie, 'accept-encoding': 'br' })).headers['content-encoding']).toBeUndefined();
      const page = await sendRaw(port, '/app/', { host: HOST, cookie, 'accept-encoding': 'br' });
      expect(page.headers['content-encoding']).toBeUndefined();
      expect(page.headers.vary).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('置き場所があれば、入口はキャッシュさせずに、assets は長くキャッシュさせて配る。CSP は自分の WebSocket だけにつなぐ。HEAD は中身を返さない', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tanacode-app-core-'));
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'remote.html'), '<html>app</html>');
    writeFileSync(join(root, 'assets', 'a.js'), 'x');
    try {
      const { port } = await start(root);
      const page = await send(port, 'GET', '/app/', { host: HOST, cookie });
      expect(page.status).toBe(200);
      expect(page.body).toBe('<html>app</html>');
      expect(page.headers['cache-control']).toBe('no-store');
      expect(page.headers['content-security-policy']).toContain(`connect-src 'self' ${ORIGIN.replace('https', 'wss')}`);
      expect(page.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      const asset = await send(port, 'GET', '/app/assets/a.js', { host: HOST, cookie });
      expect(asset.headers['cache-control']).toBe('private, max-age=31536000, immutable');
      expect((await send(port, 'HEAD', '/app/assets/a.js', { host: HOST, cookie })).body).toBe('');
      expect((await send(port, 'GET', '/app/assets/none.js', { host: HOST, cookie })).status).toBe(404);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('券は、main が束縛の鍵の署名を確かめて出したときだけ渡す（断られた・本文が無い・壊れているなら 400）', async () => {
    const { port, main, posted } = await start();
    expect((await ticketFor(port)).status).toBe(200);
    expect(posted).toContainEqual(expect.objectContaining({ type: 'auth', request: { op: 'challenge', purpose: 'ticket' } }));
    expect(posted).toContainEqual(expect.objectContaining({ type: 'auth', request: { op: 'ticket', sessionId: 's1', challengeId: 'cid', bindingSignature: 'signed' } }));
    expect((await ticketFor(port, cookie, 'not-signed')).status).toBe(400);
    const headers = { host: HOST, origin: ORIGIN, cookie };
    expect((await send(port, 'POST', '/api/ticket', headers)).status).toBe(400);
    expect((await send(port, 'POST', '/api/ticket', headers, '{"challengeId":')).status).toBe(400);
    expect((await send(port, 'POST', '/api/ticket', headers, '{}')).status).toBe(400);
    main.refuse = true;
    expect((await send(port, 'POST', '/api/ticket/begin', headers)).status).toBe(400);
  });

  it('券は、セッションの Cookie が無ければ出さない（401）', async () => {
    const { port } = await start();
    expect((await send(port, 'POST', '/api/ticket/begin', { host: HOST, origin: ORIGIN })).status).toBe(401);
    expect((await send(port, 'POST', '/api/ticket', { host: HOST, origin: ORIGIN })).status).toBe(401);
    expect((await send(port, 'POST', '/api/ticket', { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=wrong` })).status).toBe(401);
  });

  it('知らない口は 404', async () => {
    const { port } = await start();
    expect((await send(port, 'GET', '/version', { host: HOST })).status).toBe(404);
  });

  it('ポートが使われていたら、別のポートへ逃げずに in-use を知らせる', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const address = blocker.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const posted: ServerMessage[] = [];
    const core = new RemoteServerCore((message) => posted.push(message));
    core.handle({ type: 'listen', config: { port, publicOrigin: ORIGIN, language: 'ja' } });
    const failed = await waitFor(() => posted.find((m) => m.type === 'listen-failed'));
    expect(failed).toMatchObject({ type: 'listen-failed', reason: 'in-use' });
    expect(posted.some((m) => m.type === 'listening')).toBe(false);
    blocker.close();
  });
});

describe('WebSocket の口', () => {
  it('券の伝文でつながると、main に connected を知らせ、頼みを渡し、返事と知らせを送る', async () => {
    const { port, posted, core } = await start();
    const client = await connect(port);
    expect(client.messages[0]).toEqual({ type: 'ready', profileIds: ['default'], language: 'ja' });
    const connected = posted.find((m) => m.type === 'connected');
    expect(connected).toMatchObject({ type: 'connected', sessionId: 's1' });
    const clientId = connected?.type === 'connected' ? connected.clientId : '';

    client.ws.send(JSON.stringify({ id: 7, kind: 'invoke', profileId: 'default', channel: 'attachments:save', args: ['a.png', { $bytes: Buffer.from('abc').toString('base64') }] }));
    const call = await waitFor(() => posted.find((m) => m.type === 'call'));
    expect(call).toMatchObject({ type: 'call', id: 7, clientId, profileId: 'default', kind: 'invoke', channel: 'attachments:save' });
    // Uint8Array は、main が引数の形（bytes）の位置でだけ戻す。遠隔サーバーは、そのまま渡す
    expect(call?.type === 'call' && call.args[1]).toEqual({ $bytes: Buffer.from('abc').toString('base64') });

    core.handle({ type: 'result', id: 7, clientId, ok: true, value: { saved: new Uint8Array([1, 2]) } });
    core.handle({ type: 'event', clientIds: [clientId], channel: 'sessions:changed', payload: [], profileId: 'default' });
    core.handle({ type: 'event', clientIds: [clientId], channel: 'claude-version:changed', payload: null });
    await waitFor(() => (client.messages.length >= 4 ? true : undefined));
    expect(client.messages[1]).toEqual({ id: 7, ok: true, value: { saved: { $bytes: Buffer.from([1, 2]).toString('base64') } } });
    // プロファイルの知らせには、どのプロファイルのものかを付ける（アプリ全体の知らせには付けない）
    expect(client.messages[2]).toEqual({ event: 'sessions:changed', profileId: 'default', payload: [] });
    expect(client.messages[3]).toEqual({ event: 'claude-version:changed', payload: null });
    client.ws.close();
  });

  it('__proto__ のキーは、プロトタイプにせず、ふつうのキーとして main に渡す（main の確かめが断る）', async () => {
    const { port, posted } = await start();
    const client = await connect(port);
    client.ws.send('{"id":1,"kind":"invoke","profileId":"default","channel":"x","args":[{"__proto__":{"polluted":true}}]}');
    const call = await waitFor(() => posted.find((m) => m.type === 'call'));
    const arg = call?.type === 'call' ? (call.args[0] as Record<string, unknown>) : {};
    expect(Object.getPrototypeOf(arg)).toBe(Object.prototype);
    expect(Object.keys(arg)).toEqual(['__proto__']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    client.ws.close();
  });

  it.each([
    ['Origin が違う', { host: HOST, origin: 'https://other.example.ts.net', cookie }],
    ['Origin が無い', { host: HOST, cookie }],
    ['Cookie が無い', { host: HOST, origin: ORIGIN }],
    ['Host が違う', { host: 'evil.example.com', origin: ORIGIN, cookie }],
  ])('%s なら、つながらない', async (_name, headers) => {
    const { port } = await start();
    expect((await open(port, headers)).opened).toBe(false);
  });

  it('券が違う・使い回した・期限が切れたら、つながったあとに切る（4002）', async () => {
    const { port, clock } = await start();
    const bad = await open(port, { host: HOST, origin: ORIGIN, cookie });
    bad.ws.send(JSON.stringify({ type: 'hello', ticket: 'nope' }));
    expect(await bad.closed).toBe(4002);

    const value = await ticket(port);
    const first = await open(port, { host: HOST, origin: ORIGIN, cookie });
    first.ws.send(JSON.stringify({ type: 'hello', ticket: value }));
    await waitFor(() => (first.messages.length > 0 ? true : undefined));
    const again = await open(port, { host: HOST, origin: ORIGIN, cookie });
    again.ws.send(JSON.stringify({ type: 'hello', ticket: value }));
    expect(await again.closed).toBe(4002);
    first.ws.close();

    const late = await ticket(port);
    clock.now += TICKET_MS + 1;
    const expired = await open(port, { host: HOST, origin: ORIGIN, cookie });
    expired.ws.send(JSON.stringify({ type: 'hello', ticket: late }));
    expect(await expired.closed).toBe(4002);
  });

  it('JSON でない伝文は、切る（4003）', async () => {
    const { port } = await start();
    const client = await connect(port);
    client.ws.send('{not json');
    expect(await client.closed).toBe(4003);
  });

  it('送りきれずにたまった量が上限を超えた接続は、切る（回線の遅い相手）', async () => {
    const { port, posted, core } = await start();
    const client = await connect(port);
    const connected = posted.find((m) => m.type === 'connected');
    const clientId = connected?.type === 'connected' ? connected.clientId : '';
    // 相手が読まないようにして、大きな知らせを送り続ける
    (client.ws as unknown as { _socket: { pause(): void } })._socket.pause();
    const payload = 'x'.repeat(1024 * 1024);
    for (let i = 0; i < 64; i++) core.handle({ type: 'event', clientIds: [clientId], channel: 'chat:events', payload, profileId: 'default' });
    await waitFor(() => posted.find((m) => m.type === 'disconnected'), 5000);
  });

  it('期限の切れた券とセッションを、見回りで消す', async () => {
    const { port, posted, core, clock } = await start();
    const value = await ticket(port);
    clock.now += IDLE_MS + 1;
    // 見回りの時点で期限内の券は残す
    core.handle({ type: 'session-add', session: session({ sessionId: 's9', tokenHash: createHash('sha256').update('nine').digest('hex') }, clock.now) });
    await ticketFor(port, `${SESSION_COOKIE}=nine`);
    (core as unknown as { expire(): void }).expire();
    expect(posted).toContainEqual({ type: 'session-expired', sessionId: 's1' });
    clock.now -= IDLE_MS + 1;
    core.handle({ type: 'session-add', session: session({}, clock.now) });
    const client = await open(port, { host: HOST, origin: ORIGIN, cookie });
    client.ws.send(JSON.stringify({ type: 'hello', ticket: value }));
    expect(await client.closed).toBe(4002);
  });

  it('main の返事・知らせ・切断が、知らない接続あてなら何もしない。断りの返事は ok: false で届く', async () => {
    const { port, posted, core } = await start();
    const client = await connect(port);
    const connected = posted.find((m) => m.type === 'connected');
    const clientId = connected?.type === 'connected' ? connected.clientId : '';
    core.handle({ type: 'result', id: 1, clientId: 'ghost', ok: true, value: 1 });
    core.handle({ type: 'event', clientIds: ['ghost'], channel: 'x', payload: 1 });
    core.handle({ type: 'disconnect', clientId: 'ghost' });
    core.handle({ type: 'result', id: 2, clientId, ok: false, error: 'だめ' });
    await waitFor(() => (client.messages.length >= 2 ? true : undefined));
    expect(client.messages.slice(1)).toEqual([{ id: 2, ok: false, error: 'だめ' }]);
    client.ws.close();
  });

  it('Cookie は名前で選ぶ（ほかの Cookie・= の無いものは飛ばす）。長すぎる秘密は見ない', async () => {
    const { port } = await start();
    expect((await ticketFor(port, `other=1; broken; ${cookie}`)).status).toBe(200);
    expect((await ticketFor(port, `${SESSION_COOKIE}=${'x'.repeat(300)}`)).status).toBe(401);
  });

  it('セッションを消すと、そのセッションの券と接続だけを捨てる（ほかのセッションは残す）', async () => {
    const { port, core, clock } = await start();
    core.handle({ type: 'session-add', session: session({ sessionId: 's2', tokenHash: createHash('sha256').update('other').digest('hex') }, clock.now) });
    const otherTicket = (await ticketFor(port, `${SESSION_COOKIE}=other`)).ticket;
    const mine = await connect(port);
    await ticket(port);
    core.handle({ type: 'session-remove', sessionId: 's2' });
    const other = await open(port, { host: HOST, origin: ORIGIN, cookie });
    other.ws.send(JSON.stringify({ type: 'hello', ticket: otherTicket }));
    expect(await other.closed).toBe(4002);
    mine.ws.send(JSON.stringify({ id: 1, kind: 'send', profileId: 'default', channel: 'a', args: [] }));
    await waitFor(() => current!.posted.find((m) => m.type === 'call'));
    mine.ws.close();
  });

  it.each([
    ['オブジェクトでない', '"hello"'],
    ['券が文字列でない', JSON.stringify({ type: 'hello', ticket: 1 })],
    ['hello でない', JSON.stringify({ type: 'other', ticket: 'x' })],
  ])('券の伝文の形が違えば切る（%s）', async (_name, text) => {
    const { port } = await start();
    const client = await open(port, { host: HOST, origin: ORIGIN, cookie });
    client.ws.send(text);
    expect(await client.closed).toBe(4002);
  });

  it('券を取ったあとにセッションが消えたら、券の伝文でつながらない', async () => {
    const { port, core } = await start();
    const value = await ticket(port);
    const client = await open(port, { host: HOST, origin: ORIGIN, cookie });
    core.handle({ type: 'session-remove', sessionId: 's1' });
    client.ws.send(JSON.stringify({ type: 'hello', ticket: value }));
    expect(await client.closed).not.toBe(1000);
  });

  it('つながっている数が上限なら、つながらない。握手の途中のものも、券の伝文で数え直して断る', async () => {
    const { port } = await start();
    const clients = [];
    for (let i = 0; i < 7; i++) clients.push(await connect(port));
    const [a, b] = [await ticket(port), await ticket(port)];
    const first = await open(port, { host: HOST, origin: ORIGIN, cookie });
    const second = await open(port, { host: HOST, origin: ORIGIN, cookie });
    first.ws.send(JSON.stringify({ type: 'hello', ticket: a }));
    await waitFor(() => (first.messages.length > 0 ? true : undefined));
    second.ws.send(JSON.stringify({ type: 'hello', ticket: b }));
    expect(await second.closed).toBe(4002);
    expect((await open(port, { host: HOST, origin: ORIGIN, cookie })).opened).toBe(false);
    for (const c of [...clients, first]) c.ws.close();
  });

  it('券を取ったあとにセッションの期限が切れたら、券の伝文でつながらない', async () => {
    const { port, core, clock } = await start();
    core.handle({ type: 'session-add', session: session({ expiresAt: clock.now + 10 * 1000 }, clock.now) });
    const value = await ticket(port);
    const client = await open(port, { host: HOST, origin: ORIGIN, cookie });
    clock.now += 20 * 1000;
    client.ws.send(JSON.stringify({ type: 'hello', ticket: value }));
    expect(await client.closed).toBe(4002);
  });

  it('長さの違うハッシュのセッションは、比べずに飛ばす', async () => {
    const { port, core, clock } = await start();
    core.handle({ type: 'session-add', session: session({ sessionId: 's0', tokenHash: 'ab' }, clock.now) });
    expect((await ticketFor(port)).status).toBe(200);
  });

  it.each([
    ['配列', '[]'],
    ['subscribe のチャンネルが配列でない', JSON.stringify({ type: 'subscribe', channels: 'x' })],
  ])('つながったあとの伝文の形が違えば切る（%s）', async (_name, text) => {
    const { port } = await start();
    const client = await connect(port);
    client.ws.send(text);
    expect(await client.closed).toBe(4003);
  });

  it('入れ子の深すぎる引数は、main に渡さずに、その接続だけを切る（4003）。渡すところで投げても、その接続だけを切り、待ち受けは続ける', async () => {
    const { port, posted, main } = await start();
    const deep = (depth: number) => {
      let v: unknown = 1;
      for (let i = 0; i < depth; i += 1) v = [v];
      return v;
    };
    const client = await connect(port);
    // 深い入れ子は JSON.stringify も溢れるので、文字列で組み立てる
    client.ws.send(`{"id":1,"kind":"invoke","profileId":"default","channel":"x","args":[${'['.repeat(10000)}1${']'.repeat(10000)}]}`);
    expect(await client.closed).toBe(4003);
    // 上限（16 段）までは渡す
    const ok = await connect(port);
    ok.ws.send(JSON.stringify({ id: 2, kind: 'invoke', profileId: 'default', channel: 'x', args: [deep(15)] }));
    await waitFor(() => posted.find((m) => m.type === 'call' && m.id === 2));
    expect(posted.some((m) => m.type === 'call' && m.id === 1)).toBe(false);
    main.failCall = true;
    ok.ws.send(JSON.stringify({ id: 3, kind: 'invoke', profileId: 'default', channel: 'x', args: [] }));
    expect(await ok.closed).toBe(4003);
    main.failCall = false;
    const again = await connect(port);
    again.ws.send(JSON.stringify({ id: 4, kind: 'invoke', profileId: 'default', channel: 'x', args: [] }));
    await waitFor(() => posted.find((m) => m.type === 'call' && m.id === 4));
    again.ws.close();
  });

  it('main の返事・知らせが文字にできない（入れ子が深すぎる）ときは、返事は失敗として返し、知らせは捨てる。このプロセスは落ちない', async () => {
    const { port, posted, core } = await start();
    const client = await connect(port);
    const clientId = (posted.find((m) => m.type === 'connected') as { clientId: string }).clientId;
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i += 1) deep = [deep];
    expect(() => core.handle({ type: 'event', clientIds: [clientId], channel: 'sessions:changed', payload: deep })).not.toThrow();
    expect(() => core.handle({ type: 'result', id: 5, clientId, ok: true, value: deep })).not.toThrow();
    await waitFor(() => (client.messages.length >= 2 ? true : undefined));
    expect(client.messages[1]).toEqual({ id: 5, ok: false, error: 'the result could not be sent' });
    client.ws.close();
  });

  it('バイナリの伝文は切る（4003）', async () => {
    const { port } = await start();
    const client = await connect(port);
    client.ws.send(Buffer.from([1, 2, 3]));
    expect(await client.closed).toBe(4003);
  });

  it('形の違う伝文・バイナリは、切る（4003）', async () => {
    const { port } = await start();
    const client = await connect(port);
    client.ws.send(JSON.stringify({ id: 'x', kind: 'invoke', channel: 'a', args: [] }));
    expect(await client.closed).toBe(4003);
  });

  it('頼みが多すぎたら、main に渡さずに断る（invoke には失敗を返す）が、接続は切らない。断り続けても止まらないほど多ければ、切る（4008）', async () => {
    const { port, posted } = await start();
    const client = await connect(port);
    for (let i = 0; i < MAX_CALLS_PER_10S; i++) client.ws.send(JSON.stringify({ id: i, kind: 'send', profileId: 'default', channel: 'a', args: [] }));
    client.ws.send(JSON.stringify({ id: 99999, kind: 'invoke', profileId: 'default', channel: 'a', args: [] }));
    await waitFor(() => client.messages.find((m) => (m as { id?: number }).id === 99999));
    expect(client.messages.find((m) => (m as { id?: number }).id === 99999)).toEqual({ id: 99999, ok: false, error: 'too many requests' });
    expect(posted.filter((m) => m.type === 'call' && (m as { id: number }).id === 99999)).toEqual([]);
    for (let i = MAX_CALLS_PER_10S + 1; i <= CUT_CALLS_PER_10S; i++) client.ws.send(JSON.stringify({ id: i, kind: 'send', profileId: 'default', channel: 'a', args: [] }));
    expect(await client.closed).toBe(4008);
  });

  it('セッションを消したら、その接続を切り（4001）、main に disconnected を知らせる', async () => {
    const { port, posted, core } = await start();
    const client = await connect(port);
    core.handle({ type: 'session-remove', sessionId: 's1' });
    expect(await client.closed).toBe(4001);
    await waitFor(() => posted.find((m) => m.type === 'disconnected'));
  });

  it('あいさつで縮めたものを受けると言った接続には、大きい返事・知らせを 1 通ずつ gzip で縮めてバイナリで送る。小さいもの・言っていない接続には、そのまま送る', async () => {
    const { port, core, posted } = await start();
    const zipped = await connect(port, { gzip: true });
    const plain = await connect(port);
    const ids = posted.filter((m) => m.type === 'connected').map((m) => (m.type === 'connected' ? m.clientId : ''));
    const big = 'あ'.repeat(GZIP_MIN_BYTES);
    core.handle({ type: 'result', id: 1, clientId: ids[0], ok: true, value: big });
    core.handle({ type: 'result', id: 2, clientId: ids[0], ok: true, value: 'small' });
    core.handle({ type: 'event', clientIds: ids, channel: 'sessions:changed', payload: big, profileId: 'default' });
    await waitFor(() => (zipped.messages.length >= 4 && plain.messages.length >= 2 ? true : undefined));
    expect(zipped.messages.slice(1)).toEqual([{ id: 1, ok: true, value: big }, { id: 2, ok: true, value: 'small' }, { event: 'sessions:changed', profileId: 'default', payload: big }]);
    expect(zipped.binary).toEqual([false, true, false, true]);
    expect(plain.messages[1]).toEqual({ event: 'sessions:changed', profileId: 'default', payload: big });
    expect(plain.binary).toEqual([false, false]);
  });

  it('使わない時間は、人の操作の印（active: true）のある頼みでだけ数え直す。印は main にも渡す', async () => {
    const { port, core, clock, posted } = await start();
    // セッションの期限（expiresAt）は、進める時間（合わせて 2×IDLE_MS）より十分先にする。最後の 4001 を、使わない時間だけで切ったことにするため
    core.handle({ type: 'session-add', session: session({ expiresAt: clock.now + 10 * IDLE_MS }, clock.now) });
    const client = await connect(port);
    clock.now += IDLE_MS - 1000;
    client.ws.send(JSON.stringify({ id: 1, kind: 'send', profileId: 'default', channel: 'a', args: [], active: true }));
    await waitFor(() => posted.find((m) => m.type === 'call' && m.id === 1));
    expect(posted).toContainEqual(expect.objectContaining({ type: 'call', id: 1, active: true }));
    clock.now += IDLE_MS - 1000;
    // 印の無い頼み（画面を開いただけの読み取り）は通すが、延ばさない
    client.ws.send(JSON.stringify({ id: 2, kind: 'send', profileId: 'default', channel: 'a', args: [], active: 'yes' }));
    await waitFor(() => posted.find((m) => m.type === 'call' && m.id === 2));
    expect(posted).toContainEqual(expect.objectContaining({ type: 'call', id: 2, active: false }));
    clock.now += 2000;
    client.ws.send(JSON.stringify({ id: 3, kind: 'send', profileId: 'default', channel: 'a', args: [], active: true }));
    expect(await client.closed).toBe(4001);
  });

  it('一覧の頼みに添えた、スマホが持っている一覧の印（listBase）を main に渡す。文字でない・長すぎるものは渡さない', async () => {
    const { port, posted } = await start();
    const client = await connect(port);
    client.ws.send(JSON.stringify({ id: 1, kind: 'invoke', profileId: 'default', channel: 'sessions:list', args: [], listBase: 'v1' }));
    client.ws.send(JSON.stringify({ id: 2, kind: 'invoke', profileId: 'default', channel: 'sessions:list', args: [], listBase: 3 }));
    client.ws.send(JSON.stringify({ id: 3, kind: 'invoke', profileId: 'default', channel: 'sessions:list', args: [], listBase: 'x'.repeat(65) }));
    await waitFor(() => posted.find((m) => m.type === 'call' && m.id === 3));
    const calls = posted.filter((m) => m.type === 'call') as { listBase?: string }[];
    expect(calls.map((m) => m.listBase)).toEqual(['v1', undefined, undefined]);
  });

  it('使わない時間が 30 分を超えたら、次の頼みで切る（4001）', async () => {
    const { port, clock } = await start();
    const client = await connect(port);
    clock.now += IDLE_MS + 1;
    client.ws.send(JSON.stringify({ id: 1, kind: 'invoke', profileId: 'default', channel: 'a', args: [] }));
    expect(await client.closed).toBe(4001);
    // main にも知らせる（控えから消させ、待ち受けを始め直したときに送り直させない）
    expect(current!.posted).toContainEqual({ type: 'session-expired', sessionId: 's1' });
  });

  it('使わない時間は、main が渡した最後の操作の時刻から数える（待ち受けを始め直しても延ばさない）', async () => {
    const { port, core, clock } = await start();
    core.handle({ type: 'session-add', session: session({ lastActive: clock.now - IDLE_MS - 1 }, clock.now) });
    expect((await send(port, 'POST', '/api/ticket', { host: HOST, origin: ORIGIN, cookie })).status).toBe(401);
  });

  it('券の伝文をしくじったら、やり直させない', async () => {
    const { port } = await start();
    const value = await ticket(port);
    const client = await open(port, { host: HOST, origin: ORIGIN, cookie });
    client.ws.send(JSON.stringify({ type: 'hello', ticket: 'nope' }));
    client.ws.send(JSON.stringify({ type: 'hello', ticket: value }));
    expect(await client.closed).toBe(4002);
    expect(client.messages).toEqual([]);
  });

  it('subscribe の伝文も、頻度の上限に数える', async () => {
    const { port } = await start();
    const client = await connect(port);
    for (let i = 0; i <= CUT_CALLS_PER_10S; i++) client.ws.send(JSON.stringify({ type: 'subscribe', channels: [] }));
    expect(await client.closed).toBe(4008);
  });

  it('券は、使わずに残ったものを期限で消し、セッションごとに数の上限を置く（古いものから捨てる）', async () => {
    const { port } = await start();
    const first = await ticket(port);
    for (let i = 0; i < MAX_TICKETS_PER_SESSION; i++) await ticket(port);
    const client = await open(port, { host: HOST, origin: ORIGIN, cookie });
    client.ws.send(JSON.stringify({ type: 'hello', ticket: first }));
    expect(await client.closed).toBe(4002);
  });

  it('main が disconnect を送ったら切る', async () => {
    const { port, posted, core } = await start();
    const client = await connect(port);
    const connected = posted.find((m) => m.type === 'connected');
    core.handle({ type: 'disconnect', clientId: connected?.type === 'connected' ? connected.clientId : '' });
    expect(await client.closed).toBe(1000);
  });
});
