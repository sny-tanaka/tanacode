import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BrowserActivity, BrowserAnswer, BrowserAsk, BrowserLogin, BrowserLoginAnswer, BrowserLoginChange, BrowserPoint, BrowserPopupTab, BrowserPopupsChange, BrowserRememberChange, BrowserRememberOffer, BrowserRect, BrowserThrottleChange, BrowserViewportChange } from '@shared/ipc';
import { t } from '@shared/i18n';
import { insertIntoChat } from '../chat/insertInput';
import { Busy } from '../layout/Busy';
import { focusedPane, stepIn, useShortcuts } from '../layout/shortcuts';
import { AddIcon, ArrowLeftIcon, ArrowRightIcon, CloseIcon, CodeIcon, ExternalLinkIcon, IconButton, LockIcon, PointerIcon, ReloadIcon, StopIcon, WarningIcon } from '../icons';
import { codeBlock } from '../chat/sanitize';
import { useOpenInBrowser } from './openInBrowser';
import { CANCEL_PICKER_SCRIPT, describePicked, pickerScript, type PickedElement } from './picker';
import { CredentialHint, useCredentialHint } from './CredentialHint';
import { PopupCanvas } from './PopupCanvas';
import { onRemoteResync } from '../remote/mode';
import { keepIfSame } from '../sameJson';

