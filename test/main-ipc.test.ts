import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { IpcChannel } from '@shared/ipc';
import { DEFAULT_PROFILE_ID } from '@shared/profile';
import { defaultPrompt } from '@shared/prompts';
import { REMOTE_CHANNELS, type RemoteChannel } from '@shared/remote-channels';
import { LANGUAGE_SETTINGS_URL } from '../src/main/translate';
import { DEFAULT_PTY_SIZE } from '../src/main/session-manager';
import { invokes, sends } from './helpers/ipc-tables';
import {
  argsOf,
  boot,
  cleanup,
  fakeEvent,
  FakeWebContents,
  githubModule,
  invoke,
  invokeRemote,
  invokeWith,
  remoteChannels,
  mainWindow,
  manager,
  menuItem,
  sendFromRenderer,
  sendWith,
  sentToRenderer,
  setSystemVersion,
  state,
  the,
} from './helpers/main-app';

// アプリの入り口（src/main/index.ts）の、画面からの呼び出し・知らせの受け口（registerIpc）。
// Electron と重い部品を作り物にして index.ts を読み込み（test/helpers/main-app.ts）、受け口を画面の代わりに呼んで、
// 正しい相手に、引数を取り違えずに渡すか・画面から届いた値を確かめるか・分岐ごとの返事を確かめる。
// 作り物の部品のメソッドは、既定では「呼ばれたメソッドと引数」をそのまま返す（{ call, args }。作業フォルダごとのものは cwd も）

afterEach(() => cleanup());

// 作り物の返事（呼ばれたメソッドと引数）
const call = (name: string, ...args: unknown[]) => ({ call: name, args });
const callIn = (cwd: string, name: string, ...args: unknown[]) => ({ call: name, cwd, args });
// セッションのフォルダ（作り物の manager.cwdOf）
const cwdOf = (id: string) => `/sessions/${id}`;

describe('受け口の登録', () => {
  it('画面が呼ぶチャンネル（IpcInvoke）には handle、画面が送るチャンネル（IpcSend）には listen が、ちょうど 1 つずつある', async () => {
    await boot();
    expect([...state.handlers.keys()].sort()).toEqual(invokes.map((e) => e.channel).sort());
    expect([...state.listeners.keys()].sort()).toEqual(sends.map((e) => e.channel).sort());
  });
});

describe('エクスプローラーのファイル操作', () => {
  it('ゴミ箱に入れるのは、セッションのフォルダの Workspace が確かめた絶対パス', async () => {
    await boot();
    await invoke(IpcChannel.TrashEntry, 's1', 'src/a.ts');
    expect(state.shell.trashItem.mock.calls).toEqual([[`${cwdOf('s1')}/src/a.ts`]]);
  });
});

describe('Finder で表示（エディタのファイル）', () => {
  // 絶対パスにするのは Workspace.absolutePath（相対パスは作業フォルダで解き、絶対パスはそのまま、外を指す相対パスは断る）。ここでは、その結果を渡すことを確かめる
  it('セッションのフォルダの Workspace に絶対パスにしてもらい、Finder に渡す。空・文字でないものは渡さない', async () => {
    await boot();
    await invoke(IpcChannel.RevealFile, 's1', 'src/a.ts');
    await invoke(IpcChannel.RevealFile, 's1', '');
    await invoke(IpcChannel.RevealFile, 's1', 42 as unknown as string);
    expect(state.shell.showItemInFolder.mock.calls).toEqual([[`${cwdOf('s1')}/src/a.ts`]]);
  });
});

describe('本文のパスの実在の確かめ', () => {
  it('追加したフォルダも渡す。配列でない引数は、空の候補として確かめる', async () => {
    await boot();
    manager().addedFoldersOf.mockReturnValue(['/Users/me/lib']);
    await expect(invoke(IpcChannel.ResolveFiles, 's1', ['lib.ts'])).resolves.toEqual(callIn(cwdOf('s1'), 'workspace.resolveFiles', ['lib.ts'], ['/Users/me/lib']));
    await expect(invoke(IpcChannel.ResolveFiles, 's1', 'lib.ts')).resolves.toEqual(callIn(cwdOf('s1'), 'workspace.resolveFiles', [], ['/Users/me/lib']));
  });
});

describe('Markdown のプレビューの画像', () => {
  it('セッションのフォルダで読み、追加したフォルダも渡す（その中の画像だけを読む）。読めなければ null', async () => {
    await boot();
    manager().addedFoldersOf.mockReturnValue(['/Users/me/lib']);
    // Claude が読んだリポジトリの中の画像も読む（エクスプローラーから開いた Markdown）
    manager().readFoldersOf.mockReturnValue(['/Users/me/repo']);
    await expect(invoke(IpcChannel.ReadImage, 's1', '/Users/me/lib/logo.png')).resolves.toEqual(
      callIn(cwdOf('s1'), 'workspace.readImage', '/Users/me/lib/logo.png', ['/Users/me/lib', '/Users/me/repo']),
    );
    expect(manager().addedFoldersOf.mock.calls).toEqual([['s1']]);
  });
});

describe('送り元', () => {
  const NOT_FROM_APP = 'アプリの画面からの呼び出しではありません';

  it('アプリの画面のメインフレームからの呼び出しと知らせだけを受ける。中のフレーム・アプリの画面でないもの・アプリの外の URL・フレームの分からないものは受けない', async () => {
    await boot();
    const contents = mainWindow().webContents;
    const open = (sender: unknown, senderFrame: { url: string; parent: unknown } | null) =>
      invokeWith({ sender, senderFrame: senderFrame as never }, IpcChannel.SessionsOpen, 's1');
    await expect(open(contents, contents.mainFrame)).resolves.toEqual(call('manager.open', 's1'));
    // 画面の中のフレーム（iframe）
    await expect(open(contents, { url: contents.url, parent: contents.mainFrame })).rejects.toThrow(NOT_FROM_APP);
    // フレームが分からない（呼び出しの途中で、フレームが消えた・移った）
    await expect(open(contents, null)).rejects.toThrow(NOT_FROM_APP);
    // アプリの画面のメインフレームが、アプリの外のページになっている
    await expect(open(contents, { url: 'https://example.com/', parent: null })).rejects.toThrow(NOT_FROM_APP);
    await expect(open(contents, { url: 'file:///tmp/index.html', parent: null })).rejects.toThrow(NOT_FROM_APP);
    // アプリの画面でないもの（アプリ内ブラウザのページなど）
    const guest = new FakeWebContents();
    guest.type = 'webview';
    guest.url = contents.url;
    await expect(open(guest, guest.mainFrame)).rejects.toThrow(NOT_FROM_APP);
    expect(manager().open.mock.calls).toEqual([['s1']]);
    // プロファイルを見ない受け口も同じ
    await expect(invokeWith({ sender: contents, senderFrame: { url: contents.url, parent: contents.mainFrame } }, IpcChannel.ProfilesAdd, { name: 'x', claudeDir: '/tmp/x' })).rejects.toThrow(NOT_FROM_APP);
    // 知らせ: 中のフレームからのものは何もしない
    sendWith({ sender: contents, senderFrame: { url: contents.url, parent: contents.mainFrame } }, IpcChannel.SessionsInterrupt, 's1');
    sendWith({ sender: guest, senderFrame: guest.mainFrame }, IpcChannel.SessionsInterrupt, 's1');
    expect(manager().interrupt).not.toHaveBeenCalled();
    sendWith({ sender: contents, senderFrame: contents.mainFrame }, IpcChannel.SessionsInterrupt, 's1');
    expect(manager().interrupt.mock.calls).toEqual([['s1']]);
  });

  it('どの受け口も、送り元を確かめてから中を動かす', async () => {
    await boot();
    const contents = mainWindow().webContents;
    const sub = { url: contents.url, parent: contents.mainFrame };
    for (const channel of state.handlers.keys()) await expect(invokeWith({ sender: contents, senderFrame: sub }, channel), channel).rejects.toThrow(NOT_FROM_APP);
    for (const channel of state.listeners.keys()) expect(sendWith({ sender: contents, senderFrame: sub }, channel), channel).toBeUndefined();
    expect(manager().interrupt).not.toHaveBeenCalled();
    expect(the('ShellTerminals').write).not.toHaveBeenCalled();
  });

  it('開発中は、開発サーバーの画面（同じオリジン）から受ける', async () => {
    await boot({ before: () => (process.env.ELECTRON_RENDERER_URL = 'http://localhost:5173') });
    const contents = mainWindow().webContents;
    await expect(invokeWith({ sender: contents, senderFrame: { url: 'http://localhost:5173/#x', parent: null } }, IpcChannel.SessionsOpen, 's1')).resolves.toEqual(call('manager.open', 's1'));
    await expect(invokeWith({ sender: contents, senderFrame: { url: 'http://localhost:5174/', parent: null } }, IpcChannel.SessionsOpen, 's1')).rejects.toThrow(NOT_FROM_APP);
  });
});

