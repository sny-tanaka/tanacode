import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { vi, type Mock } from 'vitest';

// アプリの入り口（src/main/index.ts）を、Electron を起動せずに読み込んで動かす部品（test/main-*.test.ts 用）。
// - electron を作り物（下の FakeWindow など）に差し替える。app.whenReady はすぐに済むので、読み込むと起動の流れが最後まで進み、
//   IPC の受け口（ipcMain.handle・ipcMain.on）・メニュー・ウインドウが作られる。テストはそれを呼び、押し、知らせを送る
// - Claude Code・pty ホスト・ソケット・監視など、重いもの・外に出るものの部品は、呼ばれ方を控える作り物に差し替える。
//   作り物のメソッドは、既定では「どのメソッドが、どの引数で呼ばれたか」をそのまま返す（受け口が、正しい相手に、
//   引数を取り違えずに渡し、返事をそのまま返すかを、戻り値で確かめられる）
// - アプリの設定（AppSettings）・ウインドウの位置の保存（window-state）・通知の文（notice-text）・shared は本物。
//   userData・ダウンロードのフォルダは、使い捨てのフォルダにする
// index.ts は読み込むたびに状態（開いたフォルダ・終了の確認など）を持つので、boot() は毎回読み込み直す

// 作り物の部品（メソッドはどれも vi.fn）
export type Fake = Record<string, Mock>;

// 呼ばれたメソッドと引数を、そのまま返す（返事を取り違えていないかも、これで分かる）
const echo = (call: string) => (_self: Created, ...args: unknown[]) => ({ call, args });
// 作業フォルダごとに作るもの（Workspace・SourceControl）。どのフォルダで作ったかも返す。読み取りは非同期。
// state.failingCwds のフォルダでは失敗する（決めたもので。決めていなければ EACCES のエラー）
const echoIn = (call: string) => (self: Created, ...args: unknown[]) => {
  const cwd = String(self.args[0]);
  if (!state.failingCwds.has(cwd)) return Promise.resolve({ call, cwd, args });
  return Promise.reject(state.failingCwds.get(cwd) ?? new Error(`EACCES: ${call}`));
};

type Created = { name: string; args: unknown[]; instance: Fake };
type Impl = (self: Created, ...args: never[]) => unknown;

// --- Electron の作り物 ---

type Listener = (...args: never[]) => unknown;
export class Emitter {
  readonly events = new Map<string, Listener[]>();
  on(event: string, listener: Listener): this {
    this.events.set(event, [...(this.events.get(event) ?? []), listener]);
    return this;
  }
  once(event: string, listener: Listener): this {
    return this.on(event, listener);
  }
  // 受け手を呼ぶ（引数は Electron と同じ形で、テストが渡す）
  emit(event: string, ...args: unknown[]): unknown[] {
    return (this.events.get(event) ?? []).map((listener) => (listener as (...a: unknown[]) => unknown)(...args));
  }
  has(event: string): boolean {
    return (this.events.get(event)?.length ?? 0) > 0;
  }
}

// preventDefault を呼んだかを控える、Electron のイベント
export const fakeEvent = <T extends object>(extra?: T) => ({ preventDefault: vi.fn(), ...extra }) as { preventDefault: Mock } & T;

export class FakeWebContents extends Emitter {
  readonly sent: [string, unknown][] = [];
  destroyed = false;
  url = 'file:///app/out/renderer/index.html';
  type = 'window';
  // 使うセッション（プレビューのページが開いたポップアップの見分けに使う。決めていなければ無し）
  session: unknown = undefined;
  windowOpenHandler: ((details: { url: string; disposition?: string }) => { action: string }) | null = null;
  send = vi.fn((channel: string, payload: unknown) => {
    this.sent.push([channel, payload]);
  });
  isDestroyed = () => this.destroyed;
  getURL = () => this.url;
  getType = () => this.type;
  setWindowOpenHandler = vi.fn((handler: FakeWebContents['windowOpenHandler']) => {
    this.windowOpenHandler = handler;
  });
  focus = vi.fn(() => undefined);
  close = vi.fn(() => {
    this.destroyed = true;
  });
  // 読み込んだものが、画面の URL になる
  loadURL = vi.fn((url: string) => {
    this.url = url;
  });
  loadFile = vi.fn((path: string) => {
    this.url = pathToFileURL(path).href;
  });
  // メインフレーム（画面からの呼び出し・知らせの送り元。親のフレームは無い）
  get mainFrame(): FakeFrame {
    return { url: this.url, parent: null };
  }
}

// 画面のフレーム（WebFrameMain）。parent が無いものがメインフレーム
export type FakeFrame = { url: string; parent: FakeFrame | null };

// 足したプロファイルの画面（WebContentsView）。ウインドウに重ねて、見ているものだけを出す
export class FakeView {
  readonly webContents = new FakeWebContents();
  visible = true;
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  constructor(readonly options: Record<string, unknown>) {
    this.webContents.type = 'browserView';
    state.views.push(this);
  }
  setVisible = vi.fn((visible: boolean) => {
    this.visible = visible;
  });
  setBounds = vi.fn((bounds: FakeView['bounds']) => {
    this.bounds = bounds;
  });
  setBackgroundColor = vi.fn((_color: string) => undefined);
}

