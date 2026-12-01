// スマホの画面の Service Worker（Issue #464）。遠隔サーバーが /app/sw.js で配る（キャッシュさせない）。
// - push: Mac の tanacode が送った通知（暗号化はブラウザが解く）を出す。同じセッションの通知は 1 つにまとめる（tag）
// - notificationclick: 開いている画面があれば前に出して、そのセッションを開かせる。無ければ、そのセッションを開く URL で開く
// - 画面のファイル（/app/assets/ の下。名前に中身の印が付いていて、tanacode を更新するまで変わらない）を端末に取っておき、次からはそれを返す
//   （Monaco など大きいものを、開くたびに送り直さない。iOS は HTTP のキャッシュを捨てることがあるので、Cache Storage に置く）。
//   取っておくのは、入口の HTML（キャッシュさせない）が指す完全性の一覧（assets/integrity-*.json。scripts/remote-integrity.ts）と
//   sha384 が合うものだけ。返すときも合うかを確かめ、合わなければ捨てて取り直す（偽の画面を配る相手が送ったものを取っておかない。
//   SECURITY.md）。一覧の名前とハッシュは、画面が開いたときに知らせる（tanacode:assets）。一覧が変わったら、一覧に無いものは捨てる。
//   入口の HTML・この Service Worker・API・WebSocket は受けない（そのまま通す）
export const SERVICE_WORKER = `'use strict';
const ASSETS = 'tanacode-assets';
const STATE = '/app/__tanacode-assets-state';
const LIST = /^\\.\\/(assets\\/integrity-[A-Za-z0-9_-]+\\.json) (sha384-[A-Za-z0-9+\\/=]+)$/;
let known = null;
async function sha384(buffer) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-384', buffer));
  let text = '';
  for (const byte of digest) text += String.fromCharCode(byte);
  return 'sha384-' + btoa(text);
}
// 今の一覧（パス → sha384）。知らされた一覧の名前とハッシュを控えから読み、一覧の中身も確かめる（無ければ・合わなければ null）
async function currentList() {
  const cache = await caches.open(ASSETS);
  const state = await cache.match(STATE);
  if (!state) return null;
  const { path, hash } = await state.json();
  if (known && known.path === path) return known.list;
  let response = await cache.match('/app/' + path);
  if (!response) {
    response = await fetch('/app/' + path, { cache: 'no-store' });
    if (!response.ok) return null;
  }
  const buffer = await response.clone().arrayBuffer();
  if ((await sha384(buffer)) !== hash) {
    await cache.delete('/app/' + path);
    return null;
  }
  await cache.put('/app/' + path, response);
  const list = JSON.parse(new TextDecoder().decode(buffer));
  known = { path, list };
  return list;
}
// 画面が開いた。入口の HTML にあった一覧の名前とハッシュを控え、新しい一覧に無いもの（前のバージョンのファイル）を捨てる
async function learn(content) {
  const match = LIST.exec(String(content || ''));
  if (!match) return;
  const cache = await caches.open(ASSETS);
  await cache.put(STATE, new Response(JSON.stringify({ path: match[1], hash: match[2] })));
  const list = await currentList();
  if (!list) return;
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    if (path === STATE || path === '/app/' + match[1]) continue;
    if (!list[path.slice('/app/'.length)]) await cache.delete(request);
  }
}
async function asset(request, path) {
  const list = await currentList().catch(() => null);
  const expected = list && list[path.slice('/app/'.length)];
  if (!expected) return fetch(request);
  const cache = await caches.open(ASSETS);
  const kept = await cache.match(path);
  if (kept) {
    if ((await sha384(await kept.clone().arrayBuffer())) === expected) return kept;
    await cache.delete(path);
  }
  const response = await fetch(request);
  if (!response.ok) return response;
  if ((await sha384(await response.clone().arrayBuffer())) === expected) await cache.put(path, response.clone());
  return response;
}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'tanacode:assets') event.waitUntil(learn(data.content).catch(() => {}));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith('/app/assets/')) return;
  event.respondWith(asset(event.request, url.pathname).catch(() => fetch(event.request)));
});
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'tanacode';
  const body = typeof data.body === 'string' ? data.body : '';
  const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
  const profileId = typeof data.profileId === 'string' ? data.profileId : '';
  event.waitUntil(self.registration.showNotification(title, { body, tag: sessionId || undefined, data: { sessionId, profileId } }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const params = new URLSearchParams();
  if (data.sessionId) params.set('session', data.sessionId);
  if (data.profileId) params.set('profile', data.profileId);
  const url = '/app/' + (params.size > 0 ? '?' + params.toString() : '');
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (!new URL(client.url).pathname.startsWith('/app')) continue;
        client.postMessage({ type: 'tanacode:open-session', sessionId: data.sessionId || null, profileId: data.profileId || null });
        return client.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
`;