describe('そのまま渡す受け口', () => {
  beforeEach(async () => {
    await boot();
  });

  // [チャンネル, 画面から渡す引数, 返事]。引数はどれも見分けのつく値にして、取り違え・渡し忘れが分かるようにする
  const cases: [string, unknown[], unknown][] = [
    [IpcChannel.SessionsList, [], []],
    [IpcChannel.SessionsOpen, ['s1'], call('manager.open', 's1')],
    [IpcChannel.SessionsWorktreeLeftovers, ['s1'], call('manager.worktreeLeftovers', 's1')],
    [IpcChannel.SessionsUnarchive, ['s1'], call('manager.unarchive', 's1')],
    [IpcChannel.SessionsSnapshot, ['s1'], call('manager.snapshot', 's1', undefined, undefined)],
    // 続きだけの頼み（since）は、形を確かめてから渡す。形の違うものは渡さない（全部を返す）
    [IpcChannel.SessionsSnapshot, ['s1', { seq: 3, epoch: 'e1' }, 200], call('manager.snapshot', 's1', { seq: 3, epoch: 'e1' }, 200)],
    [IpcChannel.SessionsSnapshot, ['s1', undefined, -1], call('manager.snapshot', 's1', undefined, undefined)],
    [IpcChannel.SessionsSnapshot, ['s1', { seq: 'x', epoch: 'e1' }], call('manager.snapshot', 's1', undefined, undefined)],
    [IpcChannel.SessionsRename, ['s1', '新しい名前'], call('manager.rename', 's1', '新しい名前')],
    [IpcChannel.SessionsHistory, ['s1'], call('manager.history', 's1')],
    [IpcChannel.SessionsExportSource, ['s1'], call('manager.exportSource', 's1')],
    [IpcChannel.SessionsConfigure, ['s1', { model: 'opus', effort: null, settingsFile: null }], call('manager.configure', 's1', { model: 'opus', effort: null, settingsFile: null })],
    [IpcChannel.SessionsModels, ['s1'], call('manager.modelsOf', 's1')],
    [IpcChannel.SessionsRestart, ['s1'], call('manager.restart', 's1')],
    [IpcChannel.SessionsBecomeParent, ['s1'], call('manager.becomeParent', 's1')],
    [IpcChannel.SessionsSetRemoteControl, ['s1', true], call('manager.setRemoteControl', 's1', true)],
    [IpcChannel.SessionsSetTerminalMode, ['s1', true, { stopTasks: true }], call('manager.setTerminalMode', 's1', true, { stopTasks: true })],
    [IpcChannel.SessionsSetTerminalMode, ['s1', false], call('manager.setTerminalMode', 's1', false, { stopTasks: false })],
    [IpcChannel.RemoteControlAvailable, [], call('manager.remoteAvailable')],
    [IpcChannel.SessionsProgressGet, ['s1'], call('manager.progress', 's1')],
    [IpcChannel.QuestionGet, ['s1'], call('manager.pendingQuestion', 's1')],
    [IpcChannel.QuestionReply, ['s1', 'q1', { kind: 'cancel' }], call('manager.replyQuestion', 's1', 'q1', { kind: 'cancel' })],
    [IpcChannel.PermissionGet, ['s1'], call('manager.pendingPermission', 's1')],
    [IpcChannel.PermissionReply, ['s1', 'r1', { kind: 'allow', always: true }], call('manager.replyPermission', 's1', 'r1', { kind: 'allow', always: true })],
    [IpcChannel.WorkflowsGet, ['s1'], call('manager.workflows', 's1')],
    [IpcChannel.ScreenSetMode, ['s1', 'plan'], call('manager.setMode', 's1', 'plan')],
    [IpcChannel.ScreenRewindPreview, ['s1', 'u1'], call('manager.rewindPreview', 's1', 'u1')],
    [IpcChannel.ScreenRewind, ['s1', 'u1', { conversation: true, code: 1 }], call('manager.rewind', 's1', 'u1', { conversation: true, code: false })],
    [IpcChannel.SubagentsGet, ['s1'], call('manager.subagents', 's1')],
    [IpcChannel.TasksBash, ['s1'], call('manager.bashTasks', 's1')],
    [IpcChannel.TasksAgentLog, ['s1', { agentId: 'a1' }], call('manager.agentLog', 's1', { agentId: 'a1' })],
    [IpcChannel.TasksStop, ['s1', { kind: 'bash', id: 'b1' }], call('manager.stopTask', 's1', { kind: 'bash', id: 'b1' })],
    [IpcChannel.KnowledgeGet, ['s1'], call('manager.knowledge', 's1')],
    [IpcChannel.ContextGet, ['s1'], call('manager.context', 's1')],
    [IpcChannel.McpStatusGet, ['s1'], call('manager.mcpStatus', 's1')],
    [IpcChannel.StatusLineGet, ['s1'], call('manager.statusLine', 's1')],
    [IpcChannel.ChatImage, ['img-key'], call('imageOf', 'img-key')],
    [IpcChannel.ScheduledList, [], call('scheduled.list')],
    [IpcChannel.SettingsFilesList, [], call('settingsFiles.list')],
    [IpcChannel.SettingsFilesAdd, ['/p/settings.json', '仕事用'], call('settingsFiles.add', '/p/settings.json', '仕事用')],
    [IpcChannel.SettingsFilesRename, ['f1', '新しい名前'], call('settingsFiles.rename', 'f1', '新しい名前')],
    [IpcChannel.SettingsFilesRemove, ['f1'], call('settingsFiles.remove', 'f1')],
    [IpcChannel.UsageGet, [], call('usage.get')],
    [IpcChannel.UsageRefresh, [], call('usage.refresh')],
    // 既定のプロファイルは、アプリの環境変数のままの .claude.json を読む
    [IpcChannel.AccountGet, [], call('readClaudeAccount', join(homedir(), '.claude.json'))],
    [IpcChannel.ClaudeVersionGet, [], call('claudeVersions.get')],
    [IpcChannel.ClaudeVerifiedGet, [], call('claudeCompat.get')],
    [IpcChannel.AppUpdateGet, [], call('appUpdates.get')],
    [IpcChannel.AppUpdateCheck, [], call('appUpdates.refresh')],
    [IpcChannel.BrowserAsksGet, [], call('browser.pendingAsks')],
    [IpcChannel.BrowserLoginsGet, [], call('browser.pendingLogins')],
    [IpcChannel.WalkthroughGet, [], call('walkthrough.list')],
    [IpcChannel.WorkspaceInfo, ['s1'], callIn(cwdOf('s1'), 'workspace.info')],
    [IpcChannel.ListDir, ['s1', 'src/lib'], callIn(cwdOf('s1'), 'workspace.listDir', 'src/lib')],
    [IpcChannel.ReadFile, ['s1', 'README.md'], callIn(cwdOf('s1'), 'workspace.readFile', 'README.md')],
    // 追加したフォルダの中の画像も読めるよう、セッションの追加したフォルダも渡す（下の「Markdown のプレビューの画像」）
    [IpcChannel.ReadImage, ['s1', 'logo.png'], callIn(cwdOf('s1'), 'workspace.readImage', 'logo.png', [])],
    // 本文のパスの実在の確かめ。相対パスを追加したフォルダからも探せるよう、セッションの追加したフォルダも渡す
    [IpcChannel.ResolveFiles, ['s1', ['src/a.ts']], callIn(cwdOf('s1'), 'workspace.resolveFiles', ['src/a.ts'], [])],
    // エディタのファイルを Finder で表示する（返すものは無い。渡す先は、下の「Finder で表示」で確かめる）
    [IpcChannel.RevealFile, ['s1', 'src/a.ts'], undefined],
    // エクスプローラーのファイル操作。変えてよい場所か（作業フォルダと追加したフォルダの中）を Workspace が確かめられるよう、追加したフォルダも渡す。
    // 種類は file か dir のどちらかにする（ゴミ箱に入れる先は、下の「エクスプローラーのファイル操作」で確かめる）
    [IpcChannel.CreateEntry, ['s1', 'src', 'a.ts', 'file'], callIn(cwdOf('s1'), 'workspace.createEntry', 'src', 'a.ts', 'file', [])],
    [IpcChannel.CreateEntry, ['s1', '', 'lib', 'dir'], callIn(cwdOf('s1'), 'workspace.createEntry', '', 'lib', 'dir', [])],
    [IpcChannel.CreateEntry, ['s1', '', 'x', 'other'], callIn(cwdOf('s1'), 'workspace.createEntry', '', 'x', 'file', [])],
    [IpcChannel.RenameEntry, ['s1', 'src/a.ts', 'b.ts'], callIn(cwdOf('s1'), 'workspace.renameEntry', 'src/a.ts', 'b.ts', [])],
    [IpcChannel.TrashEntry, ['s1', 'src/a.ts'], undefined],
    // 読んだときの中身（今のディスクと同じときだけ書く）。文字でなければ確かめずに書く（「このまま保存」の null）
    [IpcChannel.WriteFile, ['s1', 'a.txt', '中身', '前の中身'], callIn(cwdOf('s1'), 'workspace.writeFile', 'a.txt', '中身', '前の中身')],
    [IpcChannel.WriteFile, ['s1', 'a.txt', '中身', null], callIn(cwdOf('s1'), 'workspace.writeFile', 'a.txt', '中身', null)],
    [IpcChannel.ListFiles, ['s1'], callIn(cwdOf('s1'), 'workspace.listFiles')],
    [IpcChannel.Search, ['s1', 'TODO', { regex: true }], callIn(cwdOf('s1'), 'workspace.search', 'TODO', { regex: true })],
    [IpcChannel.GitState, ['s1'], callIn(cwdOf('s1'), 'scm.state')],
    [IpcChannel.GitBranches, ['s1'], callIn(cwdOf('s1'), 'scm.branches')],
    [IpcChannel.GitDiffSides, ['s1', 'src/a.ts', true], callIn(cwdOf('s1'), 'scm.diffSides', 'src/a.ts', true)],
    [IpcChannel.GitBranchDiffSides, ['s1', 'base-sha', 'src/a.ts'], callIn(cwdOf('s1'), 'scm.branchDiffSides', 'base-sha', 'src/a.ts')],
    [IpcChannel.GitBaseline, ['s1', 'base-sha', 'src/a.ts'], callIn(cwdOf('s1'), 'scm.baseline', 'base-sha', 'src/a.ts')],
    [IpcChannel.GitLastMessage, ['s1'], callIn(cwdOf('s1'), 'scm.lastCommitMessage')],
    // 最後の引数は、プロファイルの Claude Code の設定のフォルダ（既定のプロファイルは null）
    [IpcChannel.CommandsList, ['s1'], call('listCommands', cwdOf('s1'), '/transcripts/s1.jsonl', null)],
    [IpcChannel.CommandsList, ['live'], [{ name: 'compact', description: '圧縮', source: 'builtin' }]],
    [IpcChannel.FolderCommands, ['/work/cafe'], call('listCommands', '/work/cafe', null, null)],
    [IpcChannel.SessionsDiscover, [], call('discoverSessions', new Set(['known-1']), null)],
    [
      IpcChannel.SessionsImport,
      [{ claudeSessionId: 'c1', cwd: '/work/cafe', title: '外の会話', updatedAt: 1 }],
      call('manager.importSession', 'c1', '/work/cafe', '外の会話'),
    ],
    [IpcChannel.ShellCreate, ['s1', 120, 40], call('shells.createShared', 's1', cwdOf('s1'), 120, 40, 'mac')],
    [IpcChannel.ShellAttach, [], call('shells.attach')],
    [IpcChannel.PtySnapshot, ['s1'], call('manager.ptySnapshot', 's1')],
    [IpcChannel.TranslateRun, [['こんにちは', 'Hello']], call('translator.translate', ['こんにちは', 'Hello'])],
  ];

  it.each(cases)('%s は、受け取った引数を正しい相手に渡し、返事をそのまま返す', async (channel, args, expected) => {
    await expect(invoke(channel, ...args)).resolves.toEqual(expected);
  });

  // 遠隔の接続（スマホ）から呼んでも、Mac の画面からと同じ相手に同じ引数で渡り、同じ返事が返る（扱いが same のもの）。
  // 遠隔の接続ごとに持つ形にしたもの（REMOTE_OWN）は、Mac の画面の分を上書きしないよう、遠隔では動きを変える（下で別に確かめる）
  const REMOTE_OWN = new Set<string>([IpcChannel.SessionsFocus, IpcChannel.ShellAttach, IpcChannel.ShellCreate]);
  const isSame = (channel: string) => REMOTE_CHANNELS[channel as RemoteChannel].use === 'same' && !REMOTE_OWN.has(channel);

  it('遠隔の接続ごとに持つもの: ShellAttach は今の画面の写しだけを、さかのぼれる行を 300 行にして返し、SessionsFocus は新しい応答の印だけを外す（Mac の画面の分は変えない）', async () => {
    await expect(invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.ShellAttach)).resolves.toEqual(call('shells.snapshot', 300));
    expect(the('ShellTerminals').attach.mock.calls).toEqual([]);
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.SessionsFocus, 's1');
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.SessionsFocus, null);
    expect(the('SessionManager').markRead.mock.calls).toEqual([['s1'], [null]]);
    expect(the('SessionManager').focus.mock.calls).toEqual([]);
  });
  it('シェルを開くと、開いた画面（Mac の画面は mac、スマホは接続の id）には、開いた知らせを送らないよう渡す', async () => {
    await expect(invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.ShellCreate, 's1', 120, 40)).resolves.toEqual(call('shells.createShared', 's1', cwdOf('s1'), 120, 40, 'test'));
  });
  it.each(cases.filter(([channel]) => isSame(channel)))('遠隔の接続から %s を呼んでも、Mac の画面からと同じ', async (channel, args, expected) => {
    await expect(invokeRemote(DEFAULT_PROFILE_ID, channel, ...args)).resolves.toEqual(expected);
  });

  it('遠隔の接続のプロファイルが開いていなければ、受け口が断る', async () => {
    await expect(invokeRemote('not-opened', IpcChannel.SessionsRename, 's1', '名前')).rejects.toThrow();
    expect(the('SessionManager').rename.mock.calls).toEqual([]);
  });

  it('どの受け口も、遠隔の接続から呼べる一覧（IpcDispatcher）にも登録される', () => {
    expect(remoteChannels().sort()).toEqual([...state.handlers.keys(), ...state.listeners.keys()].sort());
  });

  it('質問のカードの返事は、形を確かめてから渡す（形の違う返事は渡さずに false）', async () => {
    await expect(invoke(IpcChannel.QuestionReply, 's1', 'q1', { kind: 'answer', answers: { 'どちら?': 'A 案', ほか: 1 } })).resolves.toEqual(
      call('manager.replyQuestion', 's1', 'q1', { kind: 'answer', answers: { 'どちら?': 'A 案' } }),
    );
    await expect(invoke(IpcChannel.QuestionReply, 's1', 'q1', { kind: 'press-enter' })).resolves.toBe(false);
    // 「Chat about this」はカードから消したので、渡さない
    await expect(invoke(IpcChannel.QuestionReply, 's1', 'q1', { kind: 'chat' })).resolves.toBe(false);
    // 添え書き（annotations）は、文字のプレビューと補足（空白だけでないもの）だけを渡す
    await expect(
      invoke(IpcChannel.QuestionReply, 's1', 'q1', {
        kind: 'answer',
        answers: { 'どちら?': 'A 案' },
        annotations: { 'どちら?': { notes: '余白を広く', preview: 'A の図', ほか: 'x' }, 数: { preview: 1, notes: ' ' } },
      }),
    ).resolves.toEqual(call('manager.replyQuestion', 's1', 'q1', { kind: 'answer', answers: { 'どちら?': 'A 案' }, annotations: { 'どちら?': { preview: 'A の図', notes: '余白を広く' } } }));
  });

  it('許可の確認のカードの返事も、形を確かめてから渡す（形の違う返事・理由の無い断りは渡さずに false）', async () => {
    await expect(invoke(IpcChannel.PermissionReply, 's1', 'r1', { kind: 'deny', message: '別の方法で' })).resolves.toEqual(
      call('manager.replyPermission', 's1', 'r1', { kind: 'deny', message: '別の方法で' }),
    );
    await expect(invoke(IpcChannel.PermissionReply, 's1', 'r1', { kind: 'allow', always: 'yes' })).resolves.toEqual(call('manager.replyPermission', 's1', 'r1', { kind: 'allow' }));
    await expect(invoke(IpcChannel.PermissionReply, 's1', 'r1', { kind: 'deny', message: '  ' })).resolves.toBe(false);
    await expect(invoke(IpcChannel.PermissionReply, 's1', 'r1', { kind: 'press-enter' })).resolves.toBe(false);
  });

  // [チャンネル, 画面から送る引数, 呼ばれる作り物, そのメソッド, 渡る引数]
  const listens: [string, unknown[], string, string, unknown[]][] = [
    [IpcChannel.SessionsInterrupt, ['s1'], 'SessionManager', 'interrupt', ['s1']],
    [IpcChannel.SessionsDismissSuggestion, ['s1'], 'SessionManager', 'dismissSuggestion', ['s1']],
    [IpcChannel.SessionsFocus, ['s1'], 'SessionManager', 'focus', ['s1']],
    [IpcChannel.SessionsFocus, [null], 'SessionManager', 'focus', [null]],
    [IpcChannel.PtyWrite, ['s1', '\x1b[A'], 'SessionManager', 'write', ['s1', '\x1b[A']],
    [IpcChannel.PtyResize, ['s1', 132, 43], 'SessionManager', 'resize', ['s1', 132, 43]],
    [IpcChannel.PtyResetSize, ['s1'], 'SessionManager', 'resize', ['s1', DEFAULT_PTY_SIZE.cols, DEFAULT_PTY_SIZE.rows]],
    [IpcChannel.ShellWrite, ['sh1', 'ls\r'], 'ShellTerminals', 'write', ['sh1', 'ls\r']],
    [IpcChannel.ShellResize, ['sh1', 90, 20], 'ShellTerminals', 'resize', ['sh1', 90, 20]],
    [IpcChannel.ShellKill, ['sh1'], 'ShellTerminals', 'kill', ['sh1']],
    [IpcChannel.BrowserAttach, ['s1', 'tab-1', 42], 'BrowserControl', 'attach', ['s1', 'tab-1', 42]],
    [IpcChannel.BrowserActivate, ['s1', null], 'BrowserControl', 'activate', ['s1', null]],
    [IpcChannel.BrowserAnswer, ['s1', 'ask-1', { done: false, reason: 'ログインできない' }], 'BrowserControl', 'answerAsk', ['s1', 'ask-1', { done: false, reason: 'ログインできない' }]],
    [IpcChannel.BrowserLoginAnswer, ['s1', 'login-1', { username: 'u', password: 'p' }], 'BrowserControl', 'answerLogin', ['s1', 'login-1', { username: 'u', password: 'p' }]],
  ];

  it.each(listens)('知らせ %s（%j）は、%s の %s に引数をそのまま渡す', (channel, args, name, method, expected) => {
    sendFromRenderer(channel, ...args);
    expect(the(name)[method].mock.calls).toEqual([expected]);
  });

  it('ミラーリングの口は、スマホの画面からだけ動く（Mac の画面からは空・false）。映し方の形を確かめる', async () => {
    await expect(invoke(IpcChannel.BrowserMirrorTabs, 's1')).resolves.toEqual([]);
    await expect(invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.BrowserMirrorTabs, 's1')).resolves.toEqual(call('browser.mirrorTabs', 's1'));
    await expect(invoke(IpcChannel.BrowserMirrorStart, 's1', 'tab-1', { width: 390, height: 844, saver: false })).resolves.toBe(false);
    // 形の違う映し方は断る（オブジェクトでなければ、受け口の前で断られる）
    await expect(invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.BrowserMirrorStart, 's1', 'tab-1', null)).rejects.toThrow('形が違います');
    for (const bad of [{ width: 0, height: 844 }, { width: 390, height: 99999 }, { width: 'x', height: 844 }])
      await expect(invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.BrowserMirrorStart, 's1', 'tab-1', bad)).resolves.toBe(false);
    // タブ（webContents）が無ければ始められない。始めようとしたら、Mac の上の帯を出し直す
    mainWindow().webContents.sent.length = 0;
    await expect(invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.BrowserMirrorStart, 's1', 'tab-1', { width: 390, height: 844, saver: true })).resolves.toBe(false);
    expect(mainWindow().webContents.sent.some(([channel]) => channel === IpcChannel.RemoteConnectionsChanged)).toBe(true);
    await expect(invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.BrowserMirrorStop)).resolves.toBeUndefined();
    await expect(invoke(IpcChannel.BrowserMirrorStop)).resolves.toBeUndefined();
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.BrowserMirrorDone);
    sendFromRenderer(IpcChannel.BrowserMirrorDone);
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.BrowserMirrorInput, { type: 'tap', x: 0.5, y: 0.5 });
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.BrowserMirrorInput, { type: 'tap', x: 5, y: 0.5 });
    sendFromRenderer(IpcChannel.BrowserMirrorInput, { type: 'tap', x: 0.5, y: 0.5 });
    const navigation = { kind: 'open', url: 'https://example.com/' };
    await expect(invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.BrowserMirrorNavigate, 's1', 'tab-1', navigation)).resolves.toEqual(call('browser.mirrorNavigate', 's1', 'tab-1', navigation));
    await expect(invoke(IpcChannel.BrowserMirrorNavigate, 's1', 'tab-1', navigation)).resolves.toBe(false);
  });

  it('遠隔操作の入口の口は、遠隔の頼みの表を書き間違えても、受け口で遠隔からの呼び出しを断る', async () => {
    const { REMOTE_CHANNELS: table } = await import('@shared/remote-channels');
    const guarded = [
      IpcChannel.RemoteSettingsGet,
      IpcChannel.RemoteSettingsSet,
      IpcChannel.RemoteDevicesGet,
      IpcChannel.RemotePairingStart,
      IpcChannel.RemotePairingCancel,
      IpcChannel.RemotePairingApprove,
      IpcChannel.RemotePairingReject,
      IpcChannel.RemoteDeviceRemove,
      IpcChannel.RemoteDevicesReset,
      IpcChannel.RemoteConnectionsGet,
      IpcChannel.RemoteDisconnectAll,
    ] as const;
    const saved = guarded.map((channel) => table[channel]);
    onTestFinished(() => guarded.forEach((channel, i) => Object.assign(table, { [channel]: saved[i] })));
    // 表を same に書き換えた（書き間違えた）ことにする。引数は無しで呼ぶ
    for (const channel of guarded) Object.assign(table, { [channel]: { use: 'same', args: [] } });
    for (const channel of guarded) await expect(invokeRemote(DEFAULT_PROFILE_ID, channel), channel).rejects.toThrow('この操作は、遠隔の接続からはできません');
    // Mac の画面からは、そのまま呼べる
    await expect(invoke(IpcChannel.RemoteConnectionsGet)).resolves.toBeDefined();
  });

  it('スマホが裏に回ったら、スマホの画面からの「止める」が届かなくても、その接続のミラーリングを main で止める', async () => {
    // main は読み込み直されるので、そのときの部品を取る
    const { BrowserMirror } = await import('../src/main/browser-mirror');
    const watching = vi.spyOn(BrowserMirror.prototype, 'watching').mockReturnValue(null);
    const stop = vi.spyOn(BrowserMirror.prototype, 'stop');
    onTestFinished(() => {
      watching.mockRestore();
      stop.mockRestore();
    });
    // 映していなくても止める（映し始める途中のものも止まるように）。帯は出し直さない
    mainWindow().webContents.sent.length = 0;
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.RemoteVisible, false);
    expect(stop).toHaveBeenCalledWith('test');
    expect(mainWindow().webContents.sent.some(([channel]) => channel === IpcChannel.RemoteConnectionsChanged)).toBe(false);
    stop.mockClear();
    watching.mockReturnValue({ sessionId: 's1', tabId: 'tab-1' });
    // 前に出ている間は止めない
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.RemoteVisible, true);
    expect(stop).not.toHaveBeenCalled();
    mainWindow().webContents.sent.length = 0;
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.RemoteVisible, false);
    expect(stop).toHaveBeenCalledWith('test');
    expect(mainWindow().webContents.sent.some(([channel]) => channel === IpcChannel.RemoteConnectionsChanged)).toBe(true);
    // Mac の画面からの知らせでは止めない
    stop.mockClear();
    sendFromRenderer(IpcChannel.RemoteVisible, false);
    expect(stop).not.toHaveBeenCalled();
  });

  it('開いているファイル・ウォークスルーで見ている所は、画面ごと（Mac の画面は mac、スマホは接続の id）に渡す', async () => {
    const tabs = { '/work': ['a.ts', '/outside/memo.md'] };
    sendFromRenderer(IpcChannel.WatchOpenFiles, tabs);
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.WatchOpenFiles, tabs);
    expect(the('OpenFileWatchers').set.mock.calls).toEqual([
      [tabs, 'mac'],
      [tabs, 'test'],
    ]);
    sendFromRenderer(IpcChannel.WalkthroughViewing, 's1', true);
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.WalkthroughViewing, null, false);
    expect(the('WalkthroughControl').viewing.mock.calls).toEqual([
      ['s1', true, 'mac'],
      [null, false, 'test'],
    ]);
    sendFromRenderer(IpcChannel.WalkthroughShown, 's1', 'w1', 3, 'moved');
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.WalkthroughShown, 's1', 'w1', 3, 'unseen');
    expect(the('WalkthroughControl').shown.mock.calls).toEqual([
      ['s1', 'w1', 3, 'moved', 'mac'],
      ['s1', 'w1', 3, 'unseen', 'test'],
    ]);
  });

  it.each(listens.filter(([channel]) => isSame(channel)))('遠隔の接続からの知らせ %s（%j）も、%s の %s に引数をそのまま渡す', async (channel, args, name, method, expected) => {
    await invokeRemote(DEFAULT_PROFILE_ID, channel, ...args);
    expect(the(name)[method].mock.calls).toEqual([expected]);
  });
});

