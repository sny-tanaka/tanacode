import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '@shared/i18n';
import { isRemoteMode } from '../remote/mode';

// 一度取った画像（data URL）。同じ画像を何度も取りに行かない
const loaded = new Map<string, string | null>();

// 並べる画像。key は並びの中で重ならないもの。load は data URL を返す（読めなければ null。取れなかった（つながりが切れたなど）ときは失敗する）。
// footer は画像の下に添えるもの
export type ImageSource = { key: string; load: () => Promise<string | null>; footer?: ReactNode };

// 会話ログに埋め込まれた画像を小さく並べる。クリックで大きく出す
export function ChatImages({ keys }: { keys: string[] }) {
  return <ImageList images={keys.map((key) => ({ key, load: () => loadLogImage(key) }))} />;
}

// 会話ログの画像は中身が変わらないので、取ったものを覚えておく
async function loadLogImage(key: string): Promise<string | null> {
  if (loaded.has(key)) return loaded.get(key) ?? null;
  const value = await window.tanacode.sessions.image(key);
  loaded.set(key, value);
  return value;
}

// 画像を小さく並べる。クリックで大きく出す
export function ImageList({ images }: { images: ImageSource[] }) {
  const [zoomed, setZoomed] = useState<string | null>(null);
  useEffect(() => {
    if (!zoomed) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setZoomed(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomed]);
  return (
    <div className="chat-images" onClick={(e) => e.stopPropagation()}>
      {images.map(({ key, load, footer }) =>
        footer ? (
          <div key={key} className="chat-image-with-footer">
            <ChatImage imageKey={key} load={load} onZoom={setZoomed} />
            {footer}
          </div>
        ) : (
          <ChatImage key={key} imageKey={key} load={load} onZoom={setZoomed} />
        ),
      )}
      {zoomed && (
        <div className="image-zoom" onClick={() => setZoomed(null)} role="dialog" aria-label={t('composer.images.closeZoom')}>
          <img src={zoomed} alt="" />
        </div>
      )}
    </div>
  );
}

// スマホの画面（遠隔の接続）で取った画像（並びの中で重ならない key → data URL）。読み込んだあとに描き直しても（行を描き直す・
// セッションを開き直す）、もう一度は取りに行かない（通信量を増やさない）
const fetched = new Map<string, string>();

// idle: スマホの画面で、まだ取りに行っていない（押したら取る）/ loading: 取っている / failed: 取れなかった（つながりが切れたなど。押せば取り直す）/
// unreadable: 読めない画像（無い・大きすぎる）/ string: 取った画像
type ImageState = 'idle' | 'loading' | 'failed' | 'unreadable' | { url: string };

// 画像 1 枚。Mac の画面では、出たときに取る。スマホの画面では、勝手には取らず、押したときだけ取る（画像は大きく、全部を送ると
// 通信量を食うため）。スマホでは、取る途中でつながりが切れることがある（画面を消す・ほかのアプリへ移る・電波）ので、取れなかったら押して取り直せる
function ChatImage({ imageKey, load, onZoom }: { imageKey: string; load: () => Promise<string | null>; onZoom: (url: string) => void }) {
  const remote = isRemoteMode();
  const [state, setState] = useState<ImageState>(() => {
    const url = remote ? fetched.get(imageKey) : loaded.get(imageKey);
    if (url) return { url };
    if (!remote && loaded.has(imageKey)) return 'unreadable';
    return remote ? 'idle' : 'loading';
  });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const fetch = useCallback(() => {
    setState('loading');
    load().then(
      (url) => {
        if (url && remote) fetched.set(imageKey, url);
        if (alive.current) setState(url ? { url } : 'unreadable');
      },
      () => alive.current && setState(remote ? 'failed' : 'unreadable'),
    );
    // load は描くたびに作り直されるので、画像が変わったか（key）だけを見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageKey, remote]);
  useEffect(() => {
    if (remote || loaded.has(imageKey)) return;
    fetch();
  }, [imageKey, remote, fetch]);

  if (typeof state === 'object') {
    return (
      <button className="chat-image" onClick={() => onZoom(state.url)} title={t('composer.images.zoom')}>
        <img src={state.url} alt="" />
      </button>
    );
  }
  if (state === 'idle' || state === 'failed') {
    return (
      <button className="chat-image placeholder load" onClick={fetch}>
        {t(state === 'idle' ? 'composer.images.tapToLoad' : 'composer.images.retry')}
      </button>
    );
  }
  return <div className="chat-image placeholder">{t(state === 'loading' ? 'composer.images.loading' : 'composer.images.unreadable')}</div>;
}