// Electron の <webview> のうち、ここで使うもの
type Webview = HTMLElement & {
  src: string;
  goBack(): void;
  goForward(): void;
  reload(): void;
  stop(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  getURL(): string;
  focus(): void;
  openDevTools(): void;
  getWebContentsId(): number;
  executeJavaScript<T>(code: string, userGesture?: boolean): Promise<T>;
  capturePage(rect?: { x: number; y: number; width: number; height: number }): Promise<{ isEmpty(): boolean; toDataURL(): string }>;
};

type PageState = {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  // 読み込めなかったとき（サーバーが止まっているなど）
  error: string | null;
  consoleErrors: string[];
};

const PARTITION = 'persist:tanacode-preview';
const MAX_CONSOLE_ERRORS = 50;
// 表示幅の選択肢。name は文言のキー（preview.width.*）
const WIDTHS = [
  { value: 0, name: 'full' },
  { value: 390, name: 'phone' },
  { value: 768, name: 'tablet' },
] as const;
const EMPTY_PAGE: PageState = { url: '', title: '', loading: false, canGoBack: false, canGoForward: false, error: null, consoleErrors: [] };

type Props = {
  // 見せるセッション（選んでいるセッション。無ければ null）
  sessionId: string | null;
  visible: boolean;
  // 今あるセッション（アーカイブしていないもの）。消えたセッションのタブは閉じる
  liveSessionIds: readonly string[];
  // ブラウザを出す（ターミナルのリンクから開いたとき）
  onShow: () => void;
  onClose: () => void;
};

// Claude がそのセッションのブラウザを操作している様子（main の browser-control から）
type ClaudeActivity = Omit<BrowserActivity, 'sessionId'>;
// セッションの画面の大きさ（0 は全幅）。custom: Claude が機種の名前か数字で決めた大きさ（高さ・画素密度・機種の名前）
type Viewport = Omit<BrowserViewportChange, 'sessionId'>;
// Claude がタブを遅くしている様子
type Throttle = Omit<BrowserThrottleChange, 'sessionId' | 'tabId'>;

export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  // 「localhost:3000」の localhost: はスキームではない。// が続くときだけスキームが付いているとみなす
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

let tabSeq = 0;

// 開発中のページをアプリの中で開く。セッションごとにタブ（webview）を持ち、切り替えても読み込み直さない。
// ページが新しいウィンドウで開くもの（target=_blank・window.open）は、同じセッションの新しいタブで開く（main が知らせてくる）。
// ページが開いたポップアップ（window.open に features を付けたもの。ログインの窓など）は、main が見えない別ウインドウで動かし、
// タブの後ろに「ポップアップ」のタブとして並べて、絵を映す（PopupCanvas）。ポップアップのタブの ID は main が決める（Claude の list_tabs と同じ）
// Claude が操作したセッションの今のタブは、見ていない間も描かせたままにする（display: none だと大きさが 0 になり、撮れず、押せない）。
// 透明にして画面の後ろに置き、ブラウザを開いたときと同じ大きさで描かせる
// App は応答中に何度も描き直すので、props が変わったときだけ描き直す
export const PreviewPane = memo(function PreviewPane({ sessionId, visible, liveSessionIds, onShow, onClose }: Props) {
  const paneRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  // タブの ID → webview
  const views = useRef(new Map<string, Webview>());
  // セッションごとのタブ（並び順）と、今のタブ。購読の中からも読むので ref に持ち、変えたら描き直す
  const tabsRef = useRef(new Map<string, string[]>());
  const activeRef = useRef(new Map<string, string>());
  const [, setVersion] = useState(0);
  const rerender = () => setVersion((v) => v + 1);
  // タブの ID → ページの様子
  const [pages, setPages] = useState<Record<string, PageState>>({});
  const [picking, setPicking] = useState(false);
  // セッションごとの画面の大きさ（幅の 0 は全幅）。Claude も変える
  const [viewports, setViewports] = useState<Record<string, Viewport>>({});
  // タブの ID → Claude が遅くしている様子（遅くしていないタブは無い）
  const [throttles, setThrottles] = useState<Record<string, Throttle>>({});
  const [claude, setClaude] = useState<Record<string, ClaudeActivity>>({});
  const claudeRef = useRef(claude);
  claudeRef.current = claude;
  // Claude がユーザーに頼んでいる操作（ask_user_to_act）
  const [asks, setAsks] = useState<Record<string, BrowserAsk>>({});
  // タブの ID → ページが求めた HTTP の認証の入力欄
  const [logins, setLogins] = useState<Record<string, BrowserLogin>>({});
  // セッションの ID → ポップアップ（タブの後ろに並べる）。購読の中からも読むので ref にも写す
  const [popups, setPopups] = useState<Record<string, BrowserPopupTab[]>>({});
  const popupsRef = useRef(popups);
  popupsRef.current = popups;
  // セッションの ID → 1Password から入れたあとの「次からこのアイテムを使いますか？」
  const [remembers, setRemembers] = useState<Record<string, BrowserRememberOffer>>({});
  // Claude が操作したことのあるセッション。見ていない間も今のタブを描かせておく
  const [operated, setOperated] = useState<ReadonlySet<string>>(() => new Set());
  // スマホが映しているタブ（ミラーリング。Issue #464）。見ていなくても、透明にして描かせ続ける（「セッション\nタブ」の組）
  const [mirrored, setMirrored] = useState<ReadonlySet<string>>(() => new Set());
  // 見ていない間の大きさ（ブラウザを開いたときの場所の大きさ）
  const [offstageSize, setOffstageSize] = useState<{ width: number; height: number } | null>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const sessionTabs = sessionId ? (tabsRef.current.get(sessionId) ?? []) : [];
  const sessionPopups = sessionId ? (popups[sessionId] ?? []) : [];
  const activeTab = sessionId ? (activeRef.current.get(sessionId) ?? null) : null;
  // 今のタブがポップアップなら、そのポップアップ（タブのページの操作は、どれも使えない）
  const activePopup = sessionPopups.find((popup) => popup.tabId === activeTab) ?? null;
  const page = activeTab ? pages[activeTab] : undefined;
  // 空のタブ（「＋」で開いたもの）は、まだ何も開いていないのと同じに扱う
  const url = page?.url && page.url !== 'about:blank' ? page.url : null;
  const [address, setAddress] = useState(url ?? '');
  const viewport = sessionId ? viewports[sessionId] : undefined;
  const width = viewport?.width ?? 0;
  const height = viewport?.custom?.height ?? 0;
  const throttle = activeTab ? throttles[activeTab] : undefined;
  const activity = sessionId ? claude[sessionId] : undefined;
  const ask = sessionId ? asks[sessionId] : undefined;
  const login = activeTab ? logins[activeTab] : undefined;
  const remember = sessionId ? remembers[sessionId] : undefined;

  const update = (tabId: string, patch: Partial<PageState>) =>
    setPages((prev) => ({ ...prev, [tabId]: { ...(prev[tabId] ?? EMPTY_PAGE), ...patch } }));

  // 今のタブを変えて、main に知らせる（Claude の操作は今のタブに対して行う）
  const activate = (sid: string, tabId: string | null) => {
    if (tabId) activeRef.current.set(sid, tabId);
    else activeRef.current.delete(sid);
    window.tanacode.browser.activate(sid, tabId);
    rerender();
  };

  // タブを開く。url が null なら空のタブ。いつも右端に足す（タブの番号を、Claude の list_tabs と同じ並びにする）
  const openTab = (sid: string, url: string | null, options: { activate?: boolean } = {}) => {
    const tabId = `tab-${++tabSeq}`;
    const wv = document.createElement('webview') as Webview;
    wv.setAttribute('partition', PARTITION);
    // main が、アプリの画面の中のタブの位置を探すのに使う（Claude のタッチは、ウインドウの中の位置で送るため。browser-control.ts の hostOffset）
    wv.dataset.tabId = tabId;
    // allowpopups が無いと、新しいウィンドウで開くもの（target=_blank・window.open）は main に届かずに捨てられる。
    // 届いたものは、main がウィンドウを作らずに新しいタブで開かせる（setWindowOpenHandler）
    wv.setAttribute('allowpopups', '');
    wv.className = 'preview-webview';
    const sync = () => update(tabId, { url: wv.getURL(), canGoBack: wv.canGoBack(), canGoForward: wv.canGoForward() });
    // 中身（webContents）ができたら main に知らせる。Claude の操作は、main がこれを直接動かす。
    // getWebContentsId は dom-ready の前に呼ぶと例外になる。ページを移るたびに届くが、main は同じ中身なら何もしない
    wv.addEventListener('dom-ready', () => {
      if (typeof wv.getWebContentsId === 'function') window.tanacode.browser.attach(sid, tabId, wv.getWebContentsId());
    });
    wv.addEventListener('did-start-loading', () => update(tabId, { loading: true, error: null }));
    wv.addEventListener('did-stop-loading', () => {
      update(tabId, { loading: false });
      sync();
    });
    wv.addEventListener('did-navigate', sync);
    wv.addEventListener('did-navigate-in-page', sync);
    wv.addEventListener('page-title-updated', (e) => update(tabId, { title: (e as unknown as { title: string }).title }));
    wv.addEventListener('did-fail-load', (e) => {
      const { errorCode, errorDescription, isMainFrame, validatedURL } = e as unknown as {
        errorCode: number;
        errorDescription: string;
        isMainFrame: boolean;
        validatedURL: string;
      };
      // -3 は別のページへ移ったための中断
      // -200〜-299 は証明書の誤り。通すのはこの Mac の中のページだけ（main の browser-certificates.ts）なので、そのことを添える
      if (isMainFrame && errorCode !== -3) {
        const error = t('preview.page.loadFailed', { url: validatedURL, error: errorDescription });
        update(tabId, { error: errorCode <= -200 && errorCode > -300 ? `${error} ${t('preview.page.certificate')}` : error, loading: false });
      }
    });
    wv.addEventListener('console-message', (e) => {
      const { level, message, sourceId, line } = e as unknown as { level: number | string; message: string; sourceId?: string; line?: number };
      if (level !== 3 && level !== 'error') return;
      const where = sourceId ? ` (${sourceId.replace(/^https?:\/\/[^/]+/, '') || sourceId}${line ? `:${line}` : ''})` : '';
      setPages((prev) => {
        const current = prev[tabId];
        if (!current) return prev;
        return { ...prev, [tabId]: { ...current, consoleErrors: [...current.consoleErrors, message + where].slice(-MAX_CONSOLE_ERRORS) } };
      });
    });
    wv.src = url ?? 'about:blank';
    views.current.set(tabId, wv);
    update(tabId, { url: url ?? '', loading: !!url });
    tabsRef.current.set(sid, [...(tabsRef.current.get(sid) ?? []), tabId]);
    hostRef.current!.appendChild(wv);
    if (options.activate !== false || !activeRef.current.has(sid)) activate(sid, tabId);
    else rerender();
    return tabId;
  };

  // タブを閉じる。今のタブなら、右（無ければ左）のタブに移る。ポップアップは main が閉じ、一覧が変わったと知らせてくる
  const closeTab = (sid: string, tabId: string) => {
    if (popupsRef.current[sid]?.some((popup) => popup.tabId === tabId)) {
      window.tanacode.browser.closePopup(sid, tabId);
      return;
    }
    const list = tabsRef.current.get(sid) ?? [];
    const index = list.indexOf(tabId);
    if (index < 0) return;
    views.current.get(tabId)?.remove();
    views.current.delete(tabId);
    setPages((prev) => {
      const { [tabId]: _, ...rest } = prev;
      return rest;
    });
    // タブを閉じると、Claude が遅くしていたのも終わる
    setThrottles((prev) => {
      const { [tabId]: _, ...rest } = prev;
      return rest;
    });
    const next = list.filter((id) => id !== tabId);
    if (next.length > 0) tabsRef.current.set(sid, next);
    else tabsRef.current.delete(sid);
    if (activeRef.current.get(sid) === tabId) activate(sid, next[Math.min(index, next.length - 1)] ?? null);
    else rerender();
  };

  const closeSession = (sid: string) => {
    for (const tabId of [...(tabsRef.current.get(sid) ?? [])]) closeTab(sid, tabId);
  };

  // main からの知らせ: Claude の操作の様子・表示幅・タブを開く／選ぶ／閉じる
  useEffect(() => {
    const offs = [
      window.tanacode.browser.onActivity(({ sessionId: id, ...rest }) => {
        setClaude((prev) => ({ ...prev, [id]: rest }));
        if (rest.active) setOperated((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
      }),
      window.tanacode.browser.onMirroring(({ sessionId: id, tabId, on }) =>
        setMirrored((prev) => {
          const key = `${id}\n${tabId}`;
          if (prev.has(key) === on) return prev;
          const next = new Set(prev);
          if (on) next.add(key);
          else next.delete(key);
          return next;
        }),
      ),
      window.tanacode.browser.onViewport(({ sessionId: id, ...next }) => setViewports((prev) => ({ ...prev, [id]: next }))),
      window.tanacode.browser.onThrottle(({ sessionId: _, tabId, ...next }) =>
        setThrottles((prev) => {
          const { [tabId]: __, ...rest } = prev;
          return next.cpu !== 1 || next.network ? { ...rest, [tabId]: next } : rest;
        }),
      ),
      // Claude が、まだタブの無いセッションでページを開く
      window.tanacode.browser.onOpen(({ sessionId: id, url: next }) => {
        const current = activeRef.current.get(id);
        const wv = current ? views.current.get(current) : undefined;
        if (wv) wv.src = next;
        else openTab(id, next);
      }),
      // ページが新しいウィンドウで開こうとした（target=_blank・window.open）か、Claude が新しいタブで開く
      window.tanacode.browser.onNewTab(({ sessionId: id, url: next, background }) => openTab(id, next, { activate: !background })),
      window.tanacode.browser.onSelectTab(({ sessionId: id, tabId }) => {
        if (tabsRef.current.get(id)?.includes(tabId)) activate(id, tabId);
      }),
      window.tanacode.browser.onCloseTab(({ sessionId: id, tabId }) => closeTab(id, tabId)),
      window.tanacode.browser.onAsk(({ sessionId: id, ask: next }) =>
        setAsks((prev) => {
          if (next) return { ...prev, [id]: next };
          const { [id]: _, ...rest } = prev;
          return rest;
        }),
      ),
      window.tanacode.browser.onPopups(popupsChanged),
      window.tanacode.browser.onLogin((change) => setLogins((prev) => withLogin(prev, change))),
      window.tanacode.browser.onRemember((change) => setRemembers((prev) => withRemember(prev, change))),
    ];
    void window.tanacode.browser.popups().then((list) => list.forEach(popupsChanged));
    void window.tanacode.browser.remembers().then((list) => setRemembers((prev) => list.reduce(withRemember, prev)));
    void window.tanacode.browser.logins().then((list) => setLogins((prev) => list.reduce(withLogin, prev)));
    // 画面を作り直したとき（ウィンドウを閉じて開き直した）も、頼まれている操作の帯を出す
    void window.tanacode.browser.asks().then((list) =>
      setAsks((prev) => ({ ...Object.fromEntries(list.flatMap((c) => (c.ask ? [[c.sessionId, c.ask]] : []))), ...prev })),
    );
    // スマホの画面で、つなぎ直したとき（切れていた間に開いた・閉じたポップアップと、頼まれた操作は届いていない）。
    // ポップアップは変わったときだけ入れ替える（popupsChanged）。頼まれている操作は、今の一覧で置き換える（変わっていなければ入れ替えない）
    offs.push(
      onRemoteResync(() => {
        void window.tanacode.browser.popups().then((list) => list.forEach(popupsChanged));
        void window.tanacode.browser.asks().then((list) =>
          setAsks((prev) => keepIfSame(prev, Object.fromEntries(list.flatMap((c) => (c.ask ? [[c.sessionId, c.ask]] : []))))),
        );
      }),
    );
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ポップアップの一覧が変わった。新しく開いたものは、Claude が操作していなければ今のタブにする（人が押して開いたログインの窓などを、すぐ見せる。
  // Claude の操作中に替えると、Claude の今のタブが替わってしまう）。今のタブにしていたものが閉じたら、開いたタブへ戻る（無ければ最後のタブ）
  function popupsChanged({ sessionId: sid, popups: next }: BrowserPopupsChange) {
    const before = popupsRef.current[sid] ?? [];
    popupsRef.current = { ...popupsRef.current, [sid]: next };
    setPopups((prev) => ({ ...prev, [sid]: next }));
    const current = activeRef.current.get(sid) ?? null;
    const gone = before.find((popup) => popup.tabId === current && !next.some((n) => n.tabId === popup.tabId));
    const opened = next.filter((popup) => !before.some((b) => b.tabId === popup.tabId));
    if (opened.length > 0 && !claudeRef.current[sid]?.active) activate(sid, opened[opened.length - 1]!.tabId);
    else if (gone) {
      const tabs = tabsRef.current.get(sid) ?? [];
      activate(sid, tabs.includes(gone.openerTabId) ? gone.openerTabId : (tabs[tabs.length - 1] ?? next[next.length - 1]?.tabId ?? null));
    }
  }

  // ターミナルのリンクを ⌘ クリックした（openInBrowser）。見ているセッションのブラウザの新しいタブで開き、ブラウザを出す。
  // Claude がそのセッションのブラウザを操作している間は、タブを足すだけで選ばない（Claude の操作は今のタブに対して行うので、
  // 操作の途中で今のタブが替わると、Claude が人の開いたページを、前のページのつもりで押したり打ったりしてしまう）。
  // 人が開いたタブも、Claude が読めるのは許す先（localhost など）のページだけ（ほかのページは、Claude が navigate で人に許可を求めてから）
  useOpenInBrowser((requested, raw) => {
    const sid = requested ?? sessionId;
    const next = normalizeUrl(raw);
    if (!sid || sid !== sessionId || !next) return false;
    openTab(sid, next, { activate: !claude[sid]?.active });
    onShow();
    return true;
  });

  // 消した・アーカイブしたセッションのタブは閉じる
  const liveKey = liveSessionIds.join(',');
  useEffect(() => {
    const live = new Set(liveSessionIds);
    for (const sid of [...tabsRef.current.keys()]) if (!live.has(sid)) closeSession(sid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey]);

  // 見せるセッションの今のタブだけを出す。Claude が操作したセッションの今のタブは、透明にして描かせたままにする。
  // 描く前に決める（裏で開いたタブが、一瞬見えないように）
  useLayoutEffect(() => {
    for (const [sid, list] of tabsRef.current) {
      const current = activeRef.current.get(sid);
      for (const tabId of list) {
        const wv = views.current.get(tabId);
        if (!wv) continue;
        const shown = visible && sid === sessionId && tabId === current;
        const background = !shown && ((tabId === current && operated.has(sid)) || mirrored.has(`${sid}\n${tabId}`));
        const w = viewports[sid]?.width ?? 0;
        const h = viewports[sid]?.custom?.height ?? 0;
        const other = background && sid !== sessionId;
        Object.assign(wv.style, {
          display: shown || background ? '' : 'none',
          opacity: background ? '0' : '',
          pointerEvents: background ? 'none' : '',
          zIndex: background ? '-1' : '',
          // ほかのセッションの大きさは、そのセッションのもの（見せているセッションは枠の大きさに合わせる）
          width: other && w ? `${w}px` : '',
          height: other && h ? `${h}px` : '',
        });
      }
    }
  });

  // 見ていない間の大きさを、ブラウザを開いたときの場所（中央の列）に合わせる
  const offstage = !visible && ([...operated].some((sid) => activeRef.current.has(sid)) || mirrored.size > 0);
  useEffect(() => {
    const parent = paneRef.current?.parentElement;
    if (!offstage || !parent) return;
    const measure = () => setOffstageSize({ width: parent.clientWidth, height: parent.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [offstage]);

  useEffect(() => setAddress(activePopup ? activePopup.url : (url ?? '')), [sessionId, activeTab, url, activePopup?.url]);

  // 人がブラウザを出したとき・セッションを替えたときに、まだ何も開いていなければ（空のタブも）、すぐ URL を貼れるようにアドレス欄にカーソルを置く。
  // Claude が操作を始めてブラウザが出たときや、Claude がタブを開く・選ぶ・閉じたときは置かない（チャットに打っている途中で奪わない）。
  // 人がタブを選んだ・閉じた・開いたときは、それぞれのところで置く
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    const shown = visible ? sessionId : null;
    if (shown === shownFor.current) return;
    shownFor.current = shown;
    if (shown && !url && !claude[shown]?.active) addressRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, sessionId]);
  // 直す前の effect と同じく、その場で置く（タブはマウスを押したときに選ぶので、押した既定の動きで外れる。直す前と同じ動き）
  const focusAddressIfEmpty = (sid: string) => {
    const tabId = activeRef.current.get(sid);
    const next = tabId ? pages[tabId]?.url : undefined;
    if (!next || next === 'about:blank') addressRef.current?.focus();
  };

  // セッションやタブを切り替えたり閉じたりしたら、要素選びをやめる
  useEffect(() => {
    if (picking) cancelPick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, sessionId, activeTab]);

  const current = () => (activeTab ? views.current.get(activeTab) : undefined);

  // ショートカット（layout/shortcuts.ts）。⌘4: ブラウザを出していれば、ページへ（まだ何も開いていなければアドレス欄へ）/
  // ⌃Tab・⌃⇧Tab: ブラウザにフォーカスがあれば、タブを順に送る / ⌘W: ブラウザにフォーカスがあるときだけ、今のタブを閉じる（ほかの欄で押したら何もしない）
  const focusPage = () => {
    const wv = current();
    if (wv && url) wv.focus();
    else addressRef.current?.focus();
  };
  const focusPageRef = useRef(focusPage);
  focusPageRef.current = focusPage;
  // タブを送った・閉じたあと、描き終えてからページへ移す。それまでに人がほかへ移っていたら（ウインドウが裏にあって描くのが遅れ、
  // その間に ⌘1 などで一覧へ移ったなど）、あとから奪わない。移してよいのは、閉じたタブと一緒にフォーカスが落ちた（body）か、ブラウザの中にあるときだけ
  const focusPageLater = () =>
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body || paneRef.current?.contains(active)) focusPageRef.current();
    });
  useShortcuts((shortcut) => {
    if (!sessionId) return false;
    const pane = focusedPane();
    switch (shortcut) {
      case 'focusContent':
        if (!visible) return false;
        focusPage();
        return true;
      case 'nextTab':
      case 'previousTab': {
        if (pane !== 'browser') return false;
        const next = stepIn([...(tabsRef.current.get(sessionId) ?? []), ...sessionPopups.map((popup) => popup.tabId)], activeTab, shortcut === 'nextTab' ? 1 : -1, true);
        if (next && next !== activeTab) {
          activate(sessionId, next);
          focusPageLater();
        }
        return true;
      }
      case 'closeTab':
        if (pane !== 'browser') return false;
        if (activeTab) closeTab(sessionId, activeTab);
        // 閉じたタブにフォーカスがあったので、移った先のタブへ（続けて ⌘W・⌃Tab を押せるように）
        focusPageLater();
        return true;
      default:
        return false;
    }
  });

  const go = (input: string) => {
    const next = normalizeUrl(input);
    if (!next || !sessionId) return;
    const wv = current();
    if (wv) wv.src = next;
    else openTab(sessionId, next);
  };

  const newTab = () => {
    if (!sessionId) return;
    openTab(sessionId, null);
    addressRef.current?.focus();
  };

  const pickRun = useRef(0);
  const cancelPick = () => {
    pickRun.current++;
    setPicking(false);
    for (const wv of views.current.values()) void wv.executeJavaScript(CANCEL_PICKER_SCRIPT).catch(() => undefined);
  };

  const pick = async () => {
    const wv = current();
    if (!wv || !sessionId) return;
    if (picking) {
      cancelPick();
      return;
    }
    setPicking(true);
    wv.focus();
    const id = sessionId;
    const run = ++pickRun.current;
    try {
      const picked = await wv.executeJavaScript<PickedElement | null>(pickerScript(), true);
      if (!picked) return;
      const attachments: string[] = [];
      const shot = await capture(wv, picked).catch(() => null);
      if (shot) attachments.push(shot);
      insertIntoChat(id, describePicked(picked), attachments);
    } finally {
      if (pickRun.current === run) setPicking(false);
    }
  };

  const sendErrors = () => {
    if (!page || !activeTab || !sessionId || page.consoleErrors.length === 0) return;
    // エラーの文はページが書けるので、中に ``` があってもブロックから抜けないようにする
    insertIntoChat(sessionId, t('preview.chat.consoleErrors', { url: page.url, errors: codeBlock(page.consoleErrors.join('\n')) }));
    update(activeTab, { consoleErrors: [] });
  };

  const wv = current();
  const shown = !!url && !!wv;

  return (
    <div
      ref={paneRef}
      className={`preview-pane${offstage ? ' offstage' : ''}`}
      hidden={!visible && !offstage}
      aria-hidden={!visible}
      style={offstage && offstageSize ? { width: offstageSize.width, height: offstageSize.height } : undefined}
    >
      {sessionId && sessionTabs.length + sessionPopups.length > 0 && (
        <TabStrip
          tabs={[
            ...sessionTabs.map((id) => ({ id, title: pages[id]?.title ?? '', url: pages[id]?.url ?? '', loading: pages[id]?.loading ?? false })),
            ...sessionPopups.map((popup) => ({ id: popup.tabId, title: popup.title, url: popup.url, loading: false, popup: true })),
          ]}
          active={activeTab}
          onSelect={(tabId) => {
            if (tabId === activeTab) return;
            activate(sessionId, tabId);
            focusAddressIfEmpty(sessionId);
          }}
          onClose={(tabId) => {
            closeTab(sessionId, tabId);
            if (tabId === activeTab) focusAddressIfEmpty(sessionId);
          }}
          onNew={newTab}
        />
      )}
      <div className="preview-toolbar">
        <IconButton icon={ArrowLeftIcon} label={t('common.back')} disabled={!page?.canGoBack} onClick={() => wv?.goBack()} />
        <IconButton icon={ArrowRightIcon} label={t('preview.toolbar.forward')} disabled={!page?.canGoForward} onClick={() => wv?.goForward()} />
        <IconButton
          icon={page?.loading ? StopIcon : ReloadIcon}
          label={page?.loading ? t('preview.toolbar.stop') : t('preview.toolbar.reload')}
          disabled={!shown}
          onClick={() => (page?.loading ? wv?.stop() : wv?.reload())}
        />
        <form
          className="preview-address"
          onSubmit={(e) => {
            e.preventDefault();
            go(address);
          }}
        >
          <input
            ref={addressRef}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            readOnly={!!activePopup}
            onFocus={(e) => e.target.select()}
            placeholder="http://localhost:3000"
            spellCheck={false}
            aria-label={t('preview.toolbar.address')}
          />
        </form>
        <select
          className="preview-width"
          value={viewport?.custom ? 'custom' : width}
          onChange={(e) => {
            if (!sessionId || e.target.value === 'custom') return;
            // Claude が決めた大きさをやめて、選んだ幅にする
            if (viewport?.custom) window.tanacode.browser.resetViewport(sessionId);
            setViewports((prev) => ({ ...prev, [sessionId]: { width: Number(e.target.value) } }));
          }}
          title={t('preview.toolbar.width')}
        >
          {viewport?.custom && <option value="custom">{viewportLabel(viewport.width, viewport.custom)}</option>}
          {WIDTHS.map((w) => (
            <option key={w.value} value={w.value}>
              {t(`preview.width.${w.name}`)}
            </option>
          ))}
        </select>
        <IconButton
          icon={PointerIcon}
          label={picking ? t('preview.toolbar.stopPicking') : t('preview.toolbar.pick')}
          tip={picking ? undefined : t('preview.toolbar.pickTip')}
          pressed={picking}
          disabled={!shown}
          onClick={() => void pick()}
        />
        {throttle && activeTab && sessionId && (
          <ThrottleBadge throttle={throttle} onClear={() => window.tanacode.browser.clearThrottle(sessionId, activeTab)} />
        )}
        {page && page.consoleErrors.length > 0 && (
          <button
            className="ghost-button preview-errors"
            onClick={sendErrors}
            aria-label={t('preview.toolbar.errorCount', { count: page.consoleErrors.length })}
            data-tip={t('preview.toolbar.errorsTip', { errors: page.consoleErrors.slice(-5).join('\n') })}
          >
            <WarningIcon size={14} />
            {page.consoleErrors.length}
          </button>
        )}
        <IconButton
          icon={ExternalLinkIcon}
          label={t('preview.toolbar.openExternal')}
          disabled={!shown}
          onClick={() => url && void window.tanacode.browser.openExternal(url)}
        />
        <IconButton icon={CodeIcon} label={t('preview.toolbar.devTools')} disabled={!shown} onClick={() => wv?.openDevTools()} />
        <IconButton icon={CloseIcon} label={t('preview.toolbar.close')} onClick={onClose} />
      </div>
      {ask && sessionId ? (
        <AskBar key={ask.id} message={ask.message} login={ask.login === true} onAnswer={(answer) => window.tanacode.browser.answer(sessionId, ask.id, answer)} />
      ) : (
        activity?.active && <ClaudeBar label={activity.label} />
      )}
      {login && sessionId && (
        <LoginBar key={login.id} login={login} onAnswer={(answer) => window.tanacode.browser.answerLogin(sessionId, login.id, answer)} />
      )}
      {remember && sessionId && (
        <RememberBar key={remember.id} offer={remember} onAnswer={(use) => window.tanacode.browser.answerRemember(sessionId, remember.id, use)} />
      )}
      {picking && <div className="preview-hint">{t('preview.hint.picking')}</div>}
      {page?.error && (
        <div className="preview-hint error">
          <span>{page.error}</span>
          <IconButton icon={ReloadIcon} label={t('preview.hint.retry')} onClick={() => wv?.reload()} />
        </div>
      )}
      <div
        className={`preview-body${width || height ? ' framed' : ''}${viewport?.custom ? ' sized' : ''}`}
        style={{ '--preview-width': width ? `${width}px` : '100%', '--preview-height': height ? `${height}px` : '100%' } as React.CSSProperties}
      >
        <div className="preview-frame" ref={hostRef}>
          {activity?.box && visible && <ClickBox rect={activity.box} />}
          {activity?.touches && visible && <TouchPoints points={activity.touches} />}
        </div>
        {activePopup && sessionId && <PopupCanvas key={activePopup.tabId} sessionId={sessionId} tabId={activePopup.tabId} visible={visible} />}
        {!url && !activePopup && (
          <div className="preview-empty">
            <p>{t('preview.hint.empty')}</p>
          </div>
        )}
      </div>
    </div>
  );
});

// popup: ページが開いたポップアップ（印を付け、題も URL も無ければ「空のページ」と出す）
type TabInfo = { id: string; title: string; url: string; loading: boolean; popup?: boolean };

// ブラウザのタブの並び。中ボタンのクリックでも閉じる
export function TabStrip({
  tabs,
  active,
  onSelect,
  onClose,
  onNew,
}: {
  tabs: TabInfo[];
  active: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
}) {
  return (
    <div className="preview-tabs" role="tablist" aria-label={t('preview.tabs.label')}>
      {tabs.map((tab) => {
        const label = tab.title || (tab.url && tab.url !== 'about:blank' ? tab.url.replace(/^https?:\/\//, '') : t(tab.popup ? 'preview.popup.untitled' : 'preview.tabs.untitled'));
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={tab.id === active}
            className={`preview-tab reveal-host${tab.id === active ? ' active' : ''}${tab.popup ? ' popup' : ''}`}
            title={tab.url && tab.url !== 'about:blank' ? `${tab.title ? `${tab.title}\n` : ''}${tab.url}` : undefined}
            onMouseDown={(e) => {
              if (e.button === 0) onSelect(tab.id);
            }}
            onAuxClick={(e) => {
              if (e.button === 1) onClose(tab.id);
            }}
          >
            {tab.loading && <span className="tool-dot running" />}
            {tab.popup && <span className="preview-tab-badge">{t('preview.popup.badge')}</span>}
            <span className="preview-tab-title">{label}</span>
            <IconButton
              icon={CloseIcon}
              size="sm"
              reveal
              label={t(tab.popup ? 'preview.popup.close' : 'preview.tabs.close')}
              tip={tab.id === active ? t('preview.tabs.closeTip') : undefined}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => onClose(tab.id)}
            />
          </div>
        );
      })}
      <IconButton icon={AddIcon} size="sm" className="preview-tab-new" label={t('preview.tabs.new')} onClick={onNew} />
    </div>
  );
}

// 「Claude が操作中」の帯。label: 今の操作（スクリーンショット・クリックなど）
export function ClaudeBar({ label }: { label: string | null }) {
  return (
    <div className="preview-claude" role="status">
      <Busy>{t('preview.claude.operating')}</Busy>
      {label && <span className="preview-claude-label">{label}</span>}
    </div>
  );
}

// 「あなたの番です」の帯。Claude がユーザーに頼んだ操作（ask_user_to_act）と、「終わった」「できない」のボタン。
// 「できない」は、ひとこと理由を書いて送る（書かなくてもよい）。押すまで、Claude はブラウザを使わずに待っている。
// login: ログインを頼んでいるように見える（main が決める）。1Password から入れられることの案内を添える（「もう出さない」まで）
export function AskBar({ message, login = false, onAnswer }: { message: string; login?: boolean; onAnswer: (answer: BrowserAnswer) => void }) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const hint = useCredentialHint();
  return (
    <div className="preview-ask" role="region" aria-label={t('preview.ask.label')}>
      <div className="preview-ask-text" role="status">
        <span className="preview-ask-title">{t('preview.ask.title')}</span>
        <span className="preview-ask-message">{message}</span>
      </div>
      {declining ? (
        <form
          className="preview-ask-actions"
          onSubmit={(e) => {
            e.preventDefault();
            onAnswer({ done: false, reason: reason.trim() });
          }}
        >
          <input
            className="preview-ask-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') setDeclining(false);
            }}
            placeholder={t('preview.ask.reasonPlaceholder')}
            aria-label={t('preview.ask.reasonLabel')}
            autoFocus
          />
          <button type="submit" className="send-button">
            {t('preview.ask.send')}
          </button>
          <button type="button" className="ghost-button" onClick={() => setDeclining(false)}>
            {t('common.back')}
          </button>
        </form>
      ) : (
        <div className="preview-ask-actions">
          <button className="send-button" onClick={() => onAnswer({ done: true, reason: '' })}>
            {t('preview.ask.done')}
          </button>
          <button className="ghost-button" onClick={() => setDeclining(true)}>
            {t('preview.ask.decline')}
          </button>
        </div>
      )}
      {login && hint.shown && <CredentialHint onHide={hint.hide} />}
    </div>
  );
}

// タブの入力欄の一覧に、出した・消した（login が null）を当てる
function withRemember(prev: Record<string, BrowserRememberOffer>, { sessionId, offer }: BrowserRememberChange): Record<string, BrowserRememberOffer> {
  if (offer) return { ...prev, [sessionId]: offer };
  const { [sessionId]: _, ...rest } = prev;
  return rest;
}

function withLogin(prev: Record<string, BrowserLogin>, { tabId, login }: BrowserLoginChange): Record<string, BrowserLogin> {
  if (login) return { ...prev, [tabId]: login };
  const { [tabId]: _, ...rest } = prev;
  return rest;
}

// ページが求めた HTTP の認証（Basic など）の入力欄。人が入れた値は main がページにだけ渡し、Claude には渡さない。
// 求めた先（オリジン）は省略せずに出す（ほかのサイトの認証と見分けられるように）。realm はサイトが自由に書けるので、サイトの言葉として括って出す。
// 急に出ても、入れている途中の文字を取らないよう、フォーカスは移さない。Esc でキャンセル。1Password から入れられることの案内も添える（CredentialHint）
export function LoginBar({ login, onAnswer }: { login: BrowserLogin; onAnswer: (answer: BrowserLoginAnswer) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const hint = useCredentialHint();
  const message = login.proxy ? 'preview.login.proxy' : login.popup ? 'preview.login.popup' : 'preview.login.page';
  const escape = (e: React.KeyboardEvent) => {
    if (!e.nativeEvent.isComposing && e.key === 'Escape') onAnswer(null);
  };
  return (
    <form
      className="preview-login"
      aria-label={t('preview.login.label')}
      onSubmit={(e) => {
        e.preventDefault();
        onAnswer({ username, password });
      }}
    >
      <div className="preview-login-text" role="status">
        <span className="preview-ask-title">{t('preview.login.title')}</span>
        <span className="preview-login-message">
          {t(message, { origin: login.origin })}
          {login.realm && <span className="preview-login-realm">{t('preview.login.realm', { realm: login.realm })}</span>}
          {login.retry && <span className="preview-login-warning">{t('preview.login.retry')}</span>}
          {login.insecure && <span className="preview-login-warning">{t('preview.login.insecure')}</span>}
          <span className="preview-login-note">{t(login.proxy ? 'preview.login.proxyPrivate' : 'preview.login.private')}</span>
        </span>
      </div>
      <div className="preview-ask-actions preview-login-actions">
        <input
          className="preview-ask-reason preview-login-input"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={escape}
          placeholder={t('preview.login.username')}
          aria-label={t('preview.login.username')}
          autoComplete="username"
          spellCheck={false}
        />
        <input
          className="preview-ask-reason preview-login-input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={escape}
          placeholder={t('preview.login.password')}
          aria-label={t('preview.login.password')}
          autoComplete="current-password"
        />
        <button type="submit" className="send-button">
          {t('preview.login.submit')}
        </button>
        <button type="button" className="ghost-button" onClick={() => onAnswer(null)}>
          {t('preview.login.cancel')}
        </button>
      </div>
      {/* 1Password のアイテムのリンクを Claude に渡せば、Claude が fill_credential でこの入力欄に答えられる（プロキシの認証には答えられないので出さない） */}
      {!login.proxy && hint.shown && <CredentialHint onHide={hint.hide} />}
    </form>
  );
}

// 1Password から入れたあとの「このサイトでは、次からこのアイテムを使いますか？」の帯（browser-credential-offers.ts）。
// 「使う」を押したときだけ、サイトごとの控え（MCP の設定の「サイトごとの 1Password のアイテム」）に足す。「使わない」・Esc で閉じる。
// Claude は返事を待たずに続けているので、ほかの帯と違って急がせない色（ページの上の知らせ）にする。フォーカスは移さない
export function RememberBar({ offer, onAnswer }: { offer: BrowserRememberOffer; onAnswer: (use: boolean) => void }) {
  return (
    <div
      className="preview-remember"
      role="region"
      aria-label={t('preview.remember.label')}
      onKeyDown={(e) => {
        if (!e.nativeEvent.isComposing && e.key === 'Escape') onAnswer(false);
      }}
    >
      <LockIcon size={14} />
      <p className="preview-remember-text">
        {t('preview.remember.question', { site: offer.site, title: offer.title })}
        <span className="preview-remember-note">{t('preview.remember.note')}</span>
      </p>
      <div className="preview-ask-actions">
        <button type="button" className="send-button" onClick={() => onAnswer(true)}>
          {t('preview.remember.use')}
        </button>
        <button type="button" className="ghost-button" onClick={() => onAnswer(false)}>
          {t('preview.remember.skip')}
        </button>
      </div>
    </div>
  );
}

// Claude がこれから押す要素の枠（ページの上に重ねる。ページの中には描かない）
export function ClickBox({ rect }: { rect: BrowserRect }) {
  return <div className="preview-click-box" style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }} />;
}