describe('セッションを始める', () => {
  it('フォルダが無ければ断る。あれば、worktree を使うかで始め方を変える', async () => {
    await boot();
    const missing = join(state.root, 'missing');
    await expect(invoke(IpcChannel.SessionsCreate, missing, { worktree: false })).rejects.toThrow(`フォルダが見つかりません: ${missing}`);
    // ファイルはフォルダではない
    writeFileSync(join(state.root, 'file'), '');
    await expect(invoke(IpcChannel.SessionsCreate, join(state.root, 'file'), {})).rejects.toThrow('フォルダが見つかりません');
    expect(manager().create).not.toHaveBeenCalled();
    expect(manager().startInWorktree).not.toHaveBeenCalled();

    // 追加したフォルダが無ければ、空の一覧にして渡す
    const options = { worktree: false, model: 'opus' };
    await expect(invoke(IpcChannel.SessionsCreate, state.root, options)).resolves.toEqual(call('manager.create', state.root, { ...options, addedFolders: [] }));
    const inWorktree = { worktree: true, model: null };
    await expect(invoke(IpcChannel.SessionsCreate, state.root, inWorktree)).resolves.toBe('in-worktree');
    expect(manager().startInWorktree.mock.calls).toEqual([[state.root, { ...inWorktree, addedFolders: [] }]]);
    // worktree を作り終えたら、画面には何も知らせない
    await new Promise((r) => setTimeout(r, 0));
    expect(sentToRenderer(IpcChannel.SessionsCreateFailed)).toEqual([]);
  });

  it('新規セッションの画面で追加したフォルダは、始める時点で確かめ直して渡す（無くなった・セッションのフォルダの中のもの・重なりは外す）', async () => {
    await boot();
    const project = join(state.root, 'project');
    const other = join(state.root, 'other');
    const link = join(state.root, 'link');
    mkdirSync(join(project, 'src'), { recursive: true });
    mkdirSync(other);
    symlinkSync(other, link);
    const addedFolders = [other, join(project, 'src'), join(state.root, 'gone'), link];
    await invoke(IpcChannel.SessionsCreate, project, { worktree: false, addedFolders });
    // リンクは解いてから比べるので、other と重なる
    expect(manager().create.mock.calls).toEqual([[project, { worktree: false, addedFolders: [other] }]]);
    await invoke(IpcChannel.SessionsCreate, project, { worktree: true, addedFolders });
    expect(manager().startInWorktree.mock.calls).toEqual([[project, { worktree: true, addedFolders: [other] }]]);
  });

  it('worktree で始めるときは、Claude Code が worktree を作るのを待たずに id を返す。作れなかったら、理由を画面に知らせる', async () => {
    await boot();
    let fail!: (error: unknown) => void;
    const created = new Promise<boolean>((_resolve, reject) => (fail = reject));
    manager().startInWorktree.mockResolvedValueOnce({ id: 'w1', created });
    // 作っている途中でも返る
    await expect(invoke(IpcChannel.SessionsCreate, state.root, { worktree: true })).resolves.toBe('w1');
    expect(sentToRenderer(IpcChannel.SessionsCreateFailed)).toEqual([]);
    fail(new Error('Claude Code が worktree を作れませんでした'));
    await new Promise((r) => setTimeout(r, 0));
    expect(sentToRenderer(IpcChannel.SessionsCreateFailed)).toEqual([{ id: 'w1', cwd: state.root, error: 'Claude Code が worktree を作れませんでした' }]);
  });

  it('worktree を作っている途中で人がアーカイブした・一覧から消したとき（created が false）は、知らせない', async () => {
    await boot();
    manager().startInWorktree.mockResolvedValueOnce({ id: 'w2', created: Promise.resolve(false) });
    await expect(invoke(IpcChannel.SessionsCreate, state.root, { worktree: true })).resolves.toBe('w2');
    await new Promise((r) => setTimeout(r, 0));
    expect(sentToRenderer(IpcChannel.SessionsCreateFailed)).toEqual([]);
  });

  it('worktree で始める前に断られたら（git のリポジトリでないなど）、呼び出しがそのまま失敗する', async () => {
    await boot();
    manager().startInWorktree.mockRejectedValueOnce(new Error('git のリポジトリのフォルダを選んでください'));
    await expect(invoke(IpcChannel.SessionsCreate, state.root, { worktree: true })).rejects.toThrow('git のリポジトリのフォルダを選んでください');
    expect(sentToRenderer(IpcChannel.SessionsCreateFailed)).toEqual([]);
  });
});