export class FakeWindow extends Emitter {
  readonly webContents = new FakeWebContents();
  destroyed = false;
  minimized = false;
  maximized = false;
  fullScreen = false;
  focused = false;
  bounds = { x: 40, y: 30, width: 1400, height: 900 };
  // 作ったときの位置と大きさ（API で決めた最後のもの）
  private readonly created = this.bounds;
  // ウインドウに重ねた画面（足したプロファイルのもの）
  readonly contentView = {
    children: [] as FakeView[],
    addChildView: vi.fn((view: FakeView) => {
      this.contentView.children.push(view);
    }),
    removeChildView: vi.fn((view: FakeView) => {
      this.contentView.children = this.contentView.children.filter((v) => v !== view);
    }),
  };
  constructor(readonly options: Record<string, unknown>) {
    super();
    state.windows.push(this);
  }
  // フォーカスのあるウインドウ（無ければ null）
  static getFocusedWindow = () => state.windows.find((w) => w.focused && !w.destroyed) ?? null;
  getContentBounds = () => ({ x: 0, y: 0, width: this.bounds.width, height: this.bounds.height - 28 });
  isDestroyed = () => this.destroyed;
  isMaximized = () => this.maximized;
  isFullScreen = () => this.fullScreen;
  isMinimized = () => this.minimized;
  isFocused = () => this.focused;
  isNormal = () => !this.maximized && !this.fullScreen && !this.minimized;
  getBounds = () => this.bounds;
  // macOS の Electron と同じく、最大化・フルスクリーンの間は、ドラッグで動かしたあとを追わず、API で決めた最後の位置を返す
  getNormalBounds = () => (this.isNormal() ? this.bounds : this.created);
  maximize = vi.fn(() => {
    this.maximized = true;
  });
  restore = vi.fn(() => {
    this.minimized = false;
  });
  show = vi.fn(() => undefined);
  showInactive = vi.fn(() => undefined);
  setTitle = vi.fn((_title: string) => undefined);
  focus = vi.fn(() => undefined);
  loadURL = vi.fn((url: string) => this.webContents.loadURL(url));
  loadFile = vi.fn((path: string) => this.webContents.loadFile(path));
}

export class FakeSession extends Emitter {
  requestHandler: ((contents: unknown, permission: string, callback: (ok: boolean) => void, details: { isMainFrame: boolean }) => void) | null = null;
  checkHandler: ((contents: unknown, permission: string, origin: string, details: { isMainFrame: boolean }) => boolean) | null = null;
  setPermissionRequestHandler = (handler: FakeSession['requestHandler']) => {
    this.requestHandler = handler;
  };
  setPermissionCheckHandler = (handler: FakeSession['checkHandler']) => {
    this.checkHandler = handler;
  };
  // 証明書の確かめ方（setCertificateVerifyProc。アプリ内ブラウザのセッションにだけ付ける）
  verifyProc: ((request: { hostname: string; verificationResult: string; errorCode: number }, callback: (result: number) => void) => void) | null = null;
  setCertificateVerifyProc = (proc: FakeSession['verifyProc']) => {
    this.verifyProc = proc;
  };
}

export class FakeNotification extends Emitter {
  constructor(readonly options: Record<string, unknown>) {
    super();
  }
  static isSupported = () => state.notificationSupported;
  show = vi.fn(() => {
    state.notifications.push(this);
  });
}

// メニューの項目（Menu.buildFromTemplate に渡したもの）
export type MenuItem = {
  id?: string;
  label?: string;
  role?: string;
  type?: string;
  checked?: boolean;
  accelerator?: string;
  submenu?: MenuItem[];
  click?: (item: MenuItem) => void;
};

// --- テストから見る状態（boot() のたびに作り直す） ---

