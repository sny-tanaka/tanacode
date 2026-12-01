import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SERVICE_WORKER } from '../src/main/remote-service-worker';

// スマホの画面の Service Worker（src/main/remote-service-worker.ts）の、画面のファイルを端末に取っておく動き。
// 本物のスクリプトを、作り物の self・Cache Storage・fetch の上で動かす（Response・crypto.subtle は node のもの）

const ORIGIN = 'https://mac.example.ts.net';
const sri = (text: string) => `sha384-${createHash('sha384').update(text).digest('base64')}`;

type Handler = (event: Record<string, unknown>) => void;

function worker(files: Record<string, string>) {
  const network = new Map(Object.entries(files));
  const fetched: string[] = [];
  const store = new Map<string, Response>();
  const cache = {
    match: async (key: string | Request) => store.get(pathOf(key))?.clone(),
    put: async (key: string | Request, response: Response) => void store.set(pathOf(key), response.clone()),
    delete: async (key: string | Request) => store.delete(pathOf(key)),
    keys: async () => [...store.keys()].map((path) => new Request(ORIGIN + path)),
  };
  const pathOf = (key: string | Request) => new URL(typeof key === 'string' ? key : key.url, ORIGIN).pathname;
  const fetch = vi.fn(async (input: string | Request) => {
    const path = pathOf(input);
    fetched.push(path);
    const body = network.get(path);
    return body === undefined ? new Response('', { status: 404 }) : new Response(body, { status: 200 });
  });
  const handlers = new Map<string, Handler>();
  const self = { addEventListener: (type: string, handler: Handler) => handlers.set(type, handler), location: { origin: ORIGIN }, skipWaiting: () => {}, clients: { claim: async () => {} } };
  new Function('self', 'caches', 'fetch', 'crypto', 'Response', 'TextDecoder', 'URL', 'btoa', SERVICE_WORKER)(self, { open: async () => cache }, fetch, globalThis.crypto, Response, TextDecoder, URL, btoa);
  const waits: Promise<unknown>[] = [];
  const message = async (data: unknown) => {
    handlers.get('message')!({ data, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits.splice(0));
  };
  // 頼んだ画面のファイルを返す（Service Worker が受けなければ null）
  const request = async (path: string): Promise<string | null> => {
    let answer: Promise<Response> | null = null;
    handlers.get('fetch')!({ request: new Request(ORIGIN + path), respondWith: (p: Promise<Response>) => (answer = p) });
    return answer ? (answer as Promise<Response>).then((r) => r.text()) : null;
  };
  return { network, fetched, store, message, request };
}

// 完全性の一覧のファイルと、入口の HTML に入れる中身
function listOf(entries: Record<string, string>, name = 'assets/integrity-abc.json') {
  const source = JSON.stringify(Object.fromEntries(Object.entries(entries).map(([path, body]) => [path, sri(body)])));
  return { name, source, content: `./${name} ${sri(source)}` };
}

describe('Service Worker: 画面のファイルを端末に取っておく', () => {
  let w: ReturnType<typeof worker>;
  beforeEach(() => {
    w = worker({ '/app/assets/editor.js': 'monaco', '/app/assets/app.js': 'app', '/app/remote.html': '<html>' });
  });

  it('一覧を知らされる前は、取っておかずにそのまま取りに行く', async () => {
    expect(await w.request('/app/assets/editor.js')).toBe('monaco');
    expect(w.store.size).toBe(0);
  });

  it('一覧と合うものを取っておき、次からは送り直させない', async () => {
    const list = listOf({ 'assets/editor.js': 'monaco', 'assets/app.js': 'app' });
    w.network.set(`/app/${list.name}`, list.source);
    await w.message({ type: 'tanacode:assets', content: list.content });
    expect(await w.request('/app/assets/editor.js')).toBe('monaco');
    w.fetched.length = 0;
    expect(await w.request('/app/assets/editor.js')).toBe('monaco');
    expect(w.fetched).toEqual([]);
  });

  it('一覧と合わないもの（偽の画面が配ったもの）は、返すが取っておかない。取っておいたものが合わなくなったら、捨てて取り直す', async () => {
    const list = listOf({ 'assets/editor.js': 'monaco' });
    w.network.set(`/app/${list.name}`, list.source);
    await w.message({ type: 'tanacode:assets', content: list.content });
    w.network.set('/app/assets/editor.js', 'evil');
    expect(await w.request('/app/assets/editor.js')).toBe('evil');
    expect(w.store.has('/app/assets/editor.js')).toBe(false);
    w.network.set('/app/assets/editor.js', 'monaco');
    await w.request('/app/assets/editor.js');
    w.store.set('/app/assets/editor.js', new Response('changed'));
    w.fetched.length = 0;
    expect(await w.request('/app/assets/editor.js')).toBe('monaco');
    expect(w.fetched).toEqual(['/app/assets/editor.js']);
  });

  it('一覧そのもののハッシュが合わなければ、何も取っておかない', async () => {
    const list = listOf({ 'assets/editor.js': 'monaco' });
    w.network.set(`/app/${list.name}`, list.source.replace('sha384', 'sha384x'));
    await w.message({ type: 'tanacode:assets', content: list.content });
    await w.request('/app/assets/editor.js');
    expect(w.store.has('/app/assets/editor.js')).toBe(false);
  });

  it('一覧が変わったら（tanacode を更新した）、新しい一覧に無いものは捨てる', async () => {
    const first = listOf({ 'assets/editor.js': 'monaco', 'assets/app.js': 'app' }, 'assets/integrity-v1.json');
    w.network.set(`/app/${first.name}`, first.source);
    await w.message({ type: 'tanacode:assets', content: first.content });
    await w.request('/app/assets/editor.js');
    await w.request('/app/assets/app.js');
    w.network.set('/app/assets/app2.js', 'app2');
    const second = listOf({ 'assets/editor.js': 'monaco', 'assets/app2.js': 'app2' }, 'assets/integrity-v2.json');
    w.network.set(`/app/${second.name}`, second.source);
    await w.message({ type: 'tanacode:assets', content: second.content });
    expect(w.store.has('/app/assets/editor.js')).toBe(true);
    expect(w.store.has('/app/assets/app.js')).toBe(false);
    expect(w.store.has('/app/assets/integrity-v1.json')).toBe(false);
  });

  it('画面のファイルのほか（入口の HTML・API）は受けない。形の違う知らせは使わない', async () => {
    expect(await w.request('/app/remote.html')).toBeNull();
    expect(await w.request('/api/ticket')).toBeNull();
    await w.message({ type: 'tanacode:assets', content: '../secret.json sha384-x' });
    expect(w.store.size).toBe(0);
  });
});