describe('フォルダ（新規セッションの画面）', () => {
  it('フォルダを選ぶダイアログ。キャンセルなら null。主ウインドウがあれば、その上に出す', async () => {
    await boot();
    await expect(invoke(IpcChannel.FolderPick)).resolves.toBeNull();
    const [win, options] = state.dialog.showOpenDialog.mock.calls[0];
    expect(win).toBe(mainWindow());
    expect(options).toEqual({ title: '作業するフォルダを選択', properties: ['openDirectory', 'createDirectory'] });

    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [state.root] });
    await expect(invoke(IpcChannel.FolderPick)).resolves.toBe(state.root);
    // 選んだのに、パスが無い
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [] });
    await expect(invoke(IpcChannel.FolderPick)).resolves.toBeNull();
    // キャンセルしたら、パスが返ってきても使わない（開けるフォルダにも足さない）
    const other = join(state.root, 'other');
    mkdirSync(other);
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [other] });
    await expect(invoke(IpcChannel.FolderPick)).resolves.toBeNull();
    await expect(invoke(IpcChannel.FolderOpen, other)).rejects.toThrow('フォルダを開けません');
  });

  it('主ウインドウを閉じたあとに、閉じた画面から届いた呼び出しは受けない（ダイアログを出さない）', async () => {
    await boot();
    mainWindow().emit('closed');
    await expect(invoke(IpcChannel.FolderPick)).rejects.toThrow('アプリの画面からの呼び出しではありません');
    expect(state.dialog.showOpenDialog).not.toHaveBeenCalled();
  });

  it('「親にする」で読ませる TANACODE_PARENT.md は、パスだけを返す（中身は画面に渡さない）。フォルダは、その直下を探す', async () => {
    // プロファイルのフォルダ（Claude Code の設定のフォルダ）も見るので、手元の ~/.claude に左右されないよう、空のフォルダにする
    const saved = process.env.CLAUDE_CONFIG_DIR;
    onTestFinished(() => {
      if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = saved;
    });
    await boot();
    process.env.CLAUDE_CONFIG_DIR = join(state.root, 'empty-profile');
    await expect(invoke(IpcChannel.SessionsParentInstructions, 'parent')).resolves.toBe('/work/parent/TANACODE_PARENT.md');
    await expect(invoke(IpcChannel.SessionsParentInstructions, 's1')).resolves.toBeNull();
    await expect(invoke(IpcChannel.FolderParentInstructions, state.root)).resolves.toBeNull();
    writeFileSync(join(state.root, 'TANACODE_PARENT.md'), '# 親の決まり');
    await expect(invoke(IpcChannel.FolderParentInstructions, state.root)).resolves.toBe(join(state.root, 'TANACODE_PARENT.md'));
    // .claude/worktrees/<名前> を選んだら、元のリポジトリの直下も見る（始めたあとに main が探す場所と同じ）
    const worktree = join(state.root, '.claude', 'worktrees', 'w1');
    mkdirSync(worktree, { recursive: true });
    await expect(invoke(IpcChannel.FolderParentInstructions, worktree)).resolves.toBe(join(state.root, 'TANACODE_PARENT.md'));
    // worktree で始めるなら、リポジトリのいちばん上を見る（サブフォルダを選んでいても。worktree はいちばん上から作られる）
    const repo = join(state.root, 'repo');
    mkdirSync(join(repo, 'sub'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, 'TANACODE_PARENT.md'), '# 親の決まり');
    await expect(invoke(IpcChannel.FolderParentInstructions, join(repo, 'sub'))).resolves.toBeNull();
    await expect(invoke(IpcChannel.FolderParentInstructions, join(repo, 'sub'), true)).resolves.toBe(join(realpathSync(repo), 'TANACODE_PARENT.md'));
    // リポジトリでなければ、選んだフォルダ
    await expect(invoke(IpcChannel.FolderParentInstructions, state.root, true)).resolves.toBe(join(state.root, 'TANACODE_PARENT.md'));
  });

  it('新規セッションの画面の「親として始める」は、プロファイルのフォルダ（Claude Code の設定のフォルダ）の TANACODE_PARENT.md だけでも選べる', async () => {
    const saved = process.env.CLAUDE_CONFIG_DIR;
    await boot();
    // 設定のフォルダは、呼んだときの環境変数で決まる（claude-config.ts）
    const profile = join(state.root, 'profile');
    mkdirSync(profile, { recursive: true });
    process.env.CLAUDE_CONFIG_DIR = profile;
    try {
      const work = join(state.root, 'work');
      mkdirSync(work, { recursive: true });
      await expect(invoke(IpcChannel.FolderParentInstructions, work)).resolves.toBeNull();
      writeFileSync(join(profile, 'TANACODE_PARENT.md'), '# プロファイルの親の決まり');
      await expect(invoke(IpcChannel.FolderParentInstructions, work)).resolves.toBe(join(profile, 'TANACODE_PARENT.md'));
      // 両方あれば、プロファイルのもの（読ませる順のはじめ）
      writeFileSync(join(work, 'TANACODE_PARENT.md'), '# フォルダの親の決まり');
      await expect(invoke(IpcChannel.FolderParentInstructions, work)).resolves.toBe(join(profile, 'TANACODE_PARENT.md'));
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = saved;
    }
  });

  it('フォルダの情報は、フォルダがあるときだけ読む', async () => {
    await boot();
    await expect(invoke(IpcChannel.FolderInfo, join(state.root, 'missing'))).resolves.toBeNull();
    await expect(invoke(IpcChannel.FolderInfo, state.root)).resolves.toEqual(callIn(state.root, 'workspace.info'));
  });

  it('フォルダのファイルの一覧は、読めなければ空。画像も読めなければ null。ほかの読み取りの失敗は、画面に返す', async () => {
    await boot();
    await expect(invoke(IpcChannel.FolderFiles, '/work/cafe')).resolves.toEqual(callIn('/work/cafe', 'workspace.listFiles'));
    state.failingCwds.set('/work/locked', undefined);
    state.failingCwds.set(cwdOf('locked'), undefined);
    await expect(invoke(IpcChannel.FolderFiles, '/work/locked')).resolves.toEqual([]);
    await expect(invoke(IpcChannel.ReadImage, 'locked', 'logo.png')).resolves.toBeNull();
    await expect(invoke(IpcChannel.ResolveFiles, 'locked', ['a.ts'])).resolves.toEqual([]);
    await expect(invoke(IpcChannel.ReadFile, 'locked', 'README.md')).rejects.toThrow('EACCES: workspace.readFile');
    await expect(invoke(IpcChannel.ListFiles, 'locked')).rejects.toThrow('EACCES: workspace.listFiles');
  });

  it('開けるフォルダは、選んだフォルダとセッションのフォルダ（worktree の元のフォルダも）だけ。開くと、監視を始めて ID を返す', async () => {
    await boot();
    const picked = join(state.root, 'picked');
    const session = join(state.root, 'session');
    const worktreeRoot = join(state.root, 'repo');
    for (const dir of [picked, session, worktreeRoot]) mkdirSync(dir);
    manager().list.mockReturnValue([
      { id: 's1', cwd: session, worktree: null },
      { id: 's2', cwd: join(worktreeRoot, '.claude/worktrees/w'), worktree: { root: worktreeRoot } },
    ]);
    // 知らないフォルダは開かない（画面から任意のフォルダを読ませない）
    await expect(invoke(IpcChannel.FolderOpen, picked)).rejects.toThrow(`フォルダを開けません: ${picked}`);
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [picked] });
    await invoke(IpcChannel.FolderPick);

    const ids: unknown[] = [];
    for (const dir of [picked, session, worktreeRoot]) ids.push(await invoke(IpcChannel.FolderOpen, dir));
    for (const id of ids) expect(id).toMatch(/^folder:[0-9a-f-]{36}$/);
    expect(new Set(ids).size).toBe(3);
    expect(the('WorkspaceWatchers').retain.mock.calls).toEqual([[picked], [session], [worktreeRoot]]);

    // 開いたフォルダの ID で、エクスプローラー・ソース管理・ターミナルが、そのフォルダを使う
    await expect(invoke(IpcChannel.WorkspaceInfo, ids[0])).resolves.toEqual(callIn(picked, 'workspace.info'));
    await expect(invoke(IpcChannel.GitState, ids[1])).resolves.toEqual(callIn(session, 'scm.state'));
    await expect(invoke(IpcChannel.ShellCreate, ids[2], 80, 24)).resolves.toEqual(call('shells.createShared', ids[2], worktreeRoot, 80, 24, 'mac'));
  });

  it('知っているフォルダでも、フォルダでなくなっていたら開かない', async () => {
    await boot();
    const gone = join(state.root, 'gone');
    manager().list.mockReturnValue([{ id: 's1', cwd: gone, worktree: null }]);
    await expect(invoke(IpcChannel.FolderOpen, gone)).rejects.toThrow(`フォルダを開けません: ${gone}`);
    expect(the('WorkspaceWatchers').retain).not.toHaveBeenCalled();
  });

  it('閉じると、監視をやめ、そのフォルダで開いたターミナルとブラウザも閉じる。知らない ID は何もしない', async () => {
    await boot();
    manager().list.mockReturnValue([{ id: 's1', cwd: state.root, worktree: null }]);
    const id = (await invoke(IpcChannel.FolderOpen, state.root)) as string;
    sendFromRenderer(IpcChannel.FolderClose, 'folder:unknown');
    expect(the('WorkspaceWatchers').release).not.toHaveBeenCalled();
    expect(the('ShellTerminals').killOwner).not.toHaveBeenCalled();
    expect(the('BrowserControl').forget).not.toHaveBeenCalled();

    sendFromRenderer(IpcChannel.FolderClose, id);
    expect(the('WorkspaceWatchers').release.mock.calls).toEqual([[state.root]]);
    expect(the('ShellTerminals').killOwner.mock.calls).toEqual([[id]]);
    expect(the('BrowserControl').forget.mock.calls).toEqual([[id]]);
    // 閉じた ID は、もうそのフォルダを指さない
    await expect(invoke(IpcChannel.WorkspaceInfo, id)).resolves.toEqual(callIn(cwdOf(id), 'workspace.info'));
    // 2 回閉じても、監視を 2 回やめない
    sendFromRenderer(IpcChannel.FolderClose, id);
    expect(the('WorkspaceWatchers').release).toHaveBeenCalledTimes(1);
  });
});