function freshState() {
  return {
    safeStorageAvailable: true,
    utilityProcesses: [] as (Emitter & { modulePath: string; posted: unknown[]; killed: boolean })[],
    root: '',
    userData: '',
    downloads: '',
    appPath: '',
    resources: '',
    packaged: false,
    // Mac の優先する言語（app.getPreferredSystemLanguages）。言語の設定が「システムに合わせる」のときに使う
    preferredLanguages: ['ja-JP'],
    handlers: new Map<string, (...args: unknown[]) => unknown>(),
    listeners: new Map<string, (...args: unknown[]) => unknown>(),
    app: new Emitter(),
    // Electron の準備ができる（app.whenReady。既定はすぐに済む）
    whenReady: vi.fn(async (): Promise<void> => undefined),
    quit: vi.fn((..._args: unknown[]) => undefined),
    // 同じ userData で動いているアプリが、ほかに無い（app.requestSingleInstanceLock。false は 2 つめの起動）
    singleInstanceLock: true,
    // app.requestSingleInstanceLock に渡したもの（1 つめのアプリの second-instance に届く）
    requestSingleInstanceLock: vi.fn((_data?: unknown) => undefined),
    // 終わったあとに起動し直す（app.relaunch）
    relaunch: vi.fn(() => undefined),
    // macOS 以外では無い
    dock: { setIcon: vi.fn((_path: string) => undefined), hide: vi.fn(() => undefined) } as { setIcon: Mock; hide: Mock } | undefined,
    windows: [] as FakeWindow[],
    views: [] as FakeView[],
    displays: [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
    menu: null as MenuItem[] | null,
    // Menu.sendActionToFirstResponder で送った macOS の操作
    firstResponderActions: [] as string[],
    defaultSession: new FakeSession(),
    partitions: new Map<string, FakeSession>(),
    powerMonitor: new Emitter(),
    // powerSaveBlocker で止めているもの（id → 種類）
    powerSaveBlocks: new Map<number, string>(),
    notifications: [] as FakeNotification[],
    notificationSupported: true,
    dialog: {
      showOpenDialog: vi.fn(async (..._args: unknown[]) => ({ canceled: true, filePaths: [] as string[] })),
      showSaveDialog: vi.fn(async (..._args: unknown[]) => ({ canceled: true, filePath: undefined as string | undefined })),
      showMessageBox: vi.fn(async (..._args: unknown[]) => ({ response: 2 })),
      showErrorBox: vi.fn((..._args: unknown[]) => undefined),
    },
    shell: { openExternal: vi.fn(async (_url: string) => undefined), showItemInFolder: vi.fn((_path: string) => undefined), trashItem: vi.fn(async (_path: string) => undefined), openPath: vi.fn(async (_path: string) => '') },
    netFetch: vi.fn((..._args: unknown[]): unknown => undefined),
    execFileSync: vi.fn((..._args: unknown[]): string => {
      throw new Error('ログインシェルは使えません');
    }),
    // 作った作り物の部品（作った順）
    created: [] as Created[],
    // 待ち受けを始められないソケット（ファイル名。browser.sock など）
    failingSockets: new Set<string>(),
    // ソケットの待ち受けを始める（McpBridge.start。引数はソケットのファイル名。既定は、failingSockets のもの以外はすぐに済む）
    bridgeStart: vi.fn(async (name: string): Promise<void> => {
      if (state.failingSockets.has(name)) throw new Error('EADDRINUSE');
    }),
    // 読み取れないフォルダ（Workspace・SourceControl の作り物が失敗する）と、失敗の中身（undefined なら EACCES のエラー）
    failingCwds: new Map<string, unknown>(),
    // pty ホスト（の作り物）と、その起動（既定はすぐに済む）
    ptyHost: { shutdown: vi.fn(async () => undefined), close: vi.fn() } as Fake,
    ptyHostStart: vi.fn(async (..._args: unknown[]): Promise<Fake> => state.ptyHost),
    // Homebrew で入れたアプリの更新（HomebrewUpdater.detect が返すもの。既定は、Homebrew で入れていない）
    homebrew: null as Fake | null,
    homebrewDetect: vi.fn(async (..._args: unknown[]): Promise<Fake | null> => state.homebrew),
    // 前に起動したアプリから動き続けている Claude Code の引き継ぎ（SessionManager.adopt。既定はすぐに済む）
    adopt: vi.fn(async () => undefined),
    // 作り物の関数（モジュールの関数）
    fn: {
      discoverSessions: vi.fn((...args: unknown[]) => ({ call: 'discoverSessions', args })),
      listCommands: vi.fn((...args: unknown[]) => ({ call: 'listCommands', args })),
      imageOf: vi.fn((...args: unknown[]) => ({ call: 'imageOf', args })),
      readModelCatalog: vi.fn(async (): Promise<unknown> => ({ models: ['opus'] })),
      draftWalkthroughComment: vi.fn(async (...args: unknown[]) => ({ ok: true, call: 'draftWalkthroughComment', args })),
      postWalkthroughComment: vi.fn(async (..._args: unknown[]) => 'https://github.com/me/cafe/pull/12#issuecomment-1'),
      pullRequestsOf: vi.fn((..._args: unknown[]): unknown => undefined),
      commentOnPullRequest: vi.fn((..._args: unknown[]): unknown => undefined),
    },
    // セッションごとのチェックリスト（ChecklistStore.lists が返すもの）
    checklists: new Map<string, unknown[]>(),
  };
}

export let state = freshState();

// 作った作り物の部品。同じ名前のものが複数あれば最後のもの
export function the(name: string): Fake {
  const found = state.created.filter((c) => c.name === name).at(-1);
  if (!found) throw new Error(`${name} はまだ作られていません`);
  return found.instance;
}
// 作り物の部品を作ったときの引数
export function argsOf(name: string, index = -1): unknown[] {
  const found = state.created.filter((c) => c.name === name).at(index);
  if (!found) throw new Error(`${name} はまだ作られていません`);
  return found.args;
}
export const allOf = (name: string) => state.created.filter((c) => c.name === name);

function fakeClass(name: string, methods: Record<string, Impl>, init?: (self: Fake, args: unknown[]) => void) {
  return class {
    constructor(...args: unknown[]) {
      const instance = this as unknown as Fake;
      const created: Created = { name, args, instance };
      for (const [method, impl] of Object.entries(methods)) instance[method] = vi.fn((...a: never[]) => impl(created, ...a));
      init?.(instance, args);
      state.created.push(created);
    }
  };
}

// --- 差し替えるモジュール ---

export const electronModule = {
  app: {
    on: (event: string, listener: Listener) => state.app.on(event, listener),
    once: (event: string, listener: Listener) => state.app.once(event, listener),
    whenReady: () => state.whenReady(),
    getPath: (name: string) => (name === 'userData' ? state.userData : name === 'downloads' ? state.downloads : join(state.root, name)),
    get isPackaged() {
      return state.packaged;
    },
    getAppPath: () => state.appPath,
    getVersion: () => '9.8.7',
    getPreferredSystemLanguages: () => state.preferredLanguages,
    name: 'tanacode',
    quit: (...args: unknown[]) => state.quit(...args),
    requestSingleInstanceLock: (data?: unknown) => {
      state.requestSingleInstanceLock(data);
      return state.singleInstanceLock;
    },
    relaunch: () => state.relaunch(),
    get dock() {
      return state.dock;
    },
  },
  ipcMain: {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => {
      // Electron と同じく、同じチャンネルを 2 回登録すると例外
      if (state.handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
      state.handlers.set(channel, listener);
    },
    on: (channel: string, listener: (...args: unknown[]) => unknown) => {
      if (state.listeners.has(channel)) throw new Error(`${channel} を 2 回 listen しました`);
      state.listeners.set(channel, listener);
    },
  },
  BrowserWindow: FakeWindow,
  WebContentsView: FakeView,
  dialog: {
    showOpenDialog: (...args: unknown[]) => state.dialog.showOpenDialog(...args),
    showSaveDialog: (...args: unknown[]) => state.dialog.showSaveDialog(...args),
    showMessageBox: (...args: unknown[]) => state.dialog.showMessageBox(...args),
    showErrorBox: (...args: unknown[]) => state.dialog.showErrorBox(...args),
  },
  Menu: {
    setApplicationMenu: (menu: MenuItem[]) => {
      state.menu = menu;
    },
    buildFromTemplate: (template: MenuItem[]) => template,
    sendActionToFirstResponder: (action: string) => state.firstResponderActions.push(action),
  },
  net: { fetch: (...args: unknown[]) => state.netFetch(...args) },
  // 遠隔操作で登録した端末の一覧の暗号化（Keychain の鍵の代わりに、前後を入れ替えるだけ）。state.safeStorageAvailable で、使えない Mac にできる
  safeStorage: {
    isEncryptionAvailable: () => state.safeStorageAvailable,
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (data: Buffer) => Buffer.from(data).reverse().toString(),
  },
  // 遠隔サーバー（remote-server.js）の起動。作った子のプロセスを state.utilityProcesses に控える（送った伝文・止めたか）
  utilityProcess: {
    fork: (modulePath: string, args: string[], options: unknown) => {
      const child = Object.assign(new Emitter(), { modulePath, args, options, posted: [] as unknown[], killed: false });
      Object.assign(child, { postMessage: (message: unknown) => child.posted.push(message), kill: () => (child.killed = true) });
      state.utilityProcesses.push(child);
      return child;
    },
  },
  Notification: FakeNotification,
  powerMonitor: { on: (event: string, listener: Listener) => state.powerMonitor.on(event, listener) },
  powerSaveBlocker: {
    start: (type: string) => {
      const id = state.powerSaveBlocks.size + 1 + Math.max(0, ...state.powerSaveBlocks.keys());
      state.powerSaveBlocks.set(id, type);
      return id;
    },
    stop: (id: number) => state.powerSaveBlocks.delete(id),
  },
  screen: {
    getAllDisplays: () => state.displays,
    // rect の真ん中がある画面（無ければ 1 つめ）
    getDisplayMatching: (rect: { x: number; y: number; width: number; height: number }) => {
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      return state.displays.find(({ workArea: a }) => cx >= a.x && cx < a.x + a.width && cy >= a.y && cy < a.y + a.height) ?? state.displays[0];
    },
  },
  session: {
    get defaultSession() {
      return state.defaultSession;
    },
    fromPartition: (name: string) => {
      if (!state.partitions.has(name)) state.partitions.set(name, new FakeSession());
      return state.partitions.get(name);
    },
  },
  shell: {
    openExternal: (url: string) => state.shell.openExternal(url),
    showItemInFolder: (path: string) => state.shell.showItemInFolder(path),
    trashItem: (path: string) => state.shell.trashItem(path),
    openPath: (path: string) => state.shell.openPath(path),
  },
};

// 作り物の関数は、モジュールを読み込み直しても同じもの（コメントの投稿先の関数を、そのまま渡しているかを比べられる）
export const githubModule = {
  pullRequestsOf: (...args: unknown[]) => state.fn.pullRequestsOf(...args),
  commentOnPullRequest: (...args: unknown[]) => state.fn.commentOnPullRequest(...args),
};

const SessionManager = fakeClass('SessionManager', {
  list: () => [],
  pruneArchived: async () => [],
  markRead: () => undefined,
  create: echo('manager.create'),
  createInWorktree: echo('manager.createInWorktree'),
  // worktree を作るのを待たずに返す。作り終えたことにする（作れなかった場合は、テストが created を差し替える）
  startInWorktree: async () => ({ id: 'in-worktree', created: Promise.resolve(true) }),
  cwdOf: (_self, id: string) => `/sessions/${id}`,
  addedFoldersOf: () => [],
  setAddedFolders: echo('manager.setAddedFolders'),
  readFoldersOf: () => [],
  removeOutsideRead: echo('manager.removeOutsideRead'),
  open: echo('manager.open'),
  childrenOf: () => [],
  descendantsOf: () => [],
  archive: echo('manager.archive'),
  worktreeLeftovers: echo('manager.worktreeLeftovers'),
  worktreeCleanup: echo('manager.worktreeCleanup'),
  deleteBackup: echo('manager.deleteBackup'),
  unarchive: echo('manager.unarchive'),
  snapshot: echo('manager.snapshot'),
  submit: echo('manager.submit'),
  interrupt: echo('manager.interrupt'),
  dismissSuggestion: echo('manager.dismissSuggestion'),
  rename: echo('manager.rename'),
  remove: echo('manager.remove'),
  summary: () => undefined,
  screen: () => null,
  history: echo('manager.history'),
  exportSource: echo('manager.exportSource'),
  claudeSessionIds: () => new Set(['known-1']),
  importSession: echo('manager.importSession'),
  configure: echo('manager.configure'),
  modelsOf: echo('manager.modelsOf'),
  restart: echo('manager.restart'),
  // TANACODE_PARENT.md のあるセッション（parent）だけ、パスと中身を返す
  parentInstructions: (_self, id: string) => (id === 'parent' ? [{ path: '/work/parent/TANACODE_PARENT.md', content: '# 親' }] : []),
  becomeParent: echo('manager.becomeParent'),
  withParentRole: (_self, id: string, text: string) => `<role of ${id}>${text}`,
  setRemoteControl: echo('manager.setRemoteControl'),
  setTerminalMode: echo('manager.setTerminalMode'),
  remoteAvailable: echo('manager.remoteAvailable'),
  progress: echo('manager.progress'),
  pendingQuestion: echo('manager.pendingQuestion'),
  replyQuestion: echo('manager.replyQuestion'),
  ptySnapshot: echo('manager.ptySnapshot'),
  pendingPermission: echo('manager.pendingPermission'),
  replyPermission: echo('manager.replyPermission'),
  workflows: echo('manager.workflows'),
  setMode: echo('manager.setMode'),
  rewind: echo('manager.rewind'),
  rewindPreview: echo('manager.rewindPreview'),
  transcriptOf: (_self, id: string) => `/transcripts/${id}.jsonl`,
  // 動いているセッション（live）だけ、Claude Code の initialize の候補がある
  commandsOf: (_self, id: string) => (id === 'live' ? [{ name: 'compact', description: '圧縮', source: 'builtin' }] : null),
  subagents: echo('manager.subagents'),
  bashTasks: echo('manager.bashTasks'),
  knowledge: echo('manager.knowledge'),
  context: echo('manager.context'),
  mcpStatus: echo('manager.mcpStatus'),
  statusLine: echo('manager.statusLine'),
  agentLog: echo('manager.agentLog'),
  stopTask: echo('manager.stopTask'),
  focus: echo('manager.focus'),
  write: echo('manager.write'),
  resize: echo('manager.resize'),
  parentOf: () => null,
  isFocused: () => false,
  liveSessions: () => [],
  closeAll: () => undefined,
  statusLineChanged: () => undefined,
  permissionRequested: () => undefined,
  tuiStopHook: () => undefined,
  browserAskChanged: () => undefined,
  // 本物と同じく、見るのをやめる関数を返す
  watchState: () => () => undefined,
  stateOf: () => 'idle',
  notifyState: echo('manager.notifyState'),
  lastTurnInterrupted: () => false,
  adopt: () => state.adopt(),
});

const modules: Record<string, Record<string, unknown>> = {
  'browser-control': {
    BrowserControl: fakeClass('BrowserControl', {
      watchNetwork: () => undefined,
      handle: echo('browser.handle'),
      track: () => undefined,
      openFromPage: () => false,
      allowsPopup: () => true,
      attachPopup: () => undefined,
      notOpened: () => undefined,
      isOperating: () => false,
      blocksNavigation: () => false,
      forget: () => undefined,
      attach: echo('browser.attach'),
      activate: echo('browser.activate'),
      pendingAsks: echo('browser.pendingAsks'),
      answerAsk: echo('browser.answerAsk'),
      requestLogin: () => undefined,
      pendingLogins: echo('browser.pendingLogins'),
      answerLogin: echo('browser.answerLogin'),
      turnOff: () => undefined,
      mirrorTabs: echo('browser.mirrorTabs'),
      // 映すタブ（webContents）は無い（BrowserMirror は始められずに false を返す）
      mirrorGuest: () => null,
      mirrorConnect: async () => undefined,
      mirrorDraw: () => undefined,
      mirrorNavigate: echo('browser.mirrorNavigate'),
    }),
  },
  'sessions-control': {
    // scheduledTrouble: 子の予約の失敗を親に回したか（既定は回さない。人に通知する）/ scheduledChanged: 予約が変わった
    SessionsControl: fakeClass('SessionsControl', { handle: echo('sessionsControl.handle'), dispose: () => undefined, scheduledTrouble: () => false, scheduledChanged: () => undefined }),
  },
  'checklist-control': {
    ChecklistControl: fakeClass('ChecklistControl', { apply: echo('checklistControl.apply'), copy: echo('checklistControl.copy'), handle: echo('checklistControl.handle'), dispose: () => undefined }),
  },
  'terminal-control': { TerminalControl: fakeClass('TerminalControl', { handle: echo('terminalControl.handle') }) },
  'checklist-store': {
    ChecklistStore: fakeClass('ChecklistStore', { lists: (_self, id: string) => state.checklists.get(id) ?? [], remove: () => undefined, flush: () => undefined }),
  },
  'walkthrough-control': {
    WalkthroughControl: fakeClass('WalkthroughControl', {
      list: echo('walkthrough.list'),
      go: echo('walkthrough.go'),
      close: echo('walkthrough.close'),
      get: () => null,
      postedUrl: (_self, id: string) => `posted:${id}`,
      markPosted: () => undefined,
      forget: () => undefined,
      discard: () => undefined,
      viewing: () => undefined,
      keep: () => undefined,
      shown: () => undefined,
      handle: echo('walkthrough.handle'),
    }),
  },
  'walkthrough-github': {
    draftWalkthroughComment: (...args: unknown[]) => state.fn.draftWalkthroughComment(...args),
    postWalkthroughComment: (...args: unknown[]) => state.fn.postWalkthroughComment(...args),
  },
  github: githubModule,
  'homebrew-update': { CASK: 'sny-tanaka/tanacode/tanacode', HomebrewUpdater: { detect: (...args: unknown[]) => state.homebrewDetect(...args) } },
  'app-update': { AppUpdateMonitor: fakeClass('AppUpdateMonitor', { get: echo('appUpdates.get'), refresh: echo('appUpdates.refresh'), start: () => undefined, stop: () => undefined }) },
  'session-discovery': { discoverSessions: (...args: unknown[]) => state.fn.discoverSessions(...args) },
  'source-control': {
    SourceControl: fakeClass('SourceControl', {
      state: echoIn('scm.state'),
      branches: echoIn('scm.branches'),
      diffSides: echoIn('scm.diffSides'),
      branchDiffSides: echoIn('scm.branchDiffSides'),
      baseline: echoIn('scm.baseline'),
      lastCommitMessage: echoIn('scm.lastCommitMessage'),
      stage: echoIn('scm.stage'),
      unstage: echoIn('scm.unstage'),
      discard: echoIn('scm.discard'),
      commit: echoIn('scm.commit'),
      push: echoIn('scm.push'),
      pull: echoIn('scm.pull'),
      fetch: echoIn('scm.fetch'),
      checkout: echoIn('scm.checkout'),
      switchToLatestDefault: echoIn('scm.switchToLatestDefault'),
    }),
  },
  commands: { listCommands: (...args: unknown[]) => state.fn.listCommands(...args) },
  'image-cache': { imageOf: (...args: unknown[]) => state.fn.imageOf(...args) },
  'pty-host-client': { PtyHost: { start: (...args: unknown[]) => state.ptyHostStart(...args) }, hostExecutable: () => '/fake/bin/node' },
  'scheduled-messages': {
    ScheduledMessages: fakeClass('ScheduledMessages', {
      list: echo('scheduled.list'),
      add: echo('scheduled.add'),
      reschedule: echo('scheduled.reschedule'),
      edit: echo('scheduled.edit'),
      sendNow: echo('scheduled.sendNow'),
      cancel: echo('scheduled.cancel'),
      hasClaudeWakeup: () => false,
      start: () => undefined,
      dispose: () => undefined,
      dropSession: () => undefined,
    }),
  },
  'settings-files': {
    SettingsFiles: fakeClass('SettingsFiles', { list: echo('settingsFiles.list'), add: echo('settingsFiles.add'), rename: echo('settingsFiles.rename'), remove: echo('settingsFiles.remove') }),
  },
  'session-store': { SessionStore: fakeClass('SessionStore', {}) },
  'model-catalog': { readModelCatalog: () => state.fn.readModelCatalog() },
  // ~/.claude.json を読む代わりに、呼ばれたことと引数を返す
  'claude-account': { readClaudeAccount: (...args: unknown[]) => ({ call: 'readClaudeAccount', args }) },
  statusline: { StatusLineWatcher: fakeClass('StatusLineWatcher', { start: async () => undefined, close: () => undefined, stopFileFor: (_self: unknown, id: string) => `/nowhere/${id}.auto-compact.json`, stopHitFileFor: (_self: unknown, id: string) => `/nowhere/${id}.auto-compact.hit.json` }) },
  'shell-terminals': {
    ShellTerminals: fakeClass('ShellTerminals', {
      create: echo('shells.create'),
      createShared: echo('shells.createShared'),
      write: echo('shells.write'),
      resize: echo('shells.resize'),
      kill: echo('shells.kill'),
      killOwner: () => undefined,
      killAll: () => undefined,
      run: echo('shells.run'),
      attach: echo('shells.attach'),
      snapshot: echo('shells.snapshot'),
      detach: () => undefined,
    }),
  },
  'system-monitor': { SystemMonitor: fakeClass('SystemMonitor', { start: () => undefined, stop: () => undefined }) },
  'claude-compat': { ClaudeCompatMonitor: fakeClass('ClaudeCompatMonitor', { get: echo('claudeCompat.get'), start: () => undefined, stop: () => undefined }) },
  'claude-version': { ClaudeVersionMonitor: fakeClass('ClaudeVersionMonitor', { get: echo('claudeVersions.get'), start: () => undefined, stop: () => undefined, refresh: async () => undefined }) },
  // 利用枠で止まったセッションの再開の予約。止まったか・通知の中身は、テストが noticeOf を差し替えて決める
  'usage-limit-resume': {
    UsageLimitResume: fakeClass('UsageLimitResume', { turnEnded: echo('usageLimit.turnEnded'), noticeOf: () => null, cancelAll: echo('usageLimit.cancelAll'), forget: () => undefined }),
  },
  'usage-monitor': {
    UsageMonitor: fakeClass('UsageMonitor', { get: echo('usage.get'), refresh: echo('usage.refresh'), start: async () => undefined, fromStatusLine: () => undefined }),
  },
  workspace: {
    Workspace: fakeClass('Workspace', {
      info: echoIn('workspace.info'),
      listFiles: echoIn('workspace.listFiles'),
      listDir: echoIn('workspace.listDir'),
      readFile: echoIn('workspace.readFile'),
      readImage: echoIn('workspace.readImage'),
      resolveFiles: echoIn('workspace.resolveFiles'),
      // 実物は、相対パスを作業フォルダで解く（ディスクには触れない）。ここでは、つないだ文字列を返して、Finder に渡す先を読めるようにする
      absolutePath: (self: Created, ...args: unknown[]) => `${String(self.args[0])}/${String(args[0])}`,
      writeFile: echoIn('workspace.writeFile'),
      createEntry: echoIn('workspace.createEntry'),
      renameEntry: echoIn('workspace.renameEntry'),
      // 実物は、確かめた絶対パスを trash に渡す。ここでは、つないだ文字列を渡して、ゴミ箱に入れる先を読めるようにする
      trashEntry: async (self: Created, ...args: unknown[]) => {
        await (args[2] as (abs: string) => Promise<void>)(`${String(self.args[0])}/${String(args[0])}`);
      },
      search: echoIn('workspace.search'),
    }),
  },
  'workspace-watcher': { WorkspaceWatchers: fakeClass('WorkspaceWatchers', { retain: () => undefined, release: () => undefined, roots: () => [] }) },
  'open-file-watcher': { OpenFileWatchers: fakeClass('OpenFileWatchers', { set: () => undefined, keep: () => undefined, rootsChanged: () => undefined, closeAll: () => undefined }) },
};

vi.mock('electron', () => electronModule);
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: (...args: unknown[]) => state.execFileSync(...args),
}));
vi.mock('../../src/main/browser-control', () => modules['browser-control']);
vi.mock('../../src/main/mcp-bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/mcp-bridge')>()),
  McpBridge: fakeClass(
    'McpBridge',
    {
      start: (self) => state.bridgeStart(basename(String(self.args[0]))),
      close: () => undefined,
    },
    (self, args) => {
      (self as Record<string, unknown>).socketPath = args[0];
    },
  ),
}));
vi.mock('../../src/main/sessions-control', () => modules['sessions-control']);
vi.mock('../../src/main/checklist-control', () => modules['checklist-control']);
vi.mock('../../src/main/checklist-store', () => modules['checklist-store']);
vi.mock('../../src/main/walkthrough-control', () => modules['walkthrough-control']);
vi.mock('../../src/main/terminal-control', () => modules['terminal-control']);
vi.mock('../../src/main/walkthrough-github', () => modules['walkthrough-github']);
vi.mock('../../src/main/github', () => modules.github);
vi.mock('../../src/main/app-update', () => modules['app-update']);
// 終えるときの入れ替えと起動し直しの決め方（upgradeOrRelaunch）は本物を使う（作り物の HomebrewUpdater の upgradeAfterExit を呼ぶ）
vi.mock('../../src/main/homebrew-update', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/homebrew-update')>();
  return { ...modules['homebrew-update'], upgradeOrRelaunch: actual.upgradeOrRelaunch };
});
vi.mock('../../src/main/session-discovery', () => modules['session-discovery']);
vi.mock('../../src/main/source-control', () => modules['source-control']);
vi.mock('../../src/main/commands', () => modules.commands);
vi.mock('../../src/main/image-cache', () => modules['image-cache']);
vi.mock('../../src/main/pty-host-client', () => modules['pty-host-client']);
vi.mock('../../src/main/scheduled-messages', () => modules['scheduled-messages']);
vi.mock('../../src/main/session-manager', async (importOriginal) => ({
  DEFAULT_PTY_SIZE: (await importOriginal<typeof import('../../src/main/session-manager')>()).DEFAULT_PTY_SIZE,
  SessionManager,
}));
vi.mock('../../src/main/settings-files', () => modules['settings-files']);
vi.mock('../../src/main/session-store', () => modules['session-store']);
vi.mock('../../src/main/model-catalog', () => modules['model-catalog']);
vi.mock('../../src/main/claude-account', () => modules['claude-account']);
vi.mock('../../src/main/statusline', () => modules.statusline);
vi.mock('../../src/main/shell-terminals', () => modules['shell-terminals']);
vi.mock('../../src/main/system-monitor', () => modules['system-monitor']);
vi.mock('../../src/main/claude-version', () => modules['claude-version']);
vi.mock('../../src/main/claude-compat', () => modules['claude-compat']);
vi.mock('../../src/main/translate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/translate')>()),
  Translator: fakeClass('Translator', { translate: echo('translator.translate') }),
}));
vi.mock('../../src/main/usage-limit-resume', () => modules['usage-limit-resume']);
vi.mock('../../src/main/usage-monitor', () => modules['usage-monitor']);
vi.mock('../../src/main/workspace', () => modules.workspace);
vi.mock('../../src/main/workspace-watcher', () => modules['workspace-watcher']);
vi.mock('../../src/main/open-file-watcher', () => modules['open-file-watcher']);