// Claude がタッチしている指の位置（丸。ページの上に重ねる）
export function TouchPoints({ points }: { points: BrowserPoint[] }) {
  return (
    <>
      {points.map((p, i) => (
        <div key={i} className="preview-touch" style={{ left: p.x, top: p.y }} />
      ))}
    </>
  );
}

// ツールバーに出す、Claude が決めた画面の大きさ（「iPhone 15（393×852 @3x）」「390×844」「幅 390 @3x」。0 は枠いっぱいなので書かない）
export function viewportLabel(width: number, custom: NonNullable<Viewport['custom']>): string {
  const dims =
    width && custom.height
      ? `${width}×${custom.height}`
      : width
        ? t('preview.width.widthOnly', { width })
        : custom.height
          ? t('preview.width.heightOnly', { height: custom.height })
          : t('preview.width.full');
  const size = `${dims}${custom.deviceScaleFactor ? ` @${custom.deviceScaleFactor}x` : ''}`;
  return custom.device ? t('preview.width.customDevice', { device: custom.device, size }) : t('preview.width.custom', { size });
}

// Claude がタブを遅くしている印（ツールバー）。押すと、元の速さに戻す
export function ThrottleBadge({ throttle, onClear }: { throttle: Throttle; onClear: () => void }) {
  const state = [
    ...(throttle.cpu !== 1 ? [t('preview.throttle.cpu', { rate: throttle.cpu })] : []),
    ...(throttle.network ? [t(`preview.throttle.network.${throttle.network}`)] : []),
  ].join(t('preview.throttle.separator'));
  return (
    <button className="ghost-button preview-throttle" onClick={onClear} aria-label={t('preview.throttle.label', { state })} data-tip={t('preview.throttle.tip')}>
      {state}
      <CloseIcon size={12} />
    </button>
  );
}

// 選んだ要素のまわりを切り出して画像にし、添付として保存する
async function capture(wv: Webview, picked: PickedElement): Promise<string | null> {
  const pad = 8;
  const x = Math.max(0, Math.floor(picked.rect.x - pad));
  const y = Math.max(0, Math.floor(picked.rect.y - pad));
  const width = Math.min(picked.viewport.width - x, Math.ceil(picked.rect.width + pad * 2));
  const height = Math.min(picked.viewport.height - y, Math.ceil(picked.rect.height + pad * 2));
  if (width <= 0 || height <= 0) return null;
  const image = await wv.capturePage({ x, y, width, height });
  if (image.isEmpty()) return null;
  const base64 = image.toDataURL().split(',')[1] ?? '';
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return window.tanacode.attachments.save('preview-element.png', bytes);
}