describe('画面の読み込み直し（⌘R）', () => {
  it('アプリの画面を読み込み直すと、前の画面が開いた新規セッションの画面のフォルダを閉じ、シェルは止めずに、新しい画面が引き継ぐまで知らせを止める', async () => {
    await boot();
    manager().list.mockReturnValue([{ id: 's1', cwd: state.root, worktree: null }]);
    const id = (await invoke(IpcChannel.FolderOpen, state.root)) as string;
    const contents = mainWindow().webContents;
    // 同じ文書の中の移動（# の付け替えなど）と、中のフレームの移動では、何もしない
    contents.emit('did-start-navigation', fakeEvent({ isMainFrame: true, isSameDocument: true, url: `${contents.url}#top` }));
    contents.emit('did-start-navigation', fakeEvent({ isMainFrame: false, isSameDocument: false, url: 'about:blank' }));
    expect(the('ShellTerminals').detach).not.toHaveBeenCalled();
    expect(the('WorkspaceWatchers').release).not.toHaveBeenCalled();

    contents.emit('did-start-navigation', fakeEvent({ isMainFrame: true, isSameDocument: false, url: contents.url }));
    expect(the('ShellTerminals').detach).toHaveBeenCalledTimes(1);
    expect(the('WorkspaceWatchers').release.mock.calls).toEqual([[state.root]]);
    expect(the('ShellTerminals').killOwner.mock.calls).toEqual([[id]]);
    expect(the('ShellTerminals').killAll).not.toHaveBeenCalled();
    expect(the('BrowserControl').forget.mock.calls).toEqual([[id]]);
    // 前の画面のフォルダの ID は、もうそのフォルダを指さない
    await expect(invoke(IpcChannel.WorkspaceInfo, id)).resolves.toEqual(callIn(cwdOf(id), 'workspace.info'));
    // 新しい画面が、動いているシェルを引き継ぐ
    await expect(invoke(IpcChannel.ShellAttach)).resolves.toEqual(call('shells.attach'));
  });

  it('URL の違う移動（Finder のファイルを落とした・リンク）は、止めるので読み込み直しにならない。フォルダは閉じず、シェルの知らせも止めない', async () => {
    await boot();
    manager().list.mockReturnValue([{ id: 's1', cwd: state.root, worktree: null }]);
    await invoke(IpcChannel.FolderOpen, state.root);
    const contents = mainWindow().webContents;
    // Electron は、移り始めた知らせ（did-start-navigation）を、止められる知らせ（will-navigate）より先に出す
    for (const url of ['file:///Users/me/Desktop/shot.png', 'https://example.com/']) {
      contents.emit('did-start-navigation', fakeEvent({ isMainFrame: true, isSameDocument: false, url }));
      const navigate = fakeEvent();
      contents.emit('will-navigate', navigate, url);
      expect(navigate.preventDefault).toHaveBeenCalledTimes(1);
    }
    expect(the('ShellTerminals').detach).not.toHaveBeenCalled();
    expect(the('WorkspaceWatchers').release).not.toHaveBeenCalled();
    expect(the('ShellTerminals').killOwner).not.toHaveBeenCalled();
  });
});

describe('ワークスペースに追加するフォルダ', () => {
  it('スマホの画面は、最近使ったフォルダ（このプロファイルのセッションのフォルダ・worktree は元のフォルダ）だけを足せる。ほかは断る', async () => {
    await boot();
    const other = join(state.root, 'other');
    const repo = join(state.root, 'repo');
    for (const dir of [other, repo]) mkdirSync(dir);
    manager().addedFoldersOf.mockReturnValue([]);
    manager().list.mockReturnValue([
      { id: 's1', cwd: cwdOf('s1'), worktree: null },
      { id: 's2', cwd: join(repo, '.claude/worktrees/x'), worktree: { root: repo } },
      { id: 's3', cwd: other, worktree: null },
    ]);
    await expect(invoke(IpcChannel.WorkspaceAddRecentFolder, 's1', other)).resolves.toEqual([other]);
    manager().addedFoldersOf.mockReturnValue([other]);
    await expect(invoke(IpcChannel.WorkspaceAddRecentFolder, 's1', repo)).resolves.toEqual([other, repo]);
    await expect(invoke(IpcChannel.WorkspaceAddRecentFolder, 's1', '/etc')).rejects.toThrow('最近使ったフォルダではありません');
    // ダイアログは出さない
    expect(state.dialog.showOpenDialog).not.toHaveBeenCalled();
  });

  it('追加するフォルダは、セッションのフォルダから始まるダイアログで選ぶ。取りやめたら null で、何も変えない', async () => {
    await boot();
    await expect(invoke(IpcChannel.WorkspaceAddFolder, 's1')).resolves.toBeNull();
    expect(state.dialog.showOpenDialog.mock.calls).toEqual([
      [mainWindow(), { title: 'ワークスペースに追加するフォルダを選択', defaultPath: cwdOf('s1'), properties: ['openDirectory', 'createDirectory'] }],
    ]);
    expect(manager().setAddedFolders).not.toHaveBeenCalled();
  });

  it('セッションでは、選んだフォルダ（リンクは解く）を今の一覧の最後に足して manager に渡し、足したあとの一覧を返す。もう足してあれば何もしない', async () => {
    await boot();
    const other = join(state.root, 'other');
    const link = join(state.root, 'link');
    mkdirSync(other);
    symlinkSync(other, link);
    manager().addedFoldersOf.mockReturnValue(['/elsewhere']);
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [link] });
    await expect(invoke(IpcChannel.WorkspaceAddFolder, 's1')).resolves.toEqual(['/elsewhere', other]);
    expect(manager().addedFoldersOf.mock.calls).toEqual([['s1']]);
    expect(manager().setAddedFolders.mock.calls).toEqual([['s1', ['/elsewhere', other]]]);

    manager().addedFoldersOf.mockReturnValue(['/elsewhere', other]);
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [other] });
    await expect(invoke(IpcChannel.WorkspaceAddFolder, 's1')).resolves.toEqual(['/elsewhere', other]);
    expect(manager().setAddedFolders).toHaveBeenCalledTimes(1);
  });

  it('セッションのフォルダとその中・ファイル・無いフォルダ・ディスクのいちばん上は、理由を添えて断る', async () => {
    await boot();
    const file = join(state.root, 'file');
    writeFileSync(file, '');
    manager().cwdOf.mockReturnValue(state.root);
    mkdirSync(join(state.root, 'src'));
    const cases: [string, string][] = [
      [state.root, `セッションのフォルダの中のフォルダは、もうエクスプローラーに出ているので追加しません: ${state.root}`],
      [join(state.root, 'src'), 'もうエクスプローラーに出ているので追加しません'],
      [file, `フォルダが見つかりません: ${file}`],
      [join(state.root, 'gone'), 'フォルダが見つかりません'],
      ['/', 'ディスクのいちばん上のフォルダは追加できません: /'],
    ];
    for (const [folder, message] of cases) {
      state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [folder] });
      await expect(invoke(IpcChannel.WorkspaceAddFolder, 's1')).rejects.toThrow(message);
    }
    expect(manager().setAddedFolders).not.toHaveBeenCalled();
  });

  it('セッションから外すときは、そのフォルダだけを除いた一覧を manager に渡して返す', async () => {
    await boot();
    manager().addedFoldersOf.mockReturnValue(['/a', '/b', '/c']);
    await expect(invoke(IpcChannel.WorkspaceRemoveFolder, 's1', '/b')).resolves.toEqual(['/a', '/c']);
    expect(manager().setAddedFolders.mock.calls).toEqual([['s1', ['/a', '/c']]]);
    // 追加していないフォルダなら、何も変えない（動いている Claude Code を起動し直させない）
    await expect(invoke(IpcChannel.WorkspaceRemoveFolder, 's1', '/x')).resolves.toEqual(['/a', '/b', '/c']);
    expect(manager().setAddedFolders).toHaveBeenCalledTimes(1);
  });

  it('Claude が読んだリポジトリは、追加したフォルダの最後に足し（リンクは解く）、Claude が読んだものの一覧から外す。読んだものに無いフォルダは断る', async () => {
    await boot();
    const repo = join(state.root, 'repo');
    mkdirSync(repo);
    manager().addedFoldersOf.mockReturnValue(['/elsewhere']);
    manager().readFoldersOf.mockReturnValue([repo]);
    await expect(invoke(IpcChannel.WorkspaceKeepReadFolder, 's1', repo)).resolves.toEqual(['/elsewhere', repo]);
    expect(manager().setAddedFolders.mock.calls).toEqual([['s1', ['/elsewhere', repo]]]);
    // 起動し直して読み直しても出し直さないよう覚えるのは、人が消したときだけ
    expect(manager().removeOutsideRead.mock.calls).toEqual([['s1', repo, false]]);
    // ダイアログは出さない
    expect(state.dialog.showOpenDialog).not.toHaveBeenCalled();

    await expect(invoke(IpcChannel.WorkspaceKeepReadFolder, 's1', '/Users/me/other')).rejects.toThrow('not a folder Claude read: /Users/me/other');
    expect(manager().setAddedFolders).toHaveBeenCalledTimes(1);
  });

  it('Claude が読んだものを一覧から消すときは、manager に渡す', async () => {
    await boot();
    await invoke(IpcChannel.WorkspaceDismissRead, 's1', '/Users/me/memo.txt');
    expect(manager().removeOutsideRead.mock.calls).toEqual([['s1', '/Users/me/memo.txt']]);
  });

  it('Claude Code が読み込む設定ファイルは、選んでいる登録した設定ファイルを入れて返す', async () => {
    await boot();
    const cwd = join(state.root, 'settings-repo');
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    writeFileSync(join(cwd, '.claude', 'settings.json'), '{}');
    manager().cwdOf.mockReturnValue(cwd);
    await expect(invoke(IpcChannel.WorkspaceClaudeSettings, 's1')).resolves.toContainEqual({ path: join(cwd, '.claude', 'settings.json'), scope: 'project' });
  });

  it('新規セッションの画面のフォルダでは、アプリが一覧を覚えて見張る。外す・画面を閉じると見張りをやめる', async () => {
    await boot();
    const project = join(state.root, 'project');
    const a = join(state.root, 'a');
    const b = join(state.root, 'b');
    for (const dir of [project, a, b]) mkdirSync(dir);
    manager().list.mockReturnValue([{ id: 's1', cwd: project, worktree: null }]);
    const id = (await invoke(IpcChannel.FolderOpen, project)) as string;
    const watchers = the('WorkspaceWatchers');
    expect(watchers.retain.mock.calls).toEqual([[project]]);

    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [a] });
    await expect(invoke(IpcChannel.WorkspaceAddFolder, id)).resolves.toEqual([a]);
    // ダイアログは、新規セッションの画面で選んでいるフォルダから始める
    expect(state.dialog.showOpenDialog.mock.calls[0][1]).toMatchObject({ defaultPath: project });
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [b] });
    await expect(invoke(IpcChannel.WorkspaceAddFolder, id)).resolves.toEqual([a, b]);
    // もう足してあるフォルダは、2 回見張らない
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [a] });
    await expect(invoke(IpcChannel.WorkspaceAddFolder, id)).resolves.toEqual([a, b]);
    expect(watchers.retain.mock.calls).toEqual([[project], [a], [b]]);
    // セッションの記録には触らない
    expect(manager().setAddedFolders).not.toHaveBeenCalled();

    await expect(invoke(IpcChannel.WorkspaceRemoveFolder, id, a)).resolves.toEqual([b]);
    expect(watchers.release.mock.calls).toEqual([[a]]);
    sendFromRenderer(IpcChannel.FolderClose, id);
    expect(watchers.release.mock.calls).toEqual([[a], [b], [project]]);
    // 閉じた ID は、もう新規セッションの画面のフォルダではない（セッションとして manager に聞く）
    expect(manager().addedFoldersOf).not.toHaveBeenCalled();
    await invoke(IpcChannel.WorkspaceRemoveFolder, id, b);
    expect(manager().addedFoldersOf.mock.calls).toEqual([[id]]);
    expect(watchers.release).toHaveBeenCalledTimes(3);
  });
});