// --- 読み込みと起動 ---

export type BootOptions = {
  // パッケージしたアプリとして起動する（app.isPackaged）
  packaged?: boolean;
  // 前に保存したアプリの設定（settings.json の中身）
  settings?: Record<string, unknown>;
  // 前に閉じたときのウインドウの位置と大きさ（window-state.json の中身）
  windowState?: Record<string, unknown>;
  // 登録したプロファイル（profiles.json の中身）
  profiles?: Record<string, unknown>;
  // 起動の前に、状態を変える（作り物の返事を決めるなど）
  before?: (s: typeof state) => void;
  // 起動が最後まで進むのを待たない（pty ホストの起動を止めておくときなど）
  noWait?: boolean;
};

const saved = {
  env: { ...process.env },
  resourcesPath: (process as { resourcesPath?: string }).resourcesPath,
  getSystemVersion: (process as { getSystemVersion?: () => string }).getSystemVersion,
};
export let systemVersion = '15.4.1';

export async function boot(o: BootOptions = {}): Promise<typeof state> {
  cleanup();
  state = freshState();
  // macOS の tmpdir()（/var/folders/…/T）は長く、userData のソケットのパスが上限を超えて別の場所に作られてしまうので、短い /tmp に作る
  state.root = realpathSync(mkdtempSync('/tmp/tanacode-main-'));
  state.userData = join(state.root, 'userData');
  state.downloads = join(state.root, 'Downloads');
  state.appPath = join(state.root, 'app');
  state.resources = join(state.root, 'Resources');
  for (const dir of [state.userData, state.downloads, state.appPath, state.resources]) mkdirSync(dir, { recursive: true });
  state.packaged = o.packaged ?? false;
  if (o.settings) writeFileSync(join(state.userData, 'settings.json'), JSON.stringify({ version: 1, ...o.settings }));
  if (o.windowState) writeFileSync(join(state.userData, 'window-state.json'), JSON.stringify(o.windowState));
  if (o.profiles) writeFileSync(join(state.userData, 'profiles.json'), JSON.stringify(o.profiles));
  // Electron にだけあるもの
  Object.assign(process, { resourcesPath: state.resources, getSystemVersion: () => systemVersion });
  o.before?.(state);
  vi.resetModules();
  mainModule = await import('../../src/main/index');
  if (!o.noWait) await started();
  return state;
}

// 起動の流れが終わるまで待つ（最後に app.on('activate') を登録する。起動できずに終了したときは app.quit）
// 読み込んだ index.ts（遠隔の道を通すテストで、受け口の一覧を使う）
let mainModule: typeof import('../../src/main/index') | null = null;

export async function started(): Promise<void> {
  await vi.waitFor(
    () => {
      if (!state.app.has('activate') && state.quit.mock.calls.length === 0) throw new Error('起動の途中です');
    },
    { timeout: 3000, interval: 1 },
  );
}

export function setSystemVersion(version: string): void {
  systemVersion = version;
}

// 使い捨てのフォルダを消し、環境変数と process を戻す
export function cleanup(): void {
  if (state.root) rmSync(state.root, { recursive: true, force: true });
  state.root = '';
  for (const key of Object.keys(process.env)) if (!(key in saved.env)) delete process.env[key];
  Object.assign(process.env, saved.env);
  Object.assign(process, { resourcesPath: saved.resourcesPath, getSystemVersion: saved.getSystemVersion });
  systemVersion = '15.4.1';
}

// --- 呼び出し ---

// 画面からの呼び出し（ipcRenderer.invoke の代わり）。受け口の返事（約束なら、その結果）を返す
export async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  return await invokeFrom(appContents(), channel, ...args);
}