describe('アーカイブ・一覧から消す', () => {
  it('アーカイブは、子孫のセッションも含めてブラウザを閉じる。シェルを閉じるのは worktree を消すときだけ。返事は manager の結果', async () => {
    await boot();
    manager().descendantsOf.mockReturnValue(['c1', 'c2']);
    await expect(invoke(IpcChannel.SessionsArchive, 's1', { removeWorktree: false })).resolves.toEqual(call('manager.archive', 's1', { removeWorktree: false }));
    expect(manager().descendantsOf.mock.calls).toEqual([['s1']]);
    expect(the('BrowserControl').forget.mock.calls).toEqual([['s1'], ['c1'], ['c2']]);
    await expect(invoke(IpcChannel.SessionsArchive, 's1')).resolves.toEqual(call('manager.archive', 's1', undefined));
    expect(the('ShellTerminals').killOwner).not.toHaveBeenCalled();
    await invoke(IpcChannel.SessionsArchive, 's1', { removeWorktree: true });
    expect(the('ShellTerminals').killOwner.mock.calls).toEqual([['s1']]);
    // 起動中の子を end_session で終えるときは、worktree を残しても、準備のシェル（依存の install）を止める
    await invoke(IpcChannel.SessionsArchive, 's2', { removeWorktree: false, stopSetup: true });
    expect(the('ShellTerminals').killOwner.mock.calls).toEqual([['s1'], ['s2']]);
  });

  it('一覧から消すと、シェルとブラウザを閉じ、消えたセッション（子も）のチェックリストとウォークスルーを捨てる。残ったものは残す', async () => {
    await boot();
    const sessions = new Map<string, { id: string; archived: boolean }>(['s1', 'c1', 'c2', 'c3'].map((id) => [id, { id, archived: false }]));
    manager().descendantsOf.mockReturnValue(['c1', 'c2', 'c3']);
    manager().summary.mockImplementation((id: string) => sessions.get(id));
    // c1 は消え、c3 はアーカイブに残り、c2 は戻しておいた子として動き続ける（どれも manager が決めたもの）
    manager().remove.mockImplementation(async (id: string, options: unknown) => {
      sessions.delete('s1');
      sessions.delete('c1');
      sessions.set('c3', { id: 'c3', archived: true });
      return { removed: id, options };
    });
    await expect(invoke(IpcChannel.SessionsRemove, 's1', { removeWorktree: true })).resolves.toEqual({ removed: 's1', options: { removeWorktree: true } });
    expect(the('ShellTerminals').killOwner.mock.calls).toEqual([['s1']]);
    // ブラウザを閉じるのは、消したセッションと、消えた・アーカイブ済みの子だけ（動き続ける子のブラウザは残す）
    expect(the('BrowserControl').forget.mock.calls).toEqual([['s1'], ['c1'], ['c3']]);
    // 消したあとに、消えたかを確かめる
    expect(the('ChecklistStore').remove.mock.calls).toEqual([['s1'], ['c1']]);
    expect(the('WalkthroughControl').forget.mock.calls).toEqual([['s1'], ['c1']]);
  });

  it('消せなかったら、チェックリストとウォークスルーは残す。ブラウザは、消そうとしたセッションと、アーカイブ済みの子のものだけを閉じる', async () => {
    await boot();
    manager().descendantsOf.mockReturnValue(['c1', 'c2']);
    manager().summary.mockImplementation((id: string) => ({ id, archived: id !== 'c2' }));
    manager().remove.mockRejectedValue(new Error('worktree を消せません'));
    await expect(invoke(IpcChannel.SessionsRemove, 's1')).rejects.toThrow('worktree を消せません');
    expect(the('ChecklistStore').remove).not.toHaveBeenCalled();
    expect(the('WalkthroughControl').forget).not.toHaveBeenCalled();
    expect(the('BrowserControl').forget.mock.calls).toEqual([['s1'], ['c1']]);
  });
});

describe('送信と予約', () => {
  it('送信: 本文が無ければ空の文字、添付と札（貼り付けた長い文）は文字のものだけを渡す', async () => {
    await boot();
    await invoke(IpcChannel.SessionsSubmit, 's1', 'こんにちは', ['/a.png', 3, null, '/b.png'], ['ログ\n2 行目', 7, null]);
    await invoke(IpcChannel.SessionsSubmit, 's2', null, 'not-array', 'not-array');
    await invoke(IpcChannel.SessionsSubmit, 's3', undefined, undefined);
    expect(manager().submit.mock.calls).toEqual([
      ['s1', 'こんにちは', ['/a.png', '/b.png'], ['ログ\n2 行目']],
      ['s2', '', [], []],
      ['s3', '', [], []],
    ]);
  });

  it('送信: 「親として始める」（asParent が true のときだけ）は、TANACODE_PARENT.md を付けた本文にして渡す', async () => {
    await boot();
    await invoke(IpcChannel.SessionsSubmit, 's1', '画面を作って', [], [], { asParent: true });
    await invoke(IpcChannel.SessionsSubmit, 's2', '画面を作って', [], [], { asParent: 'yes' });
    await invoke(IpcChannel.SessionsSubmit, 's3', '画面を作って', [], [], { asParent: false });
    expect(manager().withParentRole.mock.calls).toEqual([['s1', '画面を作って']]);
    expect(manager().submit.mock.calls).toEqual([
      ['s1', '<role of s1>画面を作って', [], []],
      ['s2', '画面を作って', [], []],
      ['s3', '画面を作って', [], []],
    ]);
  });

  it('予約: 画面から届いた値を、文字・数に直して渡す', async () => {
    await boot();
    await expect(invoke(IpcChannel.ScheduledAdd, 's1', '明日の朝に', ['/a.png', 1], 1_700_000_000_000, ['ログ', 2])).resolves.toBeUndefined();
    await invoke(IpcChannel.ScheduledAdd, 7, null, null, '1700000000000');
    expect(the('ScheduledMessages').add.mock.calls).toEqual([
      ['s1', '明日の朝に', ['/a.png'], 1_700_000_000_000, ['ログ']],
      ['7', '', [], 1_700_000_000_000, []],
    ]);
    await expect(invoke(IpcChannel.ScheduledReschedule, 3, '42')).resolves.toEqual(call('scheduled.reschedule', '3', 42));
    await expect(invoke(IpcChannel.ScheduledEdit, 3, '直した文')).resolves.toEqual(call('scheduled.edit', '3', '直した文'));
    await expect(invoke(IpcChannel.ScheduledEdit, 3, null)).resolves.toEqual(call('scheduled.edit', '3', ''));
    await expect(invoke(IpcChannel.ScheduledSendNow, 3)).resolves.toEqual(call('scheduled.sendNow', '3'));
    await expect(invoke(IpcChannel.ScheduledCancel, 3)).resolves.toEqual(call('scheduled.cancel', '3'));
  });
});

describe('作業の書き出し', () => {
  it('中身か名前が文字でなければ、ダイアログを出さずに断る', async () => {
    await boot();
    await expect(invoke(IpcChannel.SessionsExportSave, 42, '作業')).rejects.toThrow('書き出す中身がありません');
    await expect(invoke(IpcChannel.SessionsExportSave, '<html></html>', null)).rejects.toThrow('書き出す中身がありません');
    expect(state.dialog.showSaveDialog).not.toHaveBeenCalled();
  });

  it.each([
    ['作業 2026-10-07', '作業 2026-10-07.html'],
    ['a/b\\c:d\x07e', 'a b c d e.html'],
    ['..hidden', 'hidden.html'],
    ['report.html', 'report.html'],
    ['   ', '作業.html'],
    ['...', '作業.html'],
    ['あ'.repeat(130), `${'あ'.repeat(120)}.html`],
  ])('保存のダイアログの既定の場所は、ダウンロードの「%s」→「%s」（パスの区切り・制御文字・先頭の . を除き、120 文字まで）', async (name, expected) => {
    await boot();
    await expect(invoke(IpcChannel.SessionsExportSave, '<html></html>', name)).resolves.toBeNull();
    expect(state.dialog.showSaveDialog.mock.calls).toEqual([
      [
        mainWindow(),
        {
          title: '作業を書き出す',
          defaultPath: join(state.downloads, expected),
          filters: [{ name: 'HTML', extensions: ['html'] }],
          properties: ['createDirectory', 'showOverwriteConfirmation'],
        },
      ],
    ]);
  });

  it('保存すると、本人だけが読めるファイルにし（上書きでも）、保存したファイルだけを Finder で見せる', async () => {
    await boot();
    const target = join(state.root, 'out.html');
    writeFileSync(target, '前のもの', { mode: 0o644 });
    state.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: target });
    await expect(invoke(IpcChannel.SessionsExportSave, '<html>会話</html>', '作業')).resolves.toBe(target);
    expect(readFileSync(target, 'utf8')).toBe('<html>会話</html>');
    expect(statSync(target).mode & 0o777).toBe(0o600);

    sendFromRenderer(IpcChannel.SessionsExportReveal, join(state.root, 'other.html'));
    expect(state.shell.showItemInFolder).not.toHaveBeenCalled();
    sendFromRenderer(IpcChannel.SessionsExportReveal, target);
    expect(state.shell.showItemInFolder.mock.calls).toEqual([[target]]);
  });

  it('保存先が無ければ保存しない。主ウインドウを閉じたあとに、閉じた画面から届いた呼び出しは受けない', async () => {
    await boot();
    state.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: undefined });
    await expect(invoke(IpcChannel.SessionsExportSave, '<html></html>', '作業')).resolves.toBeNull();
    expect(state.dialog.showSaveDialog.mock.calls[0][1]).toMatchObject({ defaultPath: join(state.downloads, '作業.html') });
    mainWindow().emit('closed');
    await expect(invoke(IpcChannel.SessionsExportSave, '<html></html>', '作業')).rejects.toThrow('アプリの画面からの呼び出しではありません');
    expect(state.dialog.showSaveDialog).toHaveBeenCalledTimes(1);
  });
});