// 画面 sender からの呼び出し（足したプロファイルの画面から呼ぶとき）。送り元のフレームは、その画面のメインフレーム
export async function invokeFrom(sender: unknown, channel: string, ...args: unknown[]): Promise<unknown> {
  return await invokeWith({ sender, senderFrame: mainFrameOf(sender) }, channel, ...args);
}

// 送り元（sender と senderFrame）を決めて呼ぶ（中のフレームやアプリの外の画面から届いたときを確かめる）
export async function invokeWith(event: { sender: unknown; senderFrame: FakeFrame | null }, channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = state.handlers.get(channel);
  if (!handler) throw new Error(`${channel} の受け口がありません`);
  return await handler(event, ...args);
}

// 遠隔の接続（スマホ）からの頼み。Mac の画面と同じ受け口を、IpcDispatcher の fromRemote で呼ぶ
export async function invokeRemote(profileId: string, channel: string, ...args: unknown[]): Promise<unknown> {
  if (!mainModule) throw new Error('boot() の前です');
  return await mainModule.remoteDispatcher.fromRemote({ kind: 'remote', profileId, clientId: 'test', registrationId: 'test' }, channel, args);
}

// 遠隔の接続から呼べる受け口のチャンネル
export function remoteChannels(): string[] {
  if (!mainModule) throw new Error('boot() の前です');
  return mainModule.remoteDispatcher.channels();
}