describe('チェックリスト', () => {
  const card = (thread: { kind: string; author: string; at: number }[], extra: Record<string, unknown> = {}) => ({ id: 'c', thread, readByHuman: 10, readByClaude: 0, ...extra });
  const reply = (author: string, at: number) => ({ kind: 'reply', author, at });

  it('読むのは、一覧にあるセッションのものだけ', async () => {
    await boot();
    state.checklists.set('s1', [{ id: 'l1' }]);
    await expect(invoke(IpcChannel.ChecklistGet, 's1')).resolves.toEqual([]);
    expect(the('ChecklistStore').lists).not.toHaveBeenCalled();
    manager().summary.mockImplementation((id: string) => (id === 's1' ? { id } : undefined));
    await expect(invoke(IpcChannel.ChecklistGet, 's1')).resolves.toEqual([{ id: 'l1' }]);
  });

  it('書き換えは、一覧に無いセッション・形の違うものを断る。正しければ、確かめた形で渡す', async () => {
    await boot();
    const op = { type: 'card-add', listId: 'l1', title: '確かめる' };
    await expect(invoke(IpcChannel.ChecklistApply, 'gone', op)).rejects.toThrow('セッションが見つかりません');
    manager().summary.mockImplementation((id: string) => (id === 's1' ? { id } : undefined));
    await expect(invoke(IpcChannel.ChecklistApply, 's1', { type: 'card-add', listId: 3, title: 'x' })).rejects.toThrow('listId が文字ではありません');
    await expect(invoke(IpcChannel.ChecklistApply, 's1', null)).rejects.toThrow('書き換えの形が違います');
    expect(the('ChecklistControl').apply).not.toHaveBeenCalled();
    await expect(invoke(IpcChannel.ChecklistApply, 's1', op)).resolves.toBeUndefined();
    expect(the('ChecklistControl').apply.mock.calls).toEqual([['s1', op]]);
  });

  it('別のセッションへのコピーは、形を確かめてから渡す', async () => {
    await boot();
    await expect(invoke(IpcChannel.ChecklistCopy, { fromSession: 's1' })).rejects.toThrow('コピーの指定の形が違います');
    expect(the('ChecklistControl').copy).not.toHaveBeenCalled();
    const request = { fromSession: 's1', listId: 'l1', toSession: 's2', cardIds: ['c1'], notify: true };
    await expect(invoke(IpcChannel.ChecklistCopy, request)).resolves.toEqual(call('checklistControl.copy', request));
  });

  it('未読の数は、Claude の返信を人がまだ読んでいないセッションだけ（ゴミ箱のものは数えない）', async () => {
    await boot();
    manager().list.mockReturnValue([{ id: 's1' }, { id: 's2' }, { id: 's3' }, { id: 's4' }]);
    state.checklists.set('s1', [{ id: 'l1', cards: [card([reply('claude', 11), reply('claude', 12), reply('human', 13), reply('claude', 9)])] }]);
    state.checklists.set('s2', [{ id: 'l1', cards: [card([reply('claude', 5)])] }]);
    state.checklists.set('s3', [{ id: 'l1', deletedAt: 1, cards: [card([reply('claude', 11)])] }]);
    state.checklists.set('s4', [{ id: 'l1', cards: [card([reply('claude', 11)], { deletedAt: 1 }), card([reply('claude', 20)])] }]);
    await expect(invoke(IpcChannel.ChecklistUnread)).resolves.toEqual({ s1: 2, s4: 1 });
  });
});

describe('ウォークスルー', () => {
  it('見るステップを変える・閉じるときは、画面から届いた値を文字・数に直して渡す', async () => {
    await boot();
    await expect(invoke(IpcChannel.WalkthroughGo, 5, '2')).resolves.toEqual(call('walkthrough.go', '5', 2));
    await expect(invoke(IpcChannel.WalkthroughClose, 5)).resolves.toEqual(call('walkthrough.close', '5'));
  });

  it('一覧が無ければ空', async () => {
    await boot();
    the('WalkthroughControl').list.mockReturnValue(undefined);
    await expect(invoke(IpcChannel.WalkthroughGet)).resolves.toEqual([]);
  });

  it('PR に載せる下見: 一覧に無いセッション・ウォークスルーの無いセッションは、理由を返す', async () => {
    await boot();
    const reason = { ok: false, reason: 'ウォークスルーがありません。' };
    the('WalkthroughControl').get.mockReturnValue({ id: 'w1' });
    await expect(invoke(IpcChannel.WalkthroughDraftComment, 's1')).resolves.toEqual(reason);
    the('WalkthroughControl').get.mockReturnValue(null);
    expect(the('WalkthroughControl').get).not.toHaveBeenCalled();
    manager().summary.mockReturnValue({ id: 's1' });
    await expect(invoke(IpcChannel.WalkthroughDraftComment, 's1')).resolves.toEqual(reason);
    expect(state.fn.draftWalkthroughComment).not.toHaveBeenCalled();
  });

  it('PR に載せる下見: セッションのフォルダで、前に載せた先と、gh で PR を調べる・書く関数を渡して作る', async () => {
    await boot();
    const walkthrough = { id: 'w1', title: '支払いの流れ' };
    manager().summary.mockReturnValue({ id: '5' });
    the('WalkthroughControl').get.mockReturnValue(walkthrough);
    const deps = { pullRequests: githubModule.pullRequestsOf, comment: githubModule.commentOnPullRequest };
    const result = await invoke(IpcChannel.WalkthroughDraftComment, 5);
    expect(state.fn.draftWalkthroughComment.mock.calls).toEqual([[cwdOf('5'), walkthrough, 'posted:w1', deps]]);
    expect(result).toEqual({ ok: true, call: 'draftWalkthroughComment', args: [cwdOf('5'), walkthrough, 'posted:w1', deps] });
    expect(manager().summary.mock.calls).toEqual([['5']]);
    expect(the('WalkthroughControl').get.mock.calls).toEqual([['5']]);
  });

  it('PR に載せる: ウォークスルーが無い・本文が文字でなければ断る。載せたら、載せた先を覚えて URL を返す', async () => {
    await boot();
    await expect(invoke(IpcChannel.WalkthroughPostComment, 's1', '本文', true)).rejects.toThrow('ウォークスルーがありません。');
    const walkthrough = { id: 'w1' };
    // 一覧から消えたセッションのものは、残っていても載せない
    the('WalkthroughControl').get.mockReturnValue(walkthrough);
    await expect(invoke(IpcChannel.WalkthroughPostComment, 's1', '本文', true)).rejects.toThrow('ウォークスルーがありません。');
    the('WalkthroughControl').get.mockReturnValue(null);
    manager().summary.mockReturnValue({ id: 's1' });
    await expect(invoke(IpcChannel.WalkthroughPostComment, 's1', '本文', true)).rejects.toThrow('ウォークスルーがありません。');
    the('WalkthroughControl').get.mockReturnValue(walkthrough);
    await expect(invoke(IpcChannel.WalkthroughPostComment, 's1', 42, true)).rejects.toThrow('本文がありません。');
    expect(state.fn.postWalkthroughComment).not.toHaveBeenCalled();

    const url = 'https://github.com/me/cafe/pull/12#issuecomment-1';
    await expect(invoke(IpcChannel.WalkthroughPostComment, 's1', '本文', undefined)).resolves.toBe(url);
    const deps = { pullRequests: githubModule.pullRequestsOf, comment: githubModule.commentOnPullRequest };
    // 添え書き（attribution）は、false のときだけ付けない
    await invoke(IpcChannel.WalkthroughPostComment, 's1', '本文 2', false);
    await invoke(IpcChannel.WalkthroughPostComment, 's1', '本文 3', 'no');
    expect(state.fn.postWalkthroughComment.mock.calls).toEqual([
      [cwdOf('s1'), walkthrough, '本文', true, deps],
      [cwdOf('s1'), walkthrough, '本文 2', false, deps],
      [cwdOf('s1'), walkthrough, '本文 3', true, deps],
    ]);
    expect(the('WalkthroughControl').markPosted.mock.calls[0]).toEqual(['w1', url]);
  });

  it('PR に載せられなかったら、載せた先は覚えない', async () => {
    await boot();
    manager().summary.mockReturnValue({ id: 's1' });
    the('WalkthroughControl').get.mockReturnValue({ id: 'w1' });
    state.fn.postWalkthroughComment.mockRejectedValueOnce(new Error('gh: 権限がありません'));
    await expect(invoke(IpcChannel.WalkthroughPostComment, 's1', '本文', true)).rejects.toThrow('gh: 権限がありません');
    expect(the('WalkthroughControl').markPosted).not.toHaveBeenCalled();
  });
});

describe('通知・モデル・翻訳', () => {
  const savedSettings = () => JSON.parse(readFileSync(join(state.userData, 'settings.json'), 'utf8')) as Record<string, unknown>;

  it('通知の設定は、true のときだけオンにして保存する', async () => {
    await boot();
    await expect(invoke(IpcChannel.NotificationsGet)).resolves.toBe(true);
    await invoke(IpcChannel.NotificationsSet, false);
    await expect(invoke(IpcChannel.NotificationsGet)).resolves.toBe(false);
    expect(savedSettings().notifications).toBe(false);
    await invoke(IpcChannel.NotificationsSet, 'yes');
    await expect(invoke(IpcChannel.NotificationsGet)).resolves.toBe(false);
    await invoke(IpcChannel.NotificationsSet, true);
    await expect(invoke(IpcChannel.NotificationsGet)).resolves.toBe(true);
    expect(savedSettings().notifications).toBe(true);
  });

  it('報告の無い完了も通知するかの設定は、true のときだけオンにして保存し、メニューバーのチェックも合わせる（スマホからも変えられる）', async () => {
    await boot();
    await expect(invoke(IpcChannel.NotificationsPlainGet)).resolves.toBe(true);
    await invoke(IpcChannel.NotificationsPlainSet, false);
    await expect(invoke(IpcChannel.NotificationsPlainGet)).resolves.toBe(false);
    expect(savedSettings().plainNotices).toBe(false);
    expect(menuItem('plainNotices').checked).toBe(false);
    await invoke(IpcChannel.NotificationsPlainSet, 'yes');
    await expect(invoke(IpcChannel.NotificationsPlainGet)).resolves.toBe(false);
    await invokeRemote(DEFAULT_PROFILE_ID, IpcChannel.NotificationsPlainSet, true);
    await expect(invoke(IpcChannel.NotificationsPlainGet)).resolves.toBe(true);
    expect(menuItem('plainNotices').checked).toBe(true);
    // メニューバーで変えても保存する
    menuItem('plainNotices').checked = false;
    menuItem('plainNotices').click?.(menuItem('plainNotices'));
    expect(savedSettings().plainNotices).toBe(false);
  });

  it('Claude に送る文は、アプリ全体の設定に、画面が送った欄だけを今の保存の値に重ねて保存する（null・空は既定に戻す。既定の文と同じ欄・知らない欄は持たない）。予約と最適化圧縮は、送るたびにそれを読む', async () => {
    await boot();
    await expect(invoke(IpcChannel.PromptsGet)).resolves.toEqual({});
    const usageResume = '枠が戻りました。報告して待ってください。';
    await expect(invoke(IpcChannel.PromptsUpdate, { usageResume, handoff: defaultPrompt('handoff'), resume: '  ', other: '知らない欄' })).resolves.toEqual({ usageResume });
    await expect(invoke(IpcChannel.PromptsGet)).resolves.toEqual({ usageResume });
    expect(savedSettings().prompts).toEqual({ usageResume });
    const prompts = (argsOf('UsageLimitResume')[0] as { prompts: () => unknown }).prompts;
    expect(prompts()).toEqual({ usageResume });
    // 別の窓で、別の欄だけを変えた。先に変えた欄は残る
    await expect(invoke(IpcChannel.PromptsUpdate, { resume: '報告して待って' })).resolves.toEqual({ usageResume, resume: '報告して待って' });
    // 既定に戻す（null）。送っていない欄は残る
    await expect(invoke(IpcChannel.PromptsUpdate, { usageResume: null })).resolves.toEqual({ resume: '報告して待って' });
    expect(prompts()).toEqual({ resume: '報告して待って' });
    // 形の違う値は、何も変えない
    await expect(invoke(IpcChannel.PromptsUpdate, '壊れた値')).resolves.toEqual({ resume: '報告して待って' });
    await expect(invoke(IpcChannel.PromptsUpdate, { resume: 3 })).resolves.toEqual({ resume: '報告して待って' });
  });

  it('モデルの一覧。読めなければ null', async () => {
    await boot();
    await expect(invoke(IpcChannel.ModelsGet)).resolves.toEqual({ models: ['opus'] });
    state.fn.readModelCatalog.mockRejectedValueOnce(new Error('壊れています'));
    await expect(invoke(IpcChannel.ModelsGet)).resolves.toBeNull();
  });

  it('モデルの一覧を読み直す。控えが無い・読めないときは、理由を返す', async () => {
    await boot();
    await expect(invoke(IpcChannel.ModelsRefresh)).resolves.toEqual({ catalog: { models: ['opus'] } });
    state.fn.readModelCatalog.mockResolvedValueOnce(null);
    await expect(invoke(IpcChannel.ModelsRefresh)).resolves.toEqual({ error: 'Claude Code のモデル一覧の控え（~/.claude/cache/model-catalog）がありません' });
    state.fn.readModelCatalog.mockRejectedValueOnce(new Error('壊れています'));
    await expect(invoke(IpcChannel.ModelsRefresh)).resolves.toEqual({ error: '壊れています' });
    state.fn.readModelCatalog.mockRejectedValueOnce('EIO');
    await expect(invoke(IpcChannel.ModelsRefresh)).resolves.toEqual({ error: 'EIO' });
  });

  it('翻訳が使えるのは、補助プログラムがあり、macOS 15 以降のとき（開発中は build/native のもの）', async () => {
    await boot();
    const helper = join(state.appPath, 'build/native/tanacode-translate');
    expect(argsOf('Translator')).toEqual([helper]);
    await expect(invoke(IpcChannel.TranslateAvailable)).resolves.toBe(false);
    await boot({
      before: (s) => {
        mkdirSync(join(s.appPath, 'build/native'), { recursive: true });
        writeFileSync(join(s.appPath, 'build/native/tanacode-translate'), '');
      },
    });
    await expect(invoke(IpcChannel.TranslateAvailable)).resolves.toBe(true);
    setSystemVersion('14.7.2');
    await expect(invoke(IpcChannel.TranslateAvailable)).resolves.toBe(false);
  });

  it('パッケージしたアプリでは、Resources の補助プログラムを使う', async () => {
    await boot({ packaged: true, before: (s) => writeFileSync(join(s.resources, 'tanacode-translate'), '') });
    expect(argsOf('Translator')).toEqual([join(state.resources, 'tanacode-translate')]);
    await expect(invoke(IpcChannel.TranslateAvailable)).resolves.toBe(true);
  });

  it('訳す文字の形が違えば、補助プログラムを呼ばずに断る', async () => {
    await boot();
    await expect(invoke(IpcChannel.TranslateRun, 'こんにちは')).rejects.toThrow('訳す文字の形が違います');
    await expect(invoke(IpcChannel.TranslateRun, ['a', 1])).rejects.toThrow('訳す文字の形が違います');
    expect(the('Translator').translate).not.toHaveBeenCalled();
  });

  it('翻訳のデータを入れる「言語と地域」の設定を開く', async () => {
    await boot();
    await invoke(IpcChannel.TranslateOpenSettings);
    expect(state.shell.openExternal.mock.calls).toEqual([[LANGUAGE_SETTINGS_URL]]);
  });

  it('設定ファイルを選ぶダイアログは、~/.claude から始めて、隠しファイルも見せる。キャンセルなら null', async () => {
    await boot();
    const options = {
      title: '設定ファイルを選択',
      defaultPath: join(homedir(), '.claude'),
      properties: ['openFile', 'showHiddenFiles'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    await expect(invoke(IpcChannel.SettingsFilesPick)).resolves.toBeNull();
    expect(state.dialog.showOpenDialog.mock.calls).toEqual([[mainWindow(), options]]);
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/Users/me/.claude/work.json'] });
    await expect(invoke(IpcChannel.SettingsFilesPick)).resolves.toBe('/Users/me/.claude/work.json');
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [] });
    await expect(invoke(IpcChannel.SettingsFilesPick)).resolves.toBeNull();
    // キャンセルしたら、パスが返ってきても使わない
    state.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: ['/Users/me/.claude/work.json'] });
    await expect(invoke(IpcChannel.SettingsFilesPick)).resolves.toBeNull();
  });
});

describe('アプリ内ブラウザ', () => {
  it('ふだんのブラウザで開くのは、http(s) のページだけ', async () => {
    await boot();
    for (const url of ['https://example.test/a', 'HTTP://LOCALHOST:3000/', 'file:///etc/passwd', 'javascript:alert(1)', ' https://example.test', 42]) {
      await invoke(IpcChannel.BrowserOpenExternal, url);
    }
    expect(state.shell.openExternal.mock.calls).toEqual([['https://example.test/a'], ['HTTP://LOCALHOST:3000/']]);
  });

  it('Claude に許す先は、書き方をそろえ、重なりを除いて保存する。空・文字でないものは除く', async () => {
    await boot();
    await expect(invoke(IpcChannel.BrowserHostsGet)).resolves.toEqual([]);
    const saved = ['example.test', '*.dev.test', '192.168.0.10'];
    await expect(invoke(IpcChannel.BrowserHostsSet, [' Example.TEST ', '*.dev.test', 'example.test', '', '  ', 3, '192.168.0.10'])).resolves.toEqual(saved);
    await expect(invoke(IpcChannel.BrowserHostsGet)).resolves.toEqual(saved);
    expect(JSON.parse(readFileSync(join(state.userData, 'settings.json'), 'utf8')).browserHosts).toEqual(saved);
    await expect(invoke(IpcChannel.BrowserHostsSet, 'example.test')).resolves.toEqual([]);
    await expect(invoke(IpcChannel.BrowserHostsGet)).resolves.toEqual([]);
  });

  it('書き方の違うものがあれば、保存せずに断る', async () => {
    await boot();
    await invoke(IpcChannel.BrowserHostsSet, ['ok.test']);
    await expect(invoke(IpcChannel.BrowserHostsSet, ['good.test', '*', 'a b'])).rejects.toThrow(
      '書き方が違います: *、a b（例: example.test・*.example.test・192.168.0.10）',
    );
    await expect(invoke(IpcChannel.BrowserHostsGet)).resolves.toEqual(['ok.test']);
  });

  it('サイトごとの 1Password のリンクは、サイトの書き方をそろえて保存する。一覧でなければ空にする', async () => {
    await boot();
    const link = 'https://start.1password.com/open/i?a=ABCDEFGHIJKLMNOPQRSTUVWXYZ&v=abcdefghijklmnopqrstuvwxyz&i=zyxwvutsrqponmlkjihgfedcba';
    await expect(invoke(IpcChannel.BrowserCredentialLinksGet)).resolves.toEqual([]);
    await expect(invoke(IpcChannel.BrowserCredentialLinksSet, [{ site: 'https://Example.test/login', link }])).resolves.toEqual([{ site: 'example.test', link }]);
    expect(JSON.parse(readFileSync(join(state.userData, 'settings.json'), 'utf8')).credentialLinks).toEqual([{ site: 'example.test', link }]);
    await expect(invoke(IpcChannel.BrowserCredentialLinksSet, 'nope')).resolves.toEqual([]);
  });

  it('サイトごとの 1Password のリンクに、書き方の違うサイト・リンクでないものがあれば、保存せずに断る', async () => {
    await boot();
    const link = 'https://start.1password.com/open/i?a=ABCDEFGHIJKLMNOPQRSTUVWXYZ&v=abcdefghijklmnopqrstuvwxyz&i=zyxwvutsrqponmlkjihgfedcba';
    await invoke(IpcChannel.BrowserCredentialLinksSet, [{ site: 'ok.test', link }]);
    await expect(invoke(IpcChannel.BrowserCredentialLinksSet, [{ site: 'a b', link }])).rejects.toThrow('サイトの書き方が違います: a b');
    await expect(invoke(IpcChannel.BrowserCredentialLinksSet, [null])).rejects.toThrow('サイトの書き方が違います: ');
    await expect(invoke(IpcChannel.BrowserCredentialLinksSet, [{ site: 'ok.test', link: 'https://example.test/' }])).rejects.toThrow('1Password のアイテムのリンクではありません: https://example.test/');
    await expect(invoke(IpcChannel.BrowserCredentialLinksSet, [{ site: 'ok.test' }])).rejects.toThrow('1Password のアイテムのリンクではありません: ');
    await expect(invoke(IpcChannel.BrowserCredentialLinksGet)).resolves.toEqual([{ site: 'ok.test', link }]);
  });
});

describe('Git の操作', () => {
  it.each([
    [{ kind: 'stage', paths: ['a.ts', 'b.ts'] }, 'stage', [['a.ts', 'b.ts']]],
    [{ kind: 'unstage', paths: ['a.ts'] }, 'unstage', [['a.ts']]],
    [{ kind: 'discard', paths: ['c.ts'] }, 'discard', [['c.ts']]],
    [{ kind: 'commit', message: '直す', amend: true }, 'commit', ['直す', true]],
    [{ kind: 'push' }, 'push', []],
    [{ kind: 'pull' }, 'pull', []],
    [{ kind: 'fetch' }, 'fetch', []],
    [{ kind: 'checkout', branch: 'feature/x', mode: 'remote' }, 'checkout', ['feature/x', 'remote']],
    [{ kind: 'switch-default' }, 'switchToLatestDefault', []],
  ])('%j は、セッションのフォルダのソース管理の %s を呼ぶ。終わったら null', async (action, method, args) => {
    await boot();
    await expect(invoke(IpcChannel.GitRun, 's1', action)).resolves.toBeNull();
    expect(argsOf('SourceControl')).toEqual([cwdOf('s1')]);
    const scm = the('SourceControl');
    expect(scm[method].mock.calls).toEqual([args]);
    // ほかの操作は呼ばない
    const others = Object.entries(scm).filter(([name, fn]) => name !== method && fn.mock.calls.length > 0);
    expect(others).toEqual([]);
  });

  it('失敗したら、エラーの文を返す（Error でないものは文字にして）。知らない操作は何もしない', async () => {
    await boot();
    state.failingCwds.set(cwdOf('bad'), undefined);
    await expect(invoke(IpcChannel.GitRun, 'bad', { kind: 'push' })).resolves.toBe('EACCES: scm.push');
    state.failingCwds.set(cwdOf('odd'), 'rejected');
    await expect(invoke(IpcChannel.GitRun, 'odd', { kind: 'fetch' })).resolves.toBe('rejected');
    await expect(invoke(IpcChannel.GitRun, 's1', { kind: 'rebase' })).resolves.toBeNull();
    const scm = the('SourceControl');
    expect(Object.values(scm).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });
});

describe('貼り付け・ドロップした画像', () => {
  it('userData の attachments に、重ならない名前で保存してパスを返す。名前のフォルダと記号は除く', async () => {
    await boot();
    const dir = join(state.userData, 'attachments');
    const data = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const first = (await invoke(IpcChannel.AttachmentSave, '../../etc/スクリーンショット 1.png', data)) as string;
    expect(first.startsWith(`${dir}/`)).toBe(true);
    expect(first.slice(dir.length + 1)).toMatch(/^[0-9a-f]{8}-_{10}1\.png$/);
    expect([...readFileSync(first)]).toEqual([...data]);
    const second = (await invoke(IpcChannel.AttachmentSave, '../../etc/スクリーンショット 1.png', data)) as string;
    expect(second).not.toBe(first);
    const unnamed = (await invoke(IpcChannel.AttachmentSave, '', data)) as string;
    expect(unnamed.slice(dir.length + 1)).toMatch(/^[0-9a-f]{8}-image\.png$/);
    expect(readdirSync(dir)).toHaveLength(3);
    expect(existsSync(join(state.root, 'etc'))).toBe(false);
  });
});

describe('不具合（いまのコードで落ちる）', () => {
  // 書き出しのファイル名は、先頭の . を除いて隠しファイルにしない（saveExport）。ところが、. を除いてから前後の空白を除くので、
  // 先頭が空白・制御文字（空白に置き換える）のあとに . が来ると、. が先頭に残って隠しファイルの名前になる。
  // ふだんは画面（exportFileName）が先に空白を詰めて trim するので起きない。main の守りの穴（実害は小さい）
  it.each([' .zshrc', '\x01.env'])('名前（%j）の先頭が空白・制御文字でも、隠しファイル（. で始まる名前）にしない', async (name) => {
    await boot();
    await invoke(IpcChannel.SessionsExportSave, '<html></html>', name);
    const { defaultPath } = state.dialog.showSaveDialog.mock.calls[0][1] as { defaultPath: string };
    expect(defaultPath.slice(state.downloads.length + 1).startsWith('.')).toBe(false);
  });
});