// 画面からの知らせ（ipcRenderer.send の代わり）
export function sendFromRenderer(channel: string, ...args: unknown[]): unknown {
  const sender = appContents();
  return sendWith({ sender, senderFrame: mainFrameOf(sender) }, channel, ...args);
}

// 送り元を決めて知らせる
export function sendWith(event: { sender: unknown; senderFrame: FakeFrame | null }, channel: string, ...args: unknown[]): unknown {
  const listener = state.listeners.get(channel);
  if (!listener) throw new Error(`${channel} の受け口がありません`);
  return listener(event, ...args);
}

const mainFrameOf = (sender: unknown) => (sender instanceof FakeWebContents ? sender.mainFrame : null);

// 既定のプロファイルの画面（主ウインドウの画面）。ウインドウを作る前は、名前だけの送り元
const appContents = () => state.windows.at(-1)?.webContents ?? 'renderer';

// 主ウインドウ（最後に作ったもの）
export function mainWindow(): FakeWindow {
  const win = state.windows.at(-1);
  if (!win) throw new Error('ウインドウがありません');
  return win;
}

// 主ウインドウの画面に送った知らせ（チャンネルを指定すれば、その中身だけ）
export function sentToRenderer(channel?: string): unknown[] {
  const sent = state.windows.flatMap((w) => w.webContents.sent);
  return channel ? sent.filter(([c]) => c === channel).map(([, payload]) => payload) : sent;
}

// メニューの項目を id か役割で探す（文言を変えても壊れないよう、ラベルでは探さない）
export function menuItem(id: string): MenuItem {
  const walk = (items: MenuItem[]): MenuItem | undefined => {
    for (const item of items) {
      if (item.id === id || item.role === id) return item;
      const found = item.submenu && walk(item.submenu);
      if (found) return found;
    }
    return undefined;
  };
  const found = state.menu && walk(state.menu);
  if (!found) throw new Error(`メニューに「${id}」がありません`);
  return found;
}

export const manager = () => the('SessionManager');
