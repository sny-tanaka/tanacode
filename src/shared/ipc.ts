import type { ChatEvent, PartialBlock } from './chat';
import type { Activity, PermissionMode } from './screen';
import type { SessionState } from './session-tools';
import type { PendingPermission, PendingQuestion, PermissionReply, QuestionReply } from './questions';
import type { ElicitationReply, PendingElicitation } from './elicitation';
import type { SubagentRun } from './subagent';
import type { SessionKnowledge } from './knowledge';
import type { SessionContext } from './context';
import type { ModelCatalog, SessionModel } from './models';
import type { SettingsFile } from './settings-file';
import type { CredentialLink } from './credential-links';
import type { Shortcut } from './shortcuts';
import type { StatusLineInfo } from './statusline';
import type { SystemStats } from './system';
import type { UsageLimits } from './usage';
import type { ClaudeAccount } from './account';
import type { NewProfile, ProfileInfo, ProfilesState } from './profile';
import type { AgentLogRef, BashTask, TaskRef } from './task';
import type { AppUpdate } from './app-update';
import type { WorkflowRun } from './workflow';
import type { TranslateResult } from './translate';
import type { ScheduledMessage } from './scheduled';
import type { Checklist, ChecklistCopyRequest, ChecklistOp, ChecklistsChanged, ChecklistUnread, SessionChecklists } from './checklist';
import type { CompactStatus } from './optimized-compact';
import type { SessionWalkthrough, WalkthroughShown } from './walkthrough';
import type { WalkthroughCommentDraft } from './walkthrough-comment';
import type { Language } from './i18n';
import type { CustomPrompts, PromptChanges } from './prompts';
import type { McpEnabled, ToolPermission } from './tool-permissions';
import type { McpToolGroup } from './mcp-tools';
import type { RemoteConnection, RemoteDevicesState, RemoteSettingsInput, RemoteSettingsState } from './remote-settings';
import type { SessionMcp } from './mcp-status';
import type { SharedPrefChange, SharedPrefKey, SharedPrefs } from './prefs';
import type { NetworkPresetName } from './browser-tools';

export const IpcChannel = {
  SessionsList: 'sessions:list',
  SessionsChanged: 'sessions:changed',
  SessionsCreate: 'sessions:create',
  SessionsCreateFailed: 'sessions:create-failed',
  SessionsOpen: 'sessions:open',
  SessionsArchive: 'sessions:archive',
  SessionsUnarchive: 'sessions:unarchive',
  SessionsFocus: 'sessions:focus',
  SessionsSnapshot: 'sessions:snapshot',
  SessionsSelect: 'sessions:select',
  SessionsSubmit: 'sessions:submit',
  SessionsInterrupt: 'sessions:interrupt',
  SessionsDismissSuggestion: 'sessions:dismiss-suggestion',
  // 時刻を指定して送信（予約）。一覧・変わった（main → 画面）・予約する・時刻を変える・今すぐ送る・取り消す
  ScheduledList: 'scheduled:list',
  ScheduledChanged: 'scheduled:changed',
  ScheduledAdd: 'scheduled:add',
  ScheduledReschedule: 'scheduled:reschedule',
  ScheduledEdit: 'scheduled:edit',
  ScheduledSendNow: 'scheduled:send-now',
  ScheduledCancel: 'scheduled:cancel',
  // メニュー（⌘N）から。新規セッションの画面を開かせる
  SessionsNew: 'sessions:new',
  FolderPick: 'folders:pick',
  FolderInfo: 'folders:info',
  FolderParentInstructions: 'folders:parent-instructions',
  FolderFiles: 'folders:files',
  FolderCommands: 'folders:commands',
  FolderOpen: 'folders:open',
  FolderClose: 'folders:close',
  SettingsFilesList: 'settings-files:list',
  SettingsFilesPick: 'settings-files:pick',
  SettingsFilesAdd: 'settings-files:add',
  SettingsFilesRename: 'settings-files:rename',
  SettingsFilesRemove: 'settings-files:remove',
  SettingsFilesChanged: 'settings-files:changed',
  SessionsConfigure: 'sessions:configure',
  SessionsModels: 'sessions:models',
  SessionsRestart: 'sessions:restart',
  SessionsParentInstructions: 'sessions:parent-instructions',
  SessionsBecomeParent: 'sessions:become-parent',
  SessionsSetRemoteControl: 'sessions:set-remote-control',
  SessionsSetTerminalMode: 'sessions:set-terminal-mode',
  SessionsSetAutoCompact: 'sessions:set-auto-compact',
  SessionsSetAway: 'sessions:set-away',
  RemoteControlAvailable: 'remote-control:available',
  SessionsRename: 'sessions:rename',
  SessionsRemove: 'sessions:remove',
  SessionsWorktreeLeftovers: 'sessions:worktree-leftovers',
  SessionsWorktreeCleanup: 'sessions:worktree-cleanup',
  SessionsDeleteBackup: 'sessions:delete-backup',
  SessionsRemoveLeftWorktree: 'sessions:remove-left-worktree',
  SessionsHistory: 'sessions:history',
  // 作業の書き出し。材料（会話ログ）を読む・保存のダイアログで保存する・保存したファイルを Finder で見せる
  SessionsExportSource: 'sessions:export-source',
  SessionsExportSave: 'sessions:export-save',
  SessionsExportReveal: 'sessions:export-reveal',
  ChatImage: 'chat:image',
  SessionsDiscover: 'sessions:discover',
  SessionsImport: 'sessions:import',
  // 作業中の進み具合（考えている・書いている・経過時間）。今のもの・変わった（main → 画面）
  SessionsProgressGet: 'sessions:progress-get',
  SessionsProgress: 'sessions:progress',
  QuestionGet: 'question:get',
  QuestionReply: 'question:reply',
  QuestionChanged: 'question:changed',
  // 答えを待っている、質問でない要求（許可の確認・プランの承認）。今のもの・答える・変わった（main → 画面）
  PermissionGet: 'permission:get',
  PermissionReply: 'permission:reply',
  PermissionChanged: 'permission:changed',
  // MCP サーバーから人への質問（elicitation）。今のもの・答える・変わった（main → 画面）
  ElicitationGet: 'elicitation:get',
  ElicitationReply: 'elicitation:reply',
  ElicitationChanged: 'elicitation:changed',
  WorkflowsGet: 'workflows:get',
  WorkflowsChanged: 'workflows:changed',
  SubagentsGet: 'subagents:get',
  ScreenSetMode: 'screen:set-mode',
  ScreenRewind: 'screen:rewind',
  ScreenRewindPreview: 'screen:rewind-preview',
  ListFiles: 'fs:list-files',
  WriteFile: 'fs:write-file',
  Search: 'fs:search',
  GitState: 'git:state',
  GitBranches: 'git:branches',
  GitRun: 'git:run',
  GitDiffSides: 'git:diff-sides',
  GitBranchDiffSides: 'git:branch-diff-sides',
  GitBaseline: 'git:baseline',
  GitLastMessage: 'git:last-message',
  CommandsList: 'commands:list',
  AttachmentSave: 'attachments:save',
  SubagentsChanged: 'subagents:changed',
  ChatEvents: 'chat:events',
  PtyWrite: 'pty:write',
  PtyResize: 'pty:resize',
  PtyResetSize: 'pty:reset-size',
  PtyData: 'pty:data',
  PtySnapshot: 'pty:snapshot',
  PtyResized: 'pty:resized',
  ShellCreate: 'shell:create',
  ShellAttach: 'shell:attach',
  ShellWrite: 'shell:write',
  ShellResize: 'shell:resize',
  ShellKill: 'shell:kill',
  ShellData: 'shell:data',
  ShellResized: 'shell:resized',
  ShellExit: 'shell:exit',
  ShellOpened: 'shell:opened',
  ShellReveal: 'shell:reveal',
  WorkspaceInfo: 'workspace:info',
  WorkspaceAddFolder: 'workspace:add-folder',
  WorkspaceAddRecentFolder: 'workspace:add-recent-folder',
  WorkspaceRemoveFolder: 'workspace:remove-folder',
  WorkspaceKeepReadFolder: 'workspace:keep-read-folder',
  WorkspaceDismissRead: 'workspace:dismiss-read',
  WorkspaceClaudeSettings: 'workspace:claude-settings',
  ListDir: 'fs:list-dir',
  ReadFile: 'fs:read-file',
  ReadImage: 'fs:read-image',
  ResolveFiles: 'fs:resolve-files',
  RevealFile: 'fs:reveal-file',
  CreateEntry: 'fs:create-entry',
  RenameEntry: 'fs:rename-entry',
  TrashEntry: 'fs:trash-entry',
  FilesChanged: 'fs:changed',
  WatchOpenFiles: 'fs:watch-open-files',
  TasksBash: 'tasks:bash',
  TasksBashChanged: 'tasks:bash-changed',
  TasksAgentLog: 'tasks:agent-log',
  TasksStop: 'tasks:stop',
  KnowledgeGet: 'knowledge:get',
  ContextGet: 'context:get',
  McpStatusGet: 'mcp:status',
  CompactStart: 'compact:start',
  CompactGet: 'compact:get',
  CompactChanged: 'compact:changed',
  ModelsGet: 'models:get',
  ModelsRefresh: 'models:refresh',
  // チャットの思考・応答の翻訳（macOS 標準の翻訳）。使えるか・訳す・システム設定の「言語と地域」を開く
  TranslateAvailable: 'translate:available',
  TranslateRun: 'translate:run',
  TranslateOpenSettings: 'translate:open-settings',
  UsageGet: 'usage:get',
  UsageRefresh: 'usage:refresh',
  UsageChanged: 'usage:changed',
  AccountGet: 'account:get',
  ProfilesGet: 'profiles:get',
  ProfilesSwitch: 'profiles:switch',
  ProfilesAdd: 'profiles:add',
  ProfilesUpdate: 'profiles:update',
  ProfilesRemove: 'profiles:remove',
  ProfilesPickDir: 'profiles:pick-dir',
  ProfilesChanged: 'profiles:changed',
  // プロファイルをまたいで同じにする表示設定（shared/prefs.ts）
  PrefsSync: 'prefs:sync',
  PrefsSet: 'prefs:set',
  FocusLost: 'diagnostics:focus-lost',
  PrefsChanged: 'prefs:changed',
  NotificationsGet: 'notifications:get',
  NotificationsSet: 'notifications:set',
  NotificationsPlainGet: 'notifications:plain-get',
  NotificationsPlainSet: 'notifications:plain-set',
  // tanacode が人の代わりに Claude に送る文（利用者が変えた欄。shared/prompts.ts）。読む・変えた欄を保存の値に重ねる /
  // メニューの「Claude に送る文…」から。文のダイアログを開かせる（main → 画面）
  PromptsGet: 'prompts:get',
  PromptsUpdate: 'prompts:update',
  PromptsOpen: 'prompts:open',
  // MCP の設定（アプリ全体で 1 つ。shared/tool-permissions.ts）。入り・切りとツールごとの許可を読む・入り・切りを 1 つ変える・ツールの許可を 1 つ変える /
  // メニューの「MCP の設定…」から。MCP の設定のダイアログを開かせる
  McpSettingsGet: 'mcp-settings:get',
  McpEnabledSet: 'mcp-settings:set-enabled',
  ToolPermissionsSet: 'tool-permissions:set',
  ParentAskRulesSet: 'mcp-settings:set-parent-ask-rules',
  McpSettingsOpen: 'mcp-settings:open',
  // 遠隔操作（スマホから。Issue #464）の設定。メニューバーの「遠隔操作の設定…」で開くダイアログが読む・変える / ダイアログを開かせる
  RemoteSettingsGet: 'remote:settings-get',
  RemotePushKey: 'remote:push-key',
  RemotePushSubscribe: 'remote:push-subscribe',
  RemotePushUnsubscribe: 'remote:push-unsubscribe',
  RemoteVisible: 'remote:visible',
  RemoteSettingsSet: 'remote:settings-set',
  RemoteSettingsOpen: 'remote:settings-open',
  // 遠隔操作で登録した端末（同じダイアログ）。一覧を読む・登録を受け付ける・やめる・確認の数字で承認する・断る・取り消す・読めない一覧を消してやり直す / 一覧と受付が変わった
  RemoteDevicesGet: 'remote:devices-get',
  RemotePairingStart: 'remote:pairing-start',
  RemotePairingCancel: 'remote:pairing-cancel',
  RemotePairingApprove: 'remote:pairing-approve',
  RemotePairingReject: 'remote:pairing-reject',
  RemoteDeviceRemove: 'remote:device-remove',
  RemoteDevicesReset: 'remote:devices-reset',
  RemoteDevicesChanged: 'remote:devices-changed',
  // 遠隔でつながっている端末（Mac の上の帯）。一覧を読む・全部を切る（セッションも捨てる）/ 一覧が変わった
  RemoteConnectionsGet: 'remote:connections-get',
  RemoteDisconnectAll: 'remote:disconnect-all',
  RemoteConnectionsChanged: 'remote:connections-changed',
  ShortcutRun: 'shortcut:run',
  StatusLineGet: 'statusline:get',
  SystemStats: 'system:stats',
  ClaudeVersionGet: 'claude:version-get',
  ClaudeVersionChanged: 'claude:version-changed',
  ClaudeVerifiedGet: 'claude:verified-get',
  ClaudeVerifiedChanged: 'claude:verified-changed',
  AppUpdateGet: 'app-update:get',
  AppUpdateChanged: 'app-update:changed',
  AppUpdateInstall: 'app-update:install',
  AppUpdateCheck: 'app-update:check',
  AppUpdateChecked: 'app-update:checked',
  StatusLineChanged: 'statusline:changed',
  KnowledgeChanged: 'knowledge:changed',
  // アプリ内ブラウザを Claude が操作する（MCP）。main → 画面: 開く・操作中の様子・表示幅 / 画面 → main: webview を作った
  BrowserOpen: 'browser:open',
  BrowserActivity: 'browser:activity',
  BrowserViewport: 'browser:viewport',
  BrowserAttach: 'browser:attach',
  // タブ。main → 画面: 新しいタブで開く・選ぶ・閉じる / 画面 → main: 今のタブが変わった
  BrowserNewTab: 'browser:new-tab',
  BrowserSelectTab: 'browser:select-tab',
  BrowserCloseTab: 'browser:close-tab',
  BrowserActivate: 'browser:activate',
  // ページが開いたポップアップ（見えない別ウインドウで動かし、絵をアプリ内ブラウザのタブに映す）。main → 画面: 一覧が変わった・絵・カーソルの形 /
  // 画面 → main: 今の一覧（画面を作り直したとき用）・映す場所（映すのをやめたら null）・絵を描き終えた・人の操作
  BrowserPopups: 'browser:popups',
  BrowserPopupsGet: 'browser:popups-get',
  BrowserPopupFrame: 'browser:popup-frame',
  BrowserPopupCursor: 'browser:popup-cursor',
  BrowserPopupView: 'browser:popup-view',
  BrowserPopupFrameDone: 'browser:popup-frame-done',
  BrowserPopupInput: 'browser:popup-input',
  BrowserMirrorTabs: 'browser:mirror-tabs',
  BrowserMirrorStart: 'browser:mirror-start',
  BrowserMirrorStop: 'browser:mirror-stop',
  BrowserMirrorDone: 'browser:mirror-done',
  BrowserMirrorInput: 'browser:mirror-input',
  BrowserMirrorNavigate: 'browser:mirror-navigate',
  BrowserMirrorFrame: 'browser:mirror-frame',
  BrowserMirroring: 'browser:mirroring',
  // 画面 → main: ポップアップの実物の別ウインドウを出す（映しきれないものを、人が実物で操作するため）
  BrowserPopupReveal: 'browser:popup-reveal',
  // 画面 → main: 人がポップアップのタブを閉じた（別ウインドウを閉じる）
  BrowserPopupClose: 'browser:popup-close',
  // Claude が変えた画面の大きさ・遅くする設定。画面 → main: 人がツールバーで表示幅を選んだ（Claude が決めた大きさをやめる）/
  // main → 画面: タブを遅くしている様子 / 画面 → main: 人がツールバーで遅くするのをやめた
  BrowserViewportReset: 'browser:viewport-reset',
  BrowserThrottle: 'browser:throttle',
  BrowserThrottleClear: 'browser:throttle-clear',
  // 今のページを、ふだんのブラウザで開く
  BrowserOpenExternal: 'browser:open-external',
  BrowserHostsGet: 'browser:hosts-get',
  BrowserHostsSet: 'browser:hosts-set',
  BrowserCredentialLinksGet: 'browser:credential-links-get',
  BrowserCredentialLinksSet: 'browser:credential-links-set',
  // Claude がユーザーに操作を頼む（ask_user_to_act）。main → 画面: 頼んだ・終わった / 画面 → main: 今頼んでいるもの・返事 /
  // main → 画面: そのセッションのブラウザを開かせる（頼まれたときの通知をクリックした）
  BrowserAsk: 'browser:ask',
  BrowserAsksGet: 'browser:asks-get',
  BrowserAnswer: 'browser:answer',
  BrowserShow: 'browser:show',
  // ページが HTTP の認証（Basic など）を求めた。main → 画面: 入力欄を出す・消す / 画面 → main: 今出しているもの・人の入力
  BrowserLogin: 'browser:login',
  BrowserLoginsGet: 'browser:logins-get',
  BrowserLoginAnswer: 'browser:login-answer',
  BrowserRemember: 'browser:remember',
  BrowserRemembersGet: 'browser:remembers-get',
  BrowserRememberAnswer: 'browser:remember-answer',
  // チェックリスト。読む・書き換える・別のセッションへコピーする・変わった（main → 画面）・セッションごとの未読の数
  ChecklistGet: 'checklist:get',
  ChecklistApply: 'checklist:apply',
  ChecklistCopy: 'checklist:copy',
  ChecklistChanged: 'checklist:changed',
  ChecklistUnread: 'checklist:unread',
  // ウォークスルー。今のもの（画面を作り直したとき用）・人が見るステップを変えた（寄り道から戻る・閉じたものを開くも）・閉じた・変わった（main → 画面）
  WalkthroughGet: 'walkthrough:get',
  WalkthroughGo: 'walkthrough:go',
  WalkthroughClose: 'walkthrough:close',
  WalkthroughShown: 'walkthrough:shown',
  WalkthroughViewing: 'walkthrough:viewing',
  WalkthroughChanged: 'walkthrough:changed',
  // ウォークスルーを GitHub の PR にコメントとして載せる。下見（本文と投稿先。載せられなければ理由）・投稿
  WalkthroughDraftComment: 'walkthrough:draft-comment',
  WalkthroughPostComment: 'walkthrough:post-comment',
} as const;

// アプリ内ブラウザのページの中の位置と大きさ（CSS の px。見えている範囲の左上から）
export type BrowserRect = { x: number; y: number; width: number; height: number };

// Claude がアプリ内ブラウザを操作している様子。active: 「Claude が操作中」の帯を出す / label: 今の操作（終わったら null）/
// box: これから押す要素（枠を出す）/ touches: タッチしている指の位置（丸を出す。無ければ出さない）
export type BrowserActivity = { sessionId: string; active: boolean; label: string | null; box: BrowserRect | null; touches?: BrowserPoint[] };
// スマホの画面に映すタブ（ミラーリング。Issue #464）。active: Mac の画面で選んでいるタブ
export type BrowserMirrorTab = { tabId: string; url: string; title: string; active: boolean };
// 映し方。width・height: スマホの画面の画素の数（送る絵の大きさの上限）/ saver: 節約モード（枚数と画質を下げる）
export type BrowserMirrorOptions = { width: number; height: number; saver: boolean };
// 映した絵。data: JPEG の base64 / width・height: ページの CSS の大きさ。stopped: Mac の側の都合で止めた（タブが閉じた・DevTools を開いた など）
export type BrowserMirrorFrame = { data: string; width: number; height: number } | { stopped: true };
// スマホの操作。x・y は絵の中の位置（0〜1）。deltaX・deltaY は絵の大きさに対する割合
export type BrowserMirrorInput =
  | { type: 'tap'; x: number; y: number }
  | { type: 'scroll'; x: number; y: number; deltaX: number; deltaY: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: 'Enter' | 'Backspace' | 'Tab' | 'Escape' | 'ArrowLeft' | 'ArrowUp' | 'ArrowRight' | 'ArrowDown' };
// 映しているタブでの移動（url: http(s) だけ）
export type BrowserMirrorNavigation = { kind: 'back' | 'forward' | 'reload' } | { kind: 'open'; url: string };
// Mac の画面に、スマホが映しているタブを描かせ続けさせる知らせ（tabId が null なら、やめる）
export type BrowserMirroring = { sessionId: string; tabId: string; on: boolean };
export type BrowserPoint = { x: number; y: number };

// Claude が、まだブラウザを開いていないセッションでページを開いた
export type BrowserOpenRequest = { sessionId: string; url: string };

// 新しいタブで開く。ページが新しいウィンドウで開こうとした（target=_blank・window.open）か、Claude が新しいタブで開いた。
// background: 裏で開く（⌘ を押したままのクリック）/ openerTabId: 開いたページのタブ
export type BrowserNewTabRequest = { sessionId: string; url: string; background: boolean; openerTabId: string | null };

// セッションのタブ
export type BrowserTabRef = { sessionId: string; tabId: string };

// セッションのポップアップ（ページが開いた別ウインドウ。人には出さず、アプリ内ブラウザのタブに絵を映す）。タブの後ろに、開いた順に並ぶ。
// tabId: ポップアップのタブの ID（Claude の list_tabs と同じもの）/ openerTabId: 開いたタブ / url・title: 今のページ
export type BrowserPopupTab = { tabId: string; openerTabId: string; url: string; title: string };
export type BrowserPopupsChange = { sessionId: string; popups: BrowserPopupTab[] };

// ポップアップの絵。width・height: 画素の数 / scale: 1 CSS px あたりの画素の数 / data: 絵の画素（BGRA の順に 4 バイトずつ）
export type BrowserPopupFrame = { sessionId: string; tabId: string; width: number; height: number; scale: number; data: Uint8Array };
// ポップアップのカーソルの形（Electron の cursor-changed の type。pointer・text など）
export type BrowserPopupCursor = { sessionId: string; tabId: string; cursor: string };

// 映す場所。アプリの画面の中の位置と大きさ（CSS の px）。ポップアップの中身は、この大きさにする
export type BrowserPopupPlace = { x: number; y: number; width: number; height: number };

// 人がポップアップの絵の上でした操作。x・y: 絵の左上からの位置（CSS の px）/ modifiers: 押していた修飾キー /
// key: 押したキー（KeyboardEvent.key）/ text: 打った文字（日本語の変換で確定した文字も）/ command: 編集の操作（⌘C など。ページのメニューが無いので main が行う）
export type BrowserPopupModifier = 'shift' | 'control' | 'alt' | 'meta';
export type BrowserPopupInput =
  | { type: 'mouseDown' | 'mouseUp'; x: number; y: number; button: 'left' | 'middle' | 'right'; clickCount: number; modifiers: BrowserPopupModifier[] }
  | { type: 'mouseMove'; x: number; y: number; modifiers: BrowserPopupModifier[] }
  | { type: 'mouseLeave' }
  | { type: 'mouseWheel'; x: number; y: number; deltaX: number; deltaY: number; modifiers: BrowserPopupModifier[] }
  | { type: 'keyDown' | 'keyUp'; key: string; modifiers: BrowserPopupModifier[] }
  | { type: 'insertText'; text: string }
  | { type: 'edit'; command: 'copy' | 'cut' | 'paste' | 'selectAll' | 'undo' | 'redo' }
  | { type: 'focus' };

// Claude が表示幅を変えた（0 は全幅）。width だけなら、前からの表示幅の切り替え（全幅・スマホ・タブレット）。
// 機種の名前か数字で決めたときは custom があり、ツールバーにその大きさを出す。height: 高さ（CSS の px。0 は枠の高さいっぱい）/
// deviceScaleFactor: 画素密度（0 は画面のまま）/ device: 機種の名前（数字で決めたときは null）
export type BrowserViewportChange = {
  sessionId: string;
  width: number;
  custom?: { height: number; deviceScaleFactor: number; device: string | null };
};

// Claude がタブの CPU・通信を遅くしている様子（cpu: 何倍遅くするか。1 は遅くしていない / network: 通信の速さの名前。null は遅くしていない）
export type BrowserThrottleChange = { sessionId: string; tabId: string; cpu: number; network: NetworkPresetName | null };

// Claude がユーザーに頼んでいる操作（ask_user_to_act）。id: 頼むたびに変わる（返事をどの頼みへのものか見分ける）/ message: 頼む内容
// login: ログインを頼んでいるように見える（頼みの文・ページのパスワード欄から、控えめに決める）。帯に 1Password から入れられることの案内を添える
export type BrowserAsk = { id: string; message: string; login?: boolean };
// 頼んだ・終わった（ask が null）
export type BrowserAskChange = { sessionId: string; ask: BrowserAsk | null };
// ユーザーの返事。done: 「終わった」/ そうでなければ「できない」で、reason はその理由（書かなければ空）
export type BrowserAnswer = { done: boolean; reason: string };

// ページが求めた HTTP の認証（Basic など）の入力欄（browser-logins.ts）。id: 求めるたびに変わる / origin: 認証を求めた先（プロキシなら host:port）/
// realm: サイトが書いた説明（サイトが自由に書ける）/ proxy: プロキシの認証 / insecure: 暗号化されていない通信で送る（この Mac の外の http）/
// retry: 直前に入れたものが通らなかった / popup: タブから開いた別ウインドウのページが求めた
export type BrowserLogin = { id: string; origin: string; realm: string; proxy: boolean; insecure: boolean; retry: boolean; popup: boolean };
// 入力欄を出した・消した（login が null）。タブごとに 1 つ
export type BrowserLoginChange = { sessionId: string; tabId: string; login: BrowserLogin | null };
// 人の入力。null: 「キャンセル」
export type BrowserLoginAnswer = { username: string; password: string } | null;
// 1Password から入れたあと、そのサイトでは次からこのアイテムを使うかの問い（browser-credential-offers.ts）。site: 控えるサイト / title: 1Password のアイテムの名前
export type BrowserRememberOffer = { id: string; site: string; title: string };
// 聞いた・終わった（offer が null）
export type BrowserRememberChange = { sessionId: string; offer: BrowserRememberOffer | null };

export type SessionAttention = 'question' | 'permission' | 'browser' | null;

export type SessionSummary = {
  id: string;
  title: string | null;
  cwd: string;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  running: boolean;
  // 今の状態（main が 1 つだけ持つ。画面は、チャットの状態をここから決める。設計書 7 節）。一覧の外のセッションは null
  state: SessionState | null;
  // 動いている Claude Code の今の権限モード（init・status と、アプリが変えた結果。設計書 7 節）。動いていない・分からなければ null
  mode: PermissionMode | null;
  // ターミナルモード（動いている Claude Code が TUI で、人が画面で操作している。設計書 9 節）
  terminal?: boolean;
  // ターミナルモードで、TUI のターンの途中（会話ログと書くだけの Stop のフックで分かる）
  terminalWorking?: boolean;
  // Claude Code が予想した次の発言（prompt_suggestion）。チャット欄の上にボタンで出す。ターンの途中・ターミナルモード・消したあと・無いときは無し
  suggestion?: string;
  unread: boolean;
  // ユーザーの操作を待っているもの。question: AskUserQuestion / permission: ツール実行の許可・プランの承認 /
  // browser: アプリ内ブラウザでの操作の依頼（ask_user_to_act）/ null: 待っていない
  attention: SessionAttention;
  // 実行中のバックグラウンドタスク（サブエージェント・ワークフロー・Bash）の数
  backgroundTasks: number;
  model: string | null;
  effort: string | null;
  // 起動に重ねる、登録した設定ファイルの ID（SettingsFile.id）。null は標準の設定のまま
  settingsFile: string | null;
  // 起動時に --agent で渡すエージェント定義の名前（start_session の agent）。無いもの・null は役なし（Claude Code の既定）
  // tanacode のワークフロー（run_workflow）の agent() のために起動したセッションなら、その実行の ID（runId）。子を作れず、親に知らせない
  workflowRun?: string;
  agent?: string | null;
  // Remote Control を使うか（このセッションの指定。実際につながっているかは会話ログの bridge_status で分かる）
  remoteControl: boolean;
  // 最適化圧縮を自動で始めるか（このセッションの指定。チャットのヘッダーの「自動」のトグル）。無いものはオン
  autoCompact?: boolean;
  // 離席モード（チャットのヘッダーのスイッチ。子でないセッションだけ。@shared/away-mode）。無いものはオフ
  away?: boolean;
  // worktree で始めたセッション（cwd は worktree のフォルダ）。null はふつうのセッション
  worktree: SessionWorktree | null;
  // 親セッションの ID（親の Claude が start_session で起動した子セッション）。無ければ親のないセッション
  parentId?: string | null;
  // ワークスペースに追加したフォルダ（絶対パス。リンクは解いてある）。エクスプローラーで cwd の下に並べ、Claude Code にも --add-dir で渡す。
  // 無いもの・空は追加なし
  addedFolders?: string[];
  // Claude がフォルダの外で読んだ・書いたもの（絶対パス）。readFolders: git のリポジトリのいちばん上（エクスプローラーにツリーで並べる。
  // --add-dir には渡さない）/ readFiles: どのリポジトリにも入っていないファイル。無いもの・空は無し
  readFolders?: string[];
  readFiles?: string[];
  // チェックリストのファイルを読めず（権限が無い・新しいバージョンのアプリが書いた形など）、変更を保存しない。無いものは保存する
  checklistUnsaved?: boolean;
};

// worktree のセッション。name: worktree の名前（claude --worktree に渡したもの）/ branch: Claude Code が作ったブランチ /
// root: 元のフォルダ（リポジトリのいちばん上）/ preparing: 準備の途中（終わるまで最初の指示を送らない）/
// left: アーカイブ済みなのに、worktree のフォルダが残っている（worktree の片付けで消せる）
export type SessionWorktree = { name: string; branch: string; root: string; preparing: WorktreePreparing | null; left?: boolean };
// creating: Claude Code が worktree を作るのを待っている / restoring: 消した worktree を、残したブランチから作り直している /
// copying: node_modules を複製している / installing: パッケージマネージャーの install（npm install など）を実行している
export type WorktreePreparing = 'creating' | 'restoring' | 'copying' | 'installing';

// worktree を消す前に、残っているもの。数は件数
export type WorktreeLeftovers = {
  // worktree のフォルダがある
  exists: boolean;
  // 未コミットの変更（追跡しているファイル）と、未追跡のファイル
  uncommitted: number;
  untracked: number;
  // 中に、worktree を消すと失われるもの（未コミットの変更・未追跡のファイル・stash・手元にしか無いコミット）がある submodule の、
  // worktree からのパス（入れ子のもの・deinit したものも）。あれば worktree は消せない。調べられなければ null
  submodules: string[] | null;
  // worktree のブランチ。今使っているブランチ（子が git switch -c で作ったものなど）が先、起動したときのブランチ（worktree-<名前>）があと。
  // 同じなら 1 つ。起動したときのブランチは、手元に無ければ、今のブランチが分からないとき（detached HEAD・フォルダが無い）だけ並べる
  branches: WorktreeBranch[];
};

// 消すときに、ブランチを残す理由。localOnly: 手元にしか無いコミットがある（数えられないときも）/ trunk: デフォルトブランチや
// main・develop など（子が切り替えただけで、作ったブランチではない）/ checkedOut: ほかの worktree で使っている
export type WorktreeBranchKeep = 'localOnly' | 'trunk' | 'checkedOut';

// worktree のブランチの状態。launched: 起動したときのブランチ / current: worktree で今使っているブランチ / exists: 手元にある /
// unpushed: プッシュしていないコミット（上流が無ければ、どのリモートにも、ほかのブランチにも無いコミット）。PR のコミットは、マージのあとに
// リモートのブランチを消していても GitHub にあるので数えない。中身がデフォルトブランチに入っていれば（手元でのスカッシュマージ・
// cherry-pick など）0 で、contentIn にそのブランチの名前（そうでなければ null）/ pr: このブランチから作った PR / keep: 消すときに残す理由（null は消す）
export type WorktreeBranch = {
  name: string;
  launched: boolean;
  current: boolean;
  exists: boolean;
  unpushed: number;
  contentIn: string | null;
  pr: WorktreePr;
  keep: WorktreeBranchKeep | null;
};

// ブランチから作った PR（gh で調べる。PR がいくつかあれば、開いているもの → マージ済み → 閉じたものの順に、新しいもの）。
// none: PR が無い / unknown: 調べられない（gh が無い・ログインしていない・GitHub のリポジトリでないなど）/
// after: PR のあとに、手元で足したコミットの数（PR のコミットが手元に 1 つも無ければ null）
export type WorktreePr =
  | { state: 'open' | 'merged' | 'closed'; number: number; base: string; url: string; after: number | null }
  | { state: 'none' }
  | { state: 'unknown' };

// アーカイブ・一覧からの削除のときの指定。removeWorktree: worktree のセッションなら、worktree も消す
// stopSetup: worktree を残すときも、そのセッションのために動かしているシェル（worktree の依存の install など）を止める（起動中の子を end_session で終えるとき）
export type ArchiveOptions = { removeWorktree: boolean; stopSetup?: boolean };
// worktree を消した結果。backupRef: 未コミットの変更・未追跡のファイル・どのブランチにも無いコミット（detached HEAD）の控え（無ければ null）/
// branches: 手元にあった worktree のブランチと、消したか。消さなければ、その理由（keep。null は消そうとして失敗した）
export type WorktreeRemoval = { backupRef: string | null; branches: WorktreeRemovedBranch[] };
export type WorktreeRemovedBranch = { name: string; launched: boolean; current: boolean; deleted: boolean; keep: WorktreeBranchKeep | null };

// worktree の片付けの一覧。worktrees: アーカイブ済みのセッションの、残っている worktree のフォルダ /
// backups: worktree を消す前の控え（refs/tanacode/backup/*）。session: アーカイブから戻すと中身を戻すセッション（無ければ null）
export type WorktreeCleanup = {
  worktrees: { id: string; title: string; path: string; branch: string }[];
  backups: WorktreeBackup[];
};
// strays: 控えの親が、どのブランチ・タグ・リモートにも無いコミット（detached HEAD で作った控えなど。控えを消すと、そのコミットも失われる）
export type WorktreeBackup = { root: string; ref: string; date: number; subject: string; strays: boolean; session: { id: string; title: string } | null };

export type SearchOptions = { caseSensitive: boolean; regex: boolean };
// matchStart / matchLength は text（行の一部を抜き出したもの）の中での位置
export type SearchMatch = { line: number; column: number; text: string; matchStart: number; matchLength: number };
export type SearchResult = { files: { path: string; matches: SearchMatch[] }[]; truncated: boolean; error?: string };

// git status の 1 件。index / worktree は --porcelain の 2 文字（'?' は未追跡）
export type GitEntry = { path: string; from?: string; index: string; worktree: string };
export type GitState =
  | { isRepo: false }
  | {
      isRepo: true;
      branch: string | null;
      upstream: string | null;
      ahead: number;
      behind: number;
      empty: boolean;
      entries: GitEntry[];
      // 今のブランチの基点から作業ツリーまでの変更（基点が決まらなければ null）
      branchChanges: BranchChanges | null;
    };
// ブランチの差分の基点。branch: 分岐元のブランチとの分岐点 / upstream: main など基点のブランチにいるときの上流
export type BranchBase = { ref: string; mergeBase: string; kind: 'branch' | 'upstream' };
export type BranchChanges = { base: BranchBase; files: Record<string, FileChange> };
export type GitDiffSides = { original: string; modified: string };
// ソース管理パネルからの操作
export type GitAction =
  | { kind: 'stage' | 'unstage' | 'discard'; paths: string[] }
  | { kind: 'commit'; message: string; amend: boolean }
  | { kind: 'push' | 'pull' | 'fetch' }
  | { kind: 'checkout'; branch: string; mode: 'local' | 'remote' | 'create' }
  // リモートの最新を取り込み、デフォルトブランチに切り替えて最新にする
  | { kind: 'switch-default' };
// ブランチの切り替えの候補。defaultBranch: デフォルトブランチの名前（分からなければ null）
export type GitBranches = { local: string[]; remote: string[]; defaultBranch: string | null };

// / で始まる入力の補完候補
// source の skill は Claude Code が会話ログに書いたスキルの一覧から（組み込み・プラグインのスキルを含む）。aliases は別名
export type SlashCommand = { name: string; description: string; source: 'builtin' | 'project' | 'user' | 'skill'; aliases?: string[] };

export type SessionWorkflows = { sessionId: string; runs: WorkflowRun[] };
export type SessionSubagents = { sessionId: string; runs: SubagentRun[] };
export type SessionBashTasks = { sessionId: string; tasks: BashTask[] };
export type SessionKnowledgeChanged = { sessionId: string; knowledge: SessionKnowledge };
export type SessionStatusLine = { sessionId: string; info: StatusLineInfo };
// 作業の書き出しの材料。events: 会話ログ全体から作ったチャットのイベント（画像は画像置き場に入れ直してある）/
// branches: 作業したブランチ（会話ログの行に残ったもの。出てきた順）/ home: ホームフォルダ（~ に置き換えるため）
export type ExportSource = { events: ChatEvent[]; branches: string[]; home: string };
// アプリの外で作られた Claude Code の会話
export type DiscoveredSession = { claudeSessionId: string; cwd: string; title: string; updatedAt: number };

// settingsFile を変えると、モデルとエフォートは新しい設定ファイルの既定に戻る（設定によって選べるモデルが違うため）
export type SessionOptions = { model: string | null; effort: string | null; settingsFile: string | null };
// 新規セッションを始めるときの指定。どれも null なら Claude Code の既定値（ユーザー設定）
// worktree: claude --worktree で、新しい worktree に分けて始める
// addedFolders: 新規セッションの画面でワークスペースに追加したフォルダ（SessionSummary.addedFolders）。無いものは追加なし
// capMode: 起動のモードを、開き直すときの上限として残す（Claude が start_session で始めたセッション。子は親があれば残す）
// agent: --agent で渡すエージェント定義の名前（start_session の agent）。無いもの・null は役なし
// 発言の送り方。asParent: 新規セッションの画面の「親として始める」（最初の指示の前に、TANACODE_PARENT.md を付ける）
export type SubmitOptions = { asParent?: boolean };
// jsonSchema: 起動のときに --json-schema で渡す JSON Schema（tanacode のワークフローの agent() の schema。ターンの終わりの result に structured_output が入る）
export type NewSessionOptions = SessionOptions & {
  mode: PermissionMode | null;
  remoteControl: boolean;
  worktree: boolean;
  addedFolders?: string[];
  capMode?: boolean;
  agent?: string | null;
  jsonSchema?: Record<string, unknown> | null;
  // agentsOverride: --agents で渡すエージェント定義（agent の定義の tools に StructuredOutput を足したもの。workflow-runner/agent-definition.ts）
  agentsOverride?: Record<string, unknown> | null;
  workflowRun?: string | null;
};
// worktree で始めたセッションを、作れなかった（Claude Code が worktree を作らずに終わった）。id: 始めたときに返した id（セッションは、もう一覧に無い）/
// cwd: 始めようとしたフォルダ / error: 理由
export type SessionCreateFailed = { id: string; cwd: string; error: string };
// 巻き戻しの前の確かめ（rewind_files の dry_run）。files: コードを戻すと変わるファイル（コードを戻せないときは null。理由は codeError）/
// insertions・deletions: 戻すと変わる行の数
export type RewindPreview = { files: string[] | null; insertions: number; deletions: number; codeError: string | null };
// 巻き戻すもの。conversation: 会話（その発言の前まで）/ code: ファイル（その発言を送った時点に）
export type RewindChoice = { conversation: boolean; code: boolean };
// 巻き戻しの結果。prefillText: 戻した発言の文（入力欄に戻す）/ error: できなかった理由 /
// codeRewound: 失敗したときに、コードだけは戻した（会話とコードを戻すとき、コードを戻したあとで会話を断られた）
export type RewindOutcome = { ok: boolean; prefillText: string | null; error: string | null; codeRewound?: boolean };

export type SessionProgress = { sessionId: string; activity: Activity | null };
// 答えを待っている AskUserQuestion（いちばん前のもの。無ければ null）
export type SessionQuestion = { sessionId: string; question: PendingQuestion | null };
// 答えを待っている、質問でない要求（いちばん前のもの。無ければ null）
export type SessionPermission = { sessionId: string; permission: PendingPermission | null };
// 答えを待っている MCP サーバーの質問（いちばん前のもの。無ければ完了を待っている URL の形の質問。どちらも無ければ null）
export type SessionElicitation = { sessionId: string; elicitation: PendingElicitation | null };
// optionId の選択肢にカーソルを合わせて key を送る。text は自由記述の入力。
// none: 何も送らない（複数選択の自由記述は、打つだけでチェックが付く）

// seq はセッションごとのイベント通し番号。スナップショットとライブ配信の重複を除くのに使う
// live: 今まさに起きたこと。false は再開時に読み込んだ過去の会話
// partial: 書いている途中の応答の今の全部（変わったときだけ。events が空のこともある。通し番号には数えない）
export type ChatBatch = { sessionId: string; fromSeq: number; events: ChatEvent[]; live: boolean; partial?: PartialBlock[] };
// epoch: main のセッションの控えの印（作り直すと変わる）。delta: fromSeq から続きのイベントだけ（since を渡し、続きが残っていたとき）。
// 無ければ、今のチャットの全部
export type SessionSnapshot = { sessionId: string; epoch?: string; fromSeq: number; events: ChatEvent[]; partial?: PartialBlock[]; delta?: true };
// 画面が持っているチャットの、次の通し番号と、その控えの印（SessionSnapshot.epoch）
export type SnapshotSince = { seq: number; epoch: string };
export type PtyData = { sessionId: string; data: string };
// ターミナルモードの TUI の pty の大きさが変わった（Mac の画面が変えた。スマホの画面は、Mac の大きさのまま描くので、これに合わせる）
export type PtyResized = { sessionId: string; cols: number; rows: number };
// ターミナルモードの TUI の今の画面（screen は、cols・rows の大きさの xterm に書くと今の画面になる文字列）
export type PtySnapshot = { cols: number; rows: number; screen: string };
// ユーザーが開いたシェル（統合ターミナル）
export type ShellData = { id: string; data: string };
export type ShellExit = { id: string; exitCode: number };
// シェルの pty の大きさが変わった（Mac の画面が変えた。PtyResized と同じ）
export type ShellResized = { id: string; cols: number; rows: number };
// アプリが開いたターミナル。owner: セッションの id / task: コマンドのタブ（worktree の npm install など。終わってもタブを残す）。
// false は、Claude が人のターミナルに打つために開いたシェル（type_in_terminal の new_tab。人が開いたシェルと同じに扱う）。
// replay: 画面に出さずに動かしていたコマンドを、あとからタブに出したとき（失敗した・入力を待っているように見える・人が「ターミナルで見る」を
// 押した）の、それまでの画面（ShellSnapshot と同じ形。exitCode: 動いている間は null）
export type ShellOpened = { owner: string; id: string; name: string; task: boolean; replay?: ShellReplay };
export type ShellReplay = { exitCode: number | null; cols: number; rows: number; screen: string };
// 画面を読み込み直したとき（⌘R）に引き継ぐ、main が持っているターミナル（パネルのタブ）。task: コマンドのタブ / exitCode: 動いている間は null /
// screen: 今の画面を描き直すための文字列（さかのぼって読める行も含む）。cols・rows の大きさの xterm に書く
// チャットの入力欄から、人の操作でないのにフォーカスが外れた（renderer の chat/focusWatch.ts が調べて、main が focus.log に書く）。
// reason: 外れ方（focusout: ほかへ移った・外された / removed・disabled・hidden: 入力欄が消えた・押せなくなった・隠れたまま、キーが body に届いた）。
// to: 移った先の要素。lastPointer・lastKey: 直前に人が押したもの（msAgo: 外れる何 ms 前か）。composing: 日本語を変換している途中だったか。
// stack: 外した処理（focus()・blur() を呼んだもの。focusout のときだけ取れる）
export type FocusLostReport = {
  reason: 'focusout' | 'removed' | 'disabled' | 'hidden' | 'unknown';
  to: string;
  lastPointer: { msAgo: number; target: string } | null;
  lastKey: { msAgo: number; key: string; code: string; keyCode: number; isComposing: boolean; modifiers: string } | null;
  composing: boolean;
  input: { connected: boolean; disabled: boolean; readOnly: boolean; visible: boolean };
  visibility: string;
  stack: string | null;
};

export type ShellSnapshot = {
  owner: string;
  id: string;
  name: string;
  title: string | null;
  task: boolean;
  exitCode: number | null;
  cols: number;
  rows: number;
  screen: string;
};

export type WorkspaceInfo = { root: string; name: string; branch: string | null };
export type DirEntry = { name: string; path: string; isDir: boolean };
export type FileContent =
  | { kind: 'text'; text: string }
  | { kind: 'binary' }
  // 画像（PNG・JPEG など。SVG は文字なので text）。url は data URL（レンダラーはファイルを直接読めない）
  | { kind: 'image'; url: string }
  // PDF。data はファイルの中身（レンダラーが Blob にして、組み込みの PDF ビューアに渡す。data URL は CSP が通さない）
  | { kind: 'pdf'; data: Uint8Array<ArrayBuffer> }
  | { kind: 'too-large'; size: number };
// エディタの保存の結果。ok: false は、読んだあとにディスク側（Claude Code など）でも変わっていたので書かなかったもの。disk は今のディスクの内容
export type WriteResult = { ok: true } | { ok: false; disk: FileContent };
// paths は root からの相対パス
export type FilesChanged = { root: string; paths: string[] };

// Claude Code が読み込む設定ファイル。path: 絶対パス。scope: 管理者（managed-settings）/ 登録した設定ファイル（--settings）/
// プロジェクトの .claude/settings.local.json / .claude/settings.json / ユーザー（設定のフォルダ）の settings.json
export type ClaudeSettingsFile = { path: string; scope: 'managed' | 'registered' | 'local' | 'project' | 'user' };

// ブランチの基点から変わったファイル（差分の行数）。binary は行数を数えられないファイル
export type FileChange = { kind: 'added' | 'modified' | 'deleted'; added: number; removed: number; binary?: boolean };
// 基点での内容。exists: false は基点の後に作られたファイル
export type FileBaseline = { exists: boolean; text: string };

// ResolveFiles で一度に確かめるパスの数
export const RESOLVE_FILES_MAX = 200;

// 画面の言語を渡す起動の引数（webPreferences.additionalArguments）。画面は待たずに読めるので、起動が遅くならない
export const LANGUAGE_ARG = '--tanacode-language=';

export type TanacodeApi = {
  sessions: {
    list(): Promise<SessionSummary[]>;
    // cwd のフォルダで新しいセッションを始める。作ったセッションの id を返す。
    // worktree で始めるときも、Claude Code が worktree を作るのを待たずに返す（そのあいだは SessionWorktree.preparing が creating）。
    // 作れなかったら、セッションを一覧から消して onCreateFailed で知らせる
    create(cwd: string, options: NewSessionOptions): Promise<string>;
    open(id: string): Promise<void>;
    // worktree のセッションで removeWorktree を指定すると、Claude Code が終わるのを待ってから worktree も消す（消せなければ理由を添えて失敗する）
    archive(id: string, options?: ArchiveOptions): Promise<WorktreeRemoval | null>;
    unarchive(id: string): Promise<void>;
    // 表示中のセッション。通知の要否と未読の解除に使う
    focus(id: string | null): void;
    // since: 持っているものの続きだけでよいとき（SessionSnapshot の delta）
    // limit: 会話の最後の、この数ほどのイベントだけでよいとき（スマホの画面。chat-tail.ts）
    snapshot(id: string, since?: SnapshotSince, limit?: number): Promise<SessionSnapshot>;
    // 発言を送る（stream-json の user の行）。画像（attachments はパス）は image のブロックに入れる。
    // 同じセッションへの送信（親セッションからの指示を含む）は、送った順に届ける
    // pastes: 入力欄に貼り付けた長い文（札）。pasted_content で渡す（Claude Code が、打った文のあとに <pasted_content> の囲みに入れて足す）
    // options.asParent: 新規セッションの画面の「親として始める」。TANACODE_PARENT.md を付けて送る
    submit(id: string, text: string, attachments: string[], pastes?: string[], options?: SubmitOptions): Promise<void>;
    // 作業を中断する（interrupt の要求）
    interrupt(id: string): void;
    // 次の返信の候補（SessionSummary.suggestion）を消す。押して使った・使わずに入力し始めたとき
    dismissSuggestion(id: string): void;
    // チャットとターミナルモードを切り替える（今の Claude Code を止めて、もう片方で --resume する）。手が空いているときだけ。
    // stopTasks: 裏のタスクが止まることを人が確かめた。切り替えられなければ理由を添えて失敗する
    setTerminalMode(id: string, on: boolean, options?: { stopTasks?: boolean }): Promise<void>;
    // モデル・エフォート・設定ファイルを変える。起動中なら --resume で起動し直して反映する。設定ファイルを読めなければ理由を添えて失敗する
    configure(id: string, options: SessionOptions): Promise<void>;
    // 動いている Claude Code がその場で切り替えられるモデル（initialize の models）。起動の前・止まっているときは null
    models(id: string): Promise<SessionModel[] | null>;
    // Claude Code を起動し直して同じ会話を続ける（スキルや設定を読み込み直す）
    restart(id: string): Promise<void>;
    // 「親にする」で読ませる TANACODE_PARENT.md のパス。子のセッション・ファイルが無いときは null
    parentInstructions(id: string): Promise<string | null>;
    // 「親にする」: TANACODE_PARENT.md を Claude に読ませる（作業中なら順番待ち、ターミナルモードなら入力欄に貼る）。できなければ理由を添えて失敗する
    becomeParent(id: string): Promise<void>;
    // このセッションの Remote Control を切り替える。動いていればその場でつなぐ・切る。切り替えられなかったら理由を返す
    setRemoteControl(id: string, on: boolean): Promise<string | null>;
    // このセッションで、最適化圧縮を自動で始めるかを切り替える
    setAutoCompact(id: string, on: boolean): Promise<void>;
    // このセッション（子でないもの）の離席モードを切り替える
    setAway(id: string, on: boolean): Promise<void>;
    // Remote Control を使えるか（開発版では、TANACODE_REMOTE_CONTROL=1 で起動したときだけ使える）
    remoteControlAvailable(): Promise<boolean>;
    rename(id: string, title: string): Promise<void>;
    // 一覧から消す（会話ログは残る）。removeWorktree は archive と同じ
    remove(id: string, options?: ArchiveOptions): Promise<WorktreeRemoval | null>;
    // worktree を消す前に、残っているもの（worktree のセッションでなければ null）
    worktreeLeftovers(id: string): Promise<WorktreeLeftovers | null>;
    // worktree の片付けの一覧（アーカイブ済みのセッションの、残っている worktree と、控え）
    worktreeCleanup(): Promise<WorktreeCleanup>;
    // worktree を消す前の控え（refs/tanacode/backup/*）を消す
    deleteBackup(root: string, ref: string): Promise<void>;
    // アーカイブ済みのセッションの、残っている worktree を消す（子セッションには触らない）
    removeLeftWorktree(id: string): Promise<WorktreeRemoval>;
    // 再開せずに会話ログから作ったチャット（アーカイブ済みセッションの表示用）
    // limit は snapshot と同じ
    history(id: string, limit?: number): Promise<ChatEvent[]>;
    // 会話ログに埋め込まれた画像（イベントの images の鍵）。data URL。もう持っていなければ null
    image(key: string): Promise<string | null>;
    // 作業の書き出しの材料（会話ログを読み直す）
    exportSource(id: string): Promise<ExportSource>;
    // 書き出した HTML を、保存のダイアログで選んだ場所に保存する。保存したパスを返す（取りやめたら null）。どこにも送らない
    saveExport(html: string, fileName: string): Promise<string | null>;
    // 保存した書き出しのファイルを Finder で見せる（このアプリが保存したものだけ）
    revealExport(path: string): void;
    discover(): Promise<DiscoveredSession[]>;
    // 既存の会話を取り込み、再開する。作ったセッションの id を返す
    import(session: DiscoveredSession): Promise<string>;
    onChanged(listener: (sessions: SessionSummary[]) => void): () => void;
    onCreateFailed(listener: (failure: SessionCreateFailed) => void): () => void;
    onSelect(listener: (id: string) => void): () => void;
    onNew(listener: () => void): () => void;
    onChat(listener: (batch: ChatBatch) => void): () => void;
    // 作業中の進み具合（考えている・書いている・経過時間）。作業中でなければ null
    progress(sessionId: string): Promise<Activity | null>;
    onProgress(listener: (payload: SessionProgress) => void): () => void;
  };
  screen: {
    // 権限モードを切り替える（このセッションだけ。set_permission_mode）
    setMode(sessionId: string, mode: PermissionMode): Promise<boolean>;
    // messageId の発言の前まで巻き戻す前に、コードを戻すと変わるファイルを調べる。その発言に戻れなければ null
    rewindPreview(sessionId: string, messageId: string): Promise<RewindPreview | null>;
    // messageId の発言の前まで巻き戻す（会話・コード・両方）
    rewind(sessionId: string, messageId: string, choice: RewindChoice): Promise<RewindOutcome>;
  };
  // Claude Code が答えを待っている AskUserQuestion（質問のカード）
  question: {
    get(sessionId: string): Promise<PendingQuestion | null>;
    // 返事をする。その質問をもう待っていなければ（人がほかで答えた・Claude Code が終わった）false
    reply(sessionId: string, questionId: string, reply: QuestionReply): Promise<boolean>;
    onChanged(listener: (payload: SessionQuestion) => void): () => void;
  };
  // Claude Code が答えを待っている、質問でない要求（許可の確認・プランの承認のカード）
  permission: {
    get(sessionId: string): Promise<PendingPermission | null>;
    // 答える。その要求をもう待っていなければ（人がほかで答えた・Claude Code が取り下げた・終わった）false
    reply(sessionId: string, requestId: string, reply: PermissionReply): Promise<boolean>;
    onChanged(listener: (payload: SessionPermission) => void): () => void;
  };
  // MCP サーバーから人への質問（フォーム・URL のカード）
  elicitation: {
    get(sessionId: string): Promise<PendingElicitation | null>;
    // 答える。その質問をもう待っていなければ（ほかで答えた・Claude Code が取り下げた・終わった）か、形に合わない答えなら false
    reply(sessionId: string, elicitationId: string, reply: ElicitationReply): Promise<boolean>;
    onChanged(listener: (payload: SessionElicitation) => void): () => void;
  };
  workflows: {
    get(sessionId: string): Promise<WorkflowRun[]>;
    onChanged(listener: (payload: SessionWorkflows) => void): () => void;
  };
  subagents: {
    get(sessionId: string): Promise<SubagentRun[]>;
    onChanged(listener: (payload: SessionSubagents) => void): () => void;
  };
  // プランの利用枠（5 時間枠・週の枠）。セッションの応答のたびに statusLine から更新される
  usage: {
    get(): Promise<UsageLimits | null>;
    // Claude Code 自身の控え（/usage を開いたときのもの）の方が新しければ読み込む
    refresh(): Promise<void>;
    onChanged(listener: (usage: UsageLimits) => void): () => void;
  };
  // Claude Code に /login したアカウント（~/.claude.json から読む。ログインしていなければ null）
  account: {
    get(): Promise<ClaudeAccount | null>;
  };
  // プロファイル（Claude Code のアカウントごとの環境）。画面はプロファイルごとにあり、どれも「自分のプロファイル」から見た様子を受け取る
  profiles: {
    get(): Promise<ProfilesState>;
    // 見るプロファイルを変える（ウインドウの中の画面を切り替える）
    switch(id: string): Promise<void>;
    // 足して開く。Claude Code の設定のフォルダが無ければ作る
    add(profile: NewProfile): Promise<ProfileInfo>;
    update(id: string, patch: { name?: string; color?: string }): Promise<ProfileInfo>;
    // 登録から外す（Claude Code が動いているセッションがあれば断る）。設定のフォルダとデータは消さない
    remove(id: string): Promise<void>;
    // 既にある Claude Code の設定のフォルダを選ぶ（隠しフォルダも見せる）
    pickDir(): Promise<string | null>;
    onChanged(listener: (state: ProfilesState) => void): () => void;
  };
  // 時刻を指定して送信（予約）。main が保存し、時刻になったら Claude Code の手が空くのを待って送る。
  // アプリが閉じていた・Mac がスリープしていたなどで時刻を過ぎていたものは送らず、missed として残す
  scheduled: {
    list(): Promise<ScheduledMessage[]>;
    // sessionId のセッションに、at（ミリ秒の時刻）に送る予約をする。過去の時刻・送る内容が無いときは、理由を添えて失敗する
    // pastes: 入力欄に貼り付けた長い文（札）
    add(sessionId: string, text: string, attachments: string[], at: number, pastes?: string[]): Promise<void>;
    // 時刻を変える（送れなかったもの・時刻を過ぎていたものは、もう一度待つ）
    reschedule(id: string, at: number): Promise<void>;
    // 文を書き直す（画像と札はそのまま）。送っている途中・もう送ったもの・利用枠の再開の予約は、理由を添えて失敗する
    edit(id: string, text: string): Promise<void>;
    // 時刻を待たずに送る（手が空くのは待つ）
    sendNow(id: string): Promise<void>;
    // 取り消す。取り消した予約を返す（入力欄に戻すため。もう無ければ null）
    cancel(id: string): Promise<ScheduledMessage | null>;
    onChanged(listener: (messages: ScheduledMessage[]) => void): () => void;
  };
  // macOS の通知（作業の完了・確認待ち）を出すか。ウインドウ右上のベルで切り替える。アプリ側に保存し、Claude Code の設定は変えない
  notifications: {
    get(): Promise<boolean>;
    set(on: boolean): Promise<void>;
    // 報告（report_result）の無い完了の通知（「作業が完了しました」など）も出すか。Mac とスマホの通知の両方に効く。
    // Mac はメニューバー、スマホは引き出しで切り替える
    plain(): Promise<boolean>;
    setPlain(on: boolean): Promise<void>;
  };
  // tanacode が人の代わりに Claude に送る文のうち、利用者が変えた欄（アプリ全体で 1 つ。無い欄は既定の文）。
  // update: 変えた欄だけ（null は既定に戻す）を、今の保存の値に重ねて保存し、保存したもの（既定の文と同じ欄・空の欄は外す）を返す。
  // ダイアログで触っていない欄は送らないので、2 つの窓で開いて保存しても、片方の変更を消さない
  prompts: {
    get(): Promise<CustomPrompts>;
    update(changes: PromptChanges): Promise<CustomPrompts>;
    onOpen(listener: () => void): () => void;
  };
  // MCP の設定。enabled: MCP サーバーの入り・切り / permissions: 利用者が選んだツールの許可だけ（ツールの ID → ask・allow。無いツールは既定）/
  // problem: 起動したときに、確認の選択を Claude Code に効かせられなかった理由（人に見せる文。無ければ null）
  mcpSettings: {
    // parentAskRules: 子の確認のうち、人の設定の ask の規則が出させたものも、親の Claude に許させるか
    get(): Promise<{ enabled: McpEnabled; permissions: Record<string, ToolPermission>; parentAskRules: boolean; problem: string | null }>;
    setEnabled(server: McpToolGroup, on: boolean): Promise<McpEnabled>;
    setPermission(toolId: string, permission: ToolPermission): Promise<Record<string, ToolPermission>>;
    setParentAskRules(on: boolean): Promise<boolean>;
    onOpen(listener: () => void): () => void;
  };
  // 遠隔操作の設定（メニューバーから開くダイアログ。スマホからは呼べない）。settings: 今の設定と待ち受けの様子 /
  // setSettings: ポートと公開する URL を変える（形が違えば理由を添えて失敗する）/ onOpen: メニューバーから開かせる
  remote: {
    settings(): Promise<RemoteSettingsState>;
    setSettings(input: RemoteSettingsInput): Promise<RemoteSettingsState>;
    onOpen(listener: () => void): () => void;
    // 登録した端末。startPairing: 登録の受付を始める（待ち受けていなければ失敗する）/ approvePairing: スマホに出た確認の数字で承認する（違えば false）
    devices(): Promise<RemoteDevicesState>;
    startPairing(): Promise<RemoteDevicesState>;
    cancelPairing(): Promise<RemoteDevicesState>;
    // profileIds: この端末に許すプロファイル（今開いているものから選ぶ。1 つも無ければ承認しない）
    approvePairing(requestId: string, number: string, profileIds: string[]): Promise<boolean>;
    rejectPairing(requestId: string): Promise<RemoteDevicesState>;
    removeDevice(id: string): Promise<RemoteDevicesState>;
    // 読めなくなった（壊れた・古いものに戻された）登録の一覧を消して、空から始め直す
    resetDevices(): Promise<RemoteDevicesState>;
    onDevicesChanged(listener: (state: RemoteDevicesState) => void): () => void;
    // 遠隔でつながっている端末（Mac の上の帯に出す）/ 全部を切る（セッションも捨てるので、つなぎ直すにはログインし直す）/ 一覧が変わった
    connections(): Promise<RemoteConnection[]>;
    disconnectAll(): Promise<RemoteConnection[]>;
    onConnectionsChanged(listener: (connections: RemoteConnection[]) => void): () => void;
    // スマホの画面を閉じている間の通知（Web Push）。スマホの画面からだけ呼べる（Mac の画面からは null・false）。
    // pushKey: 送り主の公開鍵（applicationServerKey）/ pushSubscribe: この端末の購読を置く（送り先が push.apple.com の下でなければ false）/
    // pushUnsubscribe: この端末の購読を外す
    pushKey(): Promise<string | null>;
    pushSubscribe(subscription: object): Promise<boolean>;
    pushUnsubscribe(): Promise<void>;
    // スマホの画面が前に出ているか（見ているセッションの通知を出さないため。Mac の画面からは何もしない）
    setVisible(visible: boolean): void;
  };
  // メニューバーの「移動」のショートカット。メニューを押した・アプリ内ブラウザのページで押したとき、main が知らせる
  // （アプリの画面で押したキーは、画面が自分で受ける。shared/shortcuts.ts）
  shortcuts: {
    onRun(listener: (shortcut: Shortcut) => void): () => void;
  };
  // 原因を読むためのログ
  diagnostics: {
    // チャットの入力欄から、人の操作でないのにフォーカスが外れた。main が userData/focus.log に書く
    focusLost(report: FocusLostReport): void;
  };
  // プロファイルをまたいで同じにする表示設定（カラムの幅など。shared/prefs.ts）。main が覚えて、どのプロファイルの画面にも同じ値を配る
  prefs: {
    // 起動したときにそろえる。この画面が持っている値を渡し、main がまだ覚えていないものはそれを採って、そろえた値を返す
    sync(local: SharedPrefs): Promise<SharedPrefs>;
    set(key: SharedPrefKey, value: string): void;
    // ほかのプロファイルの画面で変わった
    onChanged(listener: (change: SharedPrefChange) => void): () => void;
  };
  // この Mac の CPU・メモリの使用状況（2 秒ごと）
  system: {
    onStats(listener: (stats: SystemStats) => void): () => void;
  };
  // 入っている Claude Code の版（`claude --version`。見つからなければ null）。起動時・10 分ごと・ウィンドウを前に出したときに確かめる
  claudeVersion: {
    get(): Promise<string | null>;
    onChanged(listener: (version: string | null) => void): () => void;
    // 動作確認済の Claude Code のバージョン（ステータスバーの印で比べる相手）。リポジトリの対応表（compat.json）の、このアプリの行。
    // 読めない・新しいバージョンの通知の設定がオフなら、最後に読めた表か、アプリに組み込んだバージョン
    getVerified(): Promise<string>;
    onVerifiedChanged(listener: (verified: string) => void): () => void;
  };
  // tanacode の新しいバージョン（GitHub の Releases）。起動時と 1 時間ごとに確かめる。まだ分からない・確かめる設定がオフなら null
  appUpdate: {
    get(): Promise<AppUpdate | null>;
    onChanged(listener: (update: AppUpdate | null) => void): () => void;
    // 今すぐ確かめる（タイトルバーの最新の印を押したとき）。確かめられたら true（結果が変われば onChanged でも知らせる）。
    // 確かめられなかった（オフラインなど）・確かめる設定がオフなら false
    check(): Promise<boolean>;
    // 確かめられた（ふだんの確認でも。結果が前と同じで onChanged が来ないときも）。押して確かめられなかった印を、確かめられたら消すのに使う
    onChecked(listener: () => void): () => void;
    // Homebrew でダウンロード済みの新しいバージョンを入れる。tanacode を終了し、入れ替えてから起動し直す
    // （Claude Code が動いていれば、止めるかを聞く。キャンセルしたら何もしない）
    install(): Promise<void>;
  };
  // セッションごとの statusLine（モデル・コンテキスト・利用枠）
  statusLine: {
    get(sessionId: string): Promise<StatusLineInfo | null>;
    onChanged(listener: (payload: SessionStatusLine) => void): () => void;
  };
  // モデル欄の選択肢（Claude Code の /model の一覧）
  // 登録した設定ファイル（セッションごとに選んで、標準の設定に重ねて起動する）
  settingsFiles: {
    list(): Promise<SettingsFile[]>;
    // ファイルの選択ダイアログを開き、選んだファイルのパスを返す（取りやめたら null）
    pick(): Promise<string | null>;
    // 登録する。name を省くと、ファイル名から付ける。読めないファイルなら、理由を添えて失敗する
    add(path: string, name?: string): Promise<SettingsFile>;
    // 名前を変える。空の名前や、ほかと同じ名前なら、理由を添えて失敗する
    rename(id: string, name: string): Promise<void>;
    // 登録から外す（ファイル自体は消さない）。使っているセッションは、次に起動するときに理由を出して断る
    remove(id: string): Promise<void>;
    onChanged(listener: (files: SettingsFile[]) => void): () => void;
  };
  models: {
    // Claude Code が持っているモデル一覧の控え（~/.claude/cache/model-catalog）。無ければ null
    get(): Promise<ModelCatalog | null>;
    // Claude Code が持っているモデル一覧の控えを読み直す
    refresh(): Promise<{ catalog: ModelCatalog } | { error: string }>;
  };
  // チャットの思考・応答を、macOS 標準の翻訳で日本語に訳す（Mac の中だけで訳し、外へは送らない）
  translate: {
    // macOS 15 以降で、翻訳の補助プログラムがあるか
    available(): Promise<boolean>;
    // 1 行ずつ訳す（返す texts は同じ順・同じ数）。形が違う・長すぎるときは reject
    run(texts: string[]): Promise<TranslateResult>;
    // 翻訳データを入れてもらうために、システム設定の「言語と地域」を開く
    openSettings(): Promise<void>;
  };
  // Claude が読んだ・書いたファイルと、コンテキストの使用量
  knowledge: {
    get(sessionId: string): Promise<SessionKnowledge>;
    onChanged(listener: (payload: SessionKnowledgeChanged) => void): () => void;
  };
  // コンテキストの中身（読んだファイル・大きなツールの結果・画像・サブエージェントの結果・発言ごとのやりとり）
  context: {
    get(sessionId: string): Promise<SessionContext>;
  };
  // セッションに登録されている MCP サーバー（サイドパネルの「MCP」）
  mcp: {
    status(sessionId: string): Promise<SessionMcp>;
  };
  tasks: {
    // バックグラウンドで動かした Bash
    bash(sessionId: string): Promise<BashTask[]>;
    onBashChanged(listener: (payload: SessionBashTasks) => void): () => void;
    // サブエージェント・ワークフローのエージェントの会話（読むたびに全体を返す）
    agentLog(sessionId: string, ref: AgentLogRef): Promise<ChatEvent[]>;
    // 動いているバックグラウンドのもの（サブエージェント・ワークフロー・Bash）を止める。止められなかったら理由を返す
    stop(sessionId: string, ref: TaskRef): Promise<string | null>;
  };
  pty: {
    write(sessionId: string, data: string): void;
    resize(sessionId: string, cols: number, rows: number): void;
    // 既定の大きさに戻す（ターミナルモードの Claude Code の画面を隠したとき）
    resetSize(sessionId: string): void;
    onData(listener: (payload: PtyData) => void): () => void;
    // 今の画面と大きさ（スマホの画面が、Mac の大きさのまま描くときに読む）。ターミナルモードで動いていなければ null
    snapshot(sessionId: string): Promise<PtySnapshot | null>;
    onResized(listener: (payload: PtyResized) => void): () => void;
  };
  shell: {
    // セッションのフォルダでログインシェルを開く
    create(sessionId: string, cols: number, rows: number): Promise<{ id: string; name: string }>;
    // 画面を読み込み直したあと、main が持っているターミナルを引き継ぐ（開いた順）。このあとの出力・終わり・開いたタブを、この画面に知らせる
    attach(): Promise<ShellSnapshot[]>;
    write(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    kill(id: string): void;
    onData(listener: (payload: ShellData) => void): () => void;
    onResized(listener: (payload: ShellResized) => void): () => void;
    onExit(listener: (payload: ShellExit) => void): () => void;
    // アプリがターミナルを開いた（コマンドのタブは、終わってもタブを残す。task でないものは、Claude が打つために開いたシェル）
    onOpened(listener: (payload: ShellOpened) => void): () => void;
    // セッションの worktree の準備で、画面に出さずに動かしている install を、タブに出す（準備中の「ターミナルで見る」）
    reveal(sessionId: string): void;
  };
  // まだセッションが無いフォルダ（新規セッションの画面で選んだもの）
  folders: {
    // フォルダ選択ダイアログ。キャンセル時は null
    pick(): Promise<string | null>;
    // フォルダが無ければ null
    info(cwd: string): Promise<WorkspaceInfo | null>;
    // 新規セッションの画面の「親として始める」で読ませる TANACODE_PARENT.md のパス（始めたあとに main が探す場所と同じ。worktree で始めるなら、
    // フォルダのリポジトリのいちばん上）。無ければ null（あっても使えないものは、パスを返す）
    parentInstructions(cwd: string, worktree?: boolean): Promise<string | null>;
    listFiles(cwd: string): Promise<string[]>;
    commands(cwd: string): Promise<SlashCommand[]>;
    // フォルダを右パネル（エクスプローラー・ソース管理・検索）とエディタで開き、workspace・git に渡す id を返す。
    // セッションの id と同じように使える。使い終わったら close する
    open(cwd: string): Promise<string>;
    close(id: string): void;
  };
  // sessionId には、セッションの id のほか folders.open で開いたフォルダの id も渡せる
  workspace: {
    info(sessionId: string): Promise<WorkspaceInfo>;
    listDir(sessionId: string, relPath: string): Promise<DirEntry[]>;
    readFile(sessionId: string, relPath: string): Promise<FileContent>;
    // 画像を data URL で読む（画像でない・大きすぎるときは null）
    readImage(sessionId: string, relPath: string): Promise<string | null>;
    // チャットの本文に出たパスの候補（絶対パス・~/・作業フォルダからの相対パス）のうち、実在するファイルの絶対パス（無い・ファイルでないものは null。
    // 返すのは候補と同じ順）。中身は読まず、あるかどうかだけを見る。一度に確かめるのは RESOLVE_FILES_MAX 件まで
    resolveFiles(sessionId: string, paths: string[]): Promise<(string | null)[]>;
    // エディタで開いているファイルを、Finder で表示する（選んだ状態で、入っているフォルダを開く）。relPath は作業フォルダからの相対パスか絶対パス
    revealFile(sessionId: string, relPath: string): Promise<void>;
    // エクスプローラーのファイル操作。path・dirPath はツリーの行のパス（作業フォルダからの相対パスか、追加したフォルダの中の絶対パス）。
    // 変えられるのは、作業フォルダと追加したフォルダの中だけ（main が確かめる）。新規作成と名前の変更は、変えたあとの行のパスを返す。
    // 同じ名前のものがある・名前が使えない（/ を含むなど）ときは、理由を添えて失敗する
    createEntry(sessionId: string, dirPath: string, name: string, kind: 'file' | 'dir'): Promise<string>;
    renameEntry(sessionId: string, path: string, newName: string): Promise<string>;
    // ゴミ箱に入れる（消さない）
    trashEntry(sessionId: string, path: string): Promise<void>;
    // エディタの保存。expected は、エディタが読んだとき（または最後に保存したとき）の中身で、今のディスクがそれと同じときだけ書く。
    // null なら確かめずに書く（衝突の知らせで「このまま保存」を選んだとき）
    writeFile(sessionId: string, relPath: string, text: string, expected: string | null): Promise<WriteResult>;
    // フォルダ選択ダイアログで選んだフォルダを、ワークスペースに追加する（セッションか、新規セッションの画面のフォルダ）。
    // 追加したあとのフォルダの一覧を返す（取りやめたら null）。追加できなければ理由を添えて失敗する。
    // 動いているセッションでは、Claude Code の手が空いたときに --resume で起動し直して、--add-dir で渡す
    addFolder(sessionId: string): Promise<string[] | null>;
    // 最近使ったフォルダ（このプロファイルのセッションのフォルダ）の 1 つを、ワークスペースに追加する（スマホの画面。Mac のダイアログが無いので、
    // 一覧から選ぶ。Issue #464）。最近使ったフォルダでなければ断る。返す値は addFolder と同じ
    addRecentFolder(sessionId: string, folder: string): Promise<string[]>;
    // 追加したフォルダをワークスペースから外す（フォルダそのものは消さない）。外したあとのフォルダの一覧を返す
    removeFolder(sessionId: string, folder: string): Promise<string[]>;
    // Claude がフォルダの外で読んだリポジトリ（SessionSummary.readFolders のどれか）を、手で足した追加フォルダに移す（--add-dir で渡す）。
    // 追加したあとのフォルダの一覧を返す。readFolders に無いものは断る
    keepReadFolder(sessionId: string, folder: string): Promise<string[]>;
    // Claude がフォルダの外で読んだもの（readFolders・readFiles のどれか）をエクスプローラーから消す。Claude がまた触れれば出直す
    dismissRead(sessionId: string, path: string): Promise<void>;
    // このセッション（か、新規セッションの画面のフォルダ）で Claude Code が読む設定ファイル。あるものだけを、強い順に返す
    claudeSettings(sessionId: string): Promise<ClaudeSettingsFile[]>;
    onFilesChanged(listener: (payload: FilesChanged) => void): () => void;
    // エディタで開いているタブ（エディタのフォルダ → タブのパス）。main は、フォルダの監視では知らせが来ないもの（フォルダの外・
    // 監視しないフォルダの中・リンク越し）をファイルごとに見張り、変わったら onFilesChanged で知らせる。開いているタブが変わるたびに送る
    watchOpenFiles(tabs: Record<string, string[]>): void;
    // ワークスペースの全ファイル（フォルダからの相対パス）
    listFiles(sessionId: string): Promise<string[]>;
    search(sessionId: string, query: string, options: SearchOptions): Promise<SearchResult>;
  };
  git: {
    state(sessionId: string): Promise<GitState>;
    branches(sessionId: string): Promise<GitBranches>;
    // 失敗したら git のエラーメッセージ、成功したら null
    run(sessionId: string, action: GitAction): Promise<string | null>;
    diffSides(sessionId: string, relPath: string, staged: boolean): Promise<GitDiffSides>;
    // ブランチの差分の左右（基点 ↔ 作業ツリー）と、基点での内容（エディタで変わった行を示すため）
    branchDiffSides(sessionId: string, mergeBase: string, relPath: string): Promise<GitDiffSides>;
    baseline(sessionId: string, mergeBase: string, relPath: string): Promise<FileBaseline>;
    lastCommitMessage(sessionId: string): Promise<string>;
  };
  commands: {
    list(sessionId: string): Promise<SlashCommand[]>;
  };
  attachments: {
    // 貼り付け・ドロップされた画像を一時ファイルに保存し、そのパスを返す
    save(name: string, data: Uint8Array): Promise<string>;
  };
  // チェックリスト（人と Claude が一緒に見て、編集するリスト。Claude は MCP サーバー tanacode-checklist で扱う）
  checklist: {
    get(sessionId: string): Promise<Checklist[]>;
    // 書き換える。できなければ理由を添えて失敗する
    apply(sessionId: string, op: ChecklistOp): Promise<void>;
    copy(request: ChecklistCopyRequest): Promise<void>;
    onChanged(listener: (payload: ChecklistsChanged) => void): () => void;
    // セッションごとの、見ていない Claude の返信の数（0 のセッションは入れない）
    unread(): Promise<ChecklistUnread>;
  };
  // 最適化圧縮（会話を要約にせず、会話を消して、チェックリストから再開する。流れは main の OptimizedCompact が動かす）
  compact: {
    // 始める。使えない・もう進んでいるときは何もしない。今の状態を返す
    start(sessionId: string): Promise<CompactStatus>;
    // 今の状態（進んでいる段階・取りやめた理由・使えない理由）
    get(sessionId: string): Promise<CompactStatus>;
    onChanged(listener: (payload: { sessionId: string; status: CompactStatus }) => void): () => void;
  };
  // ウォークスルー（Claude がエディタでコードを示しながら説明する。Claude は MCP サーバー tanacode-walkthrough で扱う）
  walkthrough: {
    // 今のウォークスルーがあるセッションの分
    list(): Promise<SessionWalkthrough[]>;
    // 人が見るステップを変えた（「次へ」「戻る」・ソース管理の一覧。寄り道から戻る・閉じたものを開くも）
    go(sessionId: string, index: number): Promise<void>;
    // 閉じる（手順は残し、Claude が作り直すまで go でもう一度開ける）
    close(sessionId: string): Promise<void>;
    onChanged(listener: (payload: SessionWalkthrough) => void): () => void;
    // Claude が示した場所（onChanged で届いた、movedBy が claude の変更）を、画面がどう扱ったか。id・seq はその変更のもの
    shown(sessionId: string, id: string, seq: number, shown: WalkthroughShown): void;
    // 人が見ているセッション（無ければ null）と、そのセッションで Claude の示している場所を見ているか（walkthrough_status に使う）
    viewing(sessionId: string | null, onWalkthrough: boolean): void;
    // GitHub の PR にコメントとして載せる。draftComment: 下見 / postComment: 投稿して、コメントの URL を返す（載せられなければ理由を添えて失敗する）。
    // attribution: 「Claude が書いた説明」の一言を添える
    draftComment(sessionId: string): Promise<WalkthroughCommentDraft>;
    postComment(sessionId: string, body: string, attribution: boolean): Promise<string>;
  };
  // Claude によるアプリ内ブラウザの操作（Claude Code に足す MCP サーバー tanacode-browser）
  browser: {
    // タブの webview を作った（main が、その中身を操作できるようにする）
    attach(sessionId: string, tabId: string, webContentsId: number): void;
    // 今のタブが変わった（タブが無くなったら null）。Claude の操作は今のタブに対して行う
    activate(sessionId: string, tabId: string | null): void;
    onOpen(listener: (request: BrowserOpenRequest) => void): () => void;
    onNewTab(listener: (request: BrowserNewTabRequest) => void): () => void;
    onSelectTab(listener: (tab: BrowserTabRef) => void): () => void;
    onCloseTab(listener: (tab: BrowserTabRef) => void): () => void;
    // ポップアップ。onPopups: 一覧が変わった / popups: 今の一覧（画面を作り直したとき用）/ onPopupFrame・onPopupCursor: 絵・カーソルの形 /
    // viewPopup: 映す場所（映すのをやめたら null。映している間だけ絵が届く）/ popupFrameDone: 絵を描き終えた（次の絵は、これを待って送られる）/
    // popupInput: 人の操作
    onPopups(listener: (change: BrowserPopupsChange) => void): () => void;
    popups(): Promise<BrowserPopupsChange[]>;
    onPopupFrame(listener: (frame: BrowserPopupFrame) => void): () => void;
    onPopupCursor(listener: (cursor: BrowserPopupCursor) => void): () => void;
    viewPopup(sessionId: string, tabId: string, place: BrowserPopupPlace | null): void;
    popupFrameDone(sessionId: string, tabId: string): void;
    popupInput(sessionId: string, tabId: string, input: BrowserPopupInput): void;
    // 実物の別ウインドウを出して、前に出す（人がボタンを押したときだけ）
    revealPopup(sessionId: string, tabId: string): void;
    // 人がポップアップのタブを閉じた（別ウインドウを閉じる。ページの beforeunload では止まらない）
    closePopup(sessionId: string, tabId: string): void;
    // ふだんのブラウザで開く（http(s) だけ）
    openExternal(url: string): Promise<void>;
    onActivity(listener: (activity: BrowserActivity) => void): () => void;
    // スマホの画面のミラーリング（Issue #464。スマホの画面からだけ呼べる。Mac の画面からは空・false）。
    // mirrorTabs: セッションのタブ / mirrorStart: そのタブを映し始める（絵は onMirrorFrame）/ mirrorStop: やめる /
    // mirrorDone: 絵を描き終えた / mirrorInput: 操作 / mirrorNavigate: 映しているタブで移動する
    mirrorTabs(sessionId: string): Promise<BrowserMirrorTab[]>;
    mirrorStart(sessionId: string, tabId: string, options: BrowserMirrorOptions): Promise<boolean>;
    mirrorStop(): Promise<void>;
    mirrorDone(): void;
    mirrorInput(input: BrowserMirrorInput): void;
    mirrorNavigate(sessionId: string, tabId: string, navigation: BrowserMirrorNavigation): Promise<boolean>;
    onMirrorFrame(listener: (frame: BrowserMirrorFrame) => void): () => void;
    // Mac の画面: スマホが映しているタブを、見ていなくても描かせ続ける
    onMirroring(listener: (mirroring: BrowserMirroring) => void): () => void;
    onViewport(listener: (change: BrowserViewportChange) => void): () => void;
    // 人がツールバーで表示幅を選んだ（Claude が set_viewport で決めた大きさ・画素密度・タッチをやめる）
    resetViewport(sessionId: string): void;
    // Claude がタブを遅くした・やめた / 人がツールバーで遅くするのをやめた
    onThrottle(listener: (change: BrowserThrottleChange) => void): () => void;
    clearThrottle(sessionId: string, tabId: string): void;
    // ユーザーが足した、Claude に許す先（localhost などの既定は含まない）
    hosts(): Promise<string[]>;
    // 書き方をそろえて保存し、保存したものを返す。書き方が違うものがあれば、理由を添えて失敗する
    setHosts(hosts: string[]): Promise<string[]>;
    // サイトごとに控えた 1Password のアイテムのリンク（fill_credential。リンクだけで、秘密は控えない）
    credentialLinks(): Promise<CredentialLink[]>;
    // 書き方をそろえて保存し、保存したものを返す。書き方が違うものがあれば、理由を添えて失敗する
    setCredentialLinks(links: CredentialLink[]): Promise<CredentialLink[]>;
    // Claude がユーザーに頼んでいる操作。asks: 今頼んでいるもの（画面を作り直したとき用）/ answer: ユーザーの返事 /
    // onShow: そのセッションを選んで、ブラウザを開く（頼まれたときの通知をクリックした）
    onAsk(listener: (change: BrowserAskChange) => void): () => void;
    asks(): Promise<BrowserAskChange[]>;
    answer(sessionId: string, askId: string, answer: BrowserAnswer): void;
    onShow(listener: (sessionId: string) => void): () => void;
    // ページが求めた HTTP の認証の入力欄。logins: 今出しているもの（画面を作り直したとき用）/ answerLogin: 人の入力（Claude には渡さない）
    onLogin(listener: (change: BrowserLoginChange) => void): () => void;
    logins(): Promise<BrowserLoginChange[]>;
    answerLogin(sessionId: string, loginId: string, answer: BrowserLoginAnswer): void;
    // 1Password から入れたあとの「次からこのアイテムを使いますか？」。remembers: 今聞いているもの（画面を作り直したとき用）/ answerRemember: use は「使う」を押した
    onRemember(listener: (change: BrowserRememberChange) => void): () => void;
    remembers(): Promise<BrowserRememberChange[]>;
    answerRemember(sessionId: string, offerId: string, use: boolean): void;
  };
  // ドロップされたファイルの実際のパス
  pathForFile(file: File): string;
  // 画面の言語（起動したときに main が決めたもの。終わるまで変わらない）。IPC を使わず、ウインドウを作るときの起動の引数（LANGUAGE_ARG）から読む
  language(): Language;
};

// チャンネルごとの型。preload（src/preload/index.ts）と main の受け口・送り口（src/main/index.ts）は、どちらもこの表で型を付ける。
// 引数の順番・型、戻り値、知らせの中身が食い違うと、型チェック（npm run typecheck）で止まる。
// チャンネルを足したら、どれか 1 つの表に足す（足し忘れは test/ipc-wiring.test.ts の型の確認で止まる）
type Api = TanacodeApi;
// 知らせを受けるメソッド（onXxx(listener)）から、知らせの中身の型
type Payload<F> = F extends (listener: (payload: infer P) => void) => unknown ? P : never;

// 画面 → main の呼び出し（ipcRenderer.invoke ↔ ipcMain.handle）。引数と戻り値は、それを呼ぶ API のメソッドと同じ
export type IpcInvoke = {
  [IpcChannel.SessionsList]: Api['sessions']['list'];
  [IpcChannel.SessionsCreate]: Api['sessions']['create'];
  [IpcChannel.SessionsOpen]: Api['sessions']['open'];
  [IpcChannel.SessionsArchive]: Api['sessions']['archive'];
  [IpcChannel.SessionsUnarchive]: Api['sessions']['unarchive'];
  [IpcChannel.SessionsSnapshot]: Api['sessions']['snapshot'];
  [IpcChannel.SessionsSubmit]: Api['sessions']['submit'];
  [IpcChannel.SessionsConfigure]: Api['sessions']['configure'];
  [IpcChannel.SessionsModels]: Api['sessions']['models'];
  [IpcChannel.SessionsRestart]: Api['sessions']['restart'];
  [IpcChannel.SessionsParentInstructions]: Api['sessions']['parentInstructions'];
  [IpcChannel.SessionsBecomeParent]: Api['sessions']['becomeParent'];
  [IpcChannel.SessionsSetRemoteControl]: Api['sessions']['setRemoteControl'];
  [IpcChannel.SessionsSetTerminalMode]: Api['sessions']['setTerminalMode'];
  [IpcChannel.SessionsSetAutoCompact]: Api['sessions']['setAutoCompact'];
  [IpcChannel.SessionsSetAway]: Api['sessions']['setAway'];
  [IpcChannel.RemoteControlAvailable]: Api['sessions']['remoteControlAvailable'];
  [IpcChannel.SessionsRename]: Api['sessions']['rename'];
  [IpcChannel.SessionsRemove]: Api['sessions']['remove'];
  [IpcChannel.SessionsWorktreeLeftovers]: Api['sessions']['worktreeLeftovers'];
  [IpcChannel.SessionsWorktreeCleanup]: Api['sessions']['worktreeCleanup'];
  [IpcChannel.SessionsDeleteBackup]: Api['sessions']['deleteBackup'];
  [IpcChannel.SessionsRemoveLeftWorktree]: Api['sessions']['removeLeftWorktree'];
  [IpcChannel.SessionsHistory]: Api['sessions']['history'];
  [IpcChannel.ChatImage]: Api['sessions']['image'];
  [IpcChannel.SessionsExportSource]: Api['sessions']['exportSource'];
  [IpcChannel.SessionsExportSave]: Api['sessions']['saveExport'];
  [IpcChannel.SessionsDiscover]: Api['sessions']['discover'];
  [IpcChannel.SessionsImport]: Api['sessions']['import'];
  [IpcChannel.ScreenSetMode]: Api['screen']['setMode'];
  [IpcChannel.ScreenRewind]: Api['screen']['rewind'];
  [IpcChannel.ScreenRewindPreview]: Api['screen']['rewindPreview'];
  [IpcChannel.SessionsProgressGet]: Api['sessions']['progress'];
  [IpcChannel.QuestionGet]: Api['question']['get'];
  [IpcChannel.QuestionReply]: Api['question']['reply'];
  [IpcChannel.PermissionGet]: Api['permission']['get'];
  [IpcChannel.PermissionReply]: Api['permission']['reply'];
  [IpcChannel.ElicitationGet]: Api['elicitation']['get'];
  [IpcChannel.ElicitationReply]: Api['elicitation']['reply'];
  [IpcChannel.WorkflowsGet]: Api['workflows']['get'];
  [IpcChannel.SubagentsGet]: Api['subagents']['get'];
  [IpcChannel.UsageGet]: Api['usage']['get'];
  [IpcChannel.UsageRefresh]: Api['usage']['refresh'];
  [IpcChannel.AccountGet]: Api['account']['get'];
  [IpcChannel.ProfilesGet]: Api['profiles']['get'];
  [IpcChannel.ProfilesSwitch]: Api['profiles']['switch'];
  [IpcChannel.ProfilesAdd]: Api['profiles']['add'];
  [IpcChannel.ProfilesUpdate]: Api['profiles']['update'];
  [IpcChannel.ProfilesRemove]: Api['profiles']['remove'];
  [IpcChannel.ProfilesPickDir]: Api['profiles']['pickDir'];
  [IpcChannel.ScheduledList]: Api['scheduled']['list'];
  [IpcChannel.ScheduledAdd]: Api['scheduled']['add'];
  [IpcChannel.ScheduledReschedule]: Api['scheduled']['reschedule'];
  [IpcChannel.ScheduledEdit]: Api['scheduled']['edit'];
  [IpcChannel.ScheduledSendNow]: Api['scheduled']['sendNow'];
  [IpcChannel.ScheduledCancel]: Api['scheduled']['cancel'];
  [IpcChannel.PrefsSync]: Api['prefs']['sync'];
  [IpcChannel.NotificationsGet]: Api['notifications']['get'];
  [IpcChannel.NotificationsSet]: Api['notifications']['set'];
  [IpcChannel.NotificationsPlainGet]: Api['notifications']['plain'];
  [IpcChannel.NotificationsPlainSet]: Api['notifications']['setPlain'];
  [IpcChannel.PromptsGet]: Api['prompts']['get'];
  [IpcChannel.PromptsUpdate]: Api['prompts']['update'];
  [IpcChannel.McpSettingsGet]: Api['mcpSettings']['get'];
  [IpcChannel.McpEnabledSet]: Api['mcpSettings']['setEnabled'];
  [IpcChannel.ToolPermissionsSet]: Api['mcpSettings']['setPermission'];
  [IpcChannel.ParentAskRulesSet]: Api['mcpSettings']['setParentAskRules'];
  [IpcChannel.RemoteSettingsGet]: Api['remote']['settings'];
  [IpcChannel.RemotePushKey]: Api['remote']['pushKey'];
  [IpcChannel.RemotePushSubscribe]: Api['remote']['pushSubscribe'];
  [IpcChannel.RemotePushUnsubscribe]: Api['remote']['pushUnsubscribe'];
  [IpcChannel.RemoteSettingsSet]: Api['remote']['setSettings'];
  [IpcChannel.RemoteDevicesGet]: Api['remote']['devices'];
  [IpcChannel.RemotePairingStart]: Api['remote']['startPairing'];
  [IpcChannel.RemotePairingCancel]: Api['remote']['cancelPairing'];
  [IpcChannel.RemotePairingApprove]: Api['remote']['approvePairing'];
  [IpcChannel.RemotePairingReject]: Api['remote']['rejectPairing'];
  [IpcChannel.RemoteDeviceRemove]: Api['remote']['removeDevice'];
  [IpcChannel.RemoteDevicesReset]: Api['remote']['resetDevices'];
  [IpcChannel.RemoteConnectionsGet]: Api['remote']['connections'];
  [IpcChannel.RemoteDisconnectAll]: Api['remote']['disconnectAll'];
  [IpcChannel.ClaudeVersionGet]: Api['claudeVersion']['get'];
  [IpcChannel.ClaudeVerifiedGet]: Api['claudeVersion']['getVerified'];
  [IpcChannel.AppUpdateGet]: Api['appUpdate']['get'];
  [IpcChannel.AppUpdateInstall]: Api['appUpdate']['install'];
  [IpcChannel.AppUpdateCheck]: Api['appUpdate']['check'];
  [IpcChannel.StatusLineGet]: Api['statusLine']['get'];
  [IpcChannel.SettingsFilesList]: Api['settingsFiles']['list'];
  [IpcChannel.SettingsFilesPick]: Api['settingsFiles']['pick'];
  [IpcChannel.SettingsFilesAdd]: Api['settingsFiles']['add'];
  [IpcChannel.SettingsFilesRename]: Api['settingsFiles']['rename'];
  [IpcChannel.SettingsFilesRemove]: Api['settingsFiles']['remove'];
  [IpcChannel.ModelsGet]: Api['models']['get'];
  [IpcChannel.ModelsRefresh]: Api['models']['refresh'];
  [IpcChannel.TranslateAvailable]: Api['translate']['available'];
  [IpcChannel.TranslateRun]: Api['translate']['run'];
  [IpcChannel.TranslateOpenSettings]: Api['translate']['openSettings'];
  [IpcChannel.KnowledgeGet]: Api['knowledge']['get'];
  [IpcChannel.ContextGet]: Api['context']['get'];
  [IpcChannel.McpStatusGet]: Api['mcp']['status'];
  [IpcChannel.CompactStart]: Api['compact']['start'];
  [IpcChannel.CompactGet]: Api['compact']['get'];
  [IpcChannel.TasksBash]: Api['tasks']['bash'];
  [IpcChannel.TasksAgentLog]: Api['tasks']['agentLog'];
  [IpcChannel.TasksStop]: Api['tasks']['stop'];
  [IpcChannel.ShellCreate]: Api['shell']['create'];
  [IpcChannel.ShellAttach]: Api['shell']['attach'];
  [IpcChannel.PtySnapshot]: Api['pty']['snapshot'];
  [IpcChannel.FolderPick]: Api['folders']['pick'];
  [IpcChannel.FolderInfo]: Api['folders']['info'];
  [IpcChannel.FolderParentInstructions]: Api['folders']['parentInstructions'];
  [IpcChannel.FolderFiles]: Api['folders']['listFiles'];
  [IpcChannel.FolderCommands]: Api['folders']['commands'];
  [IpcChannel.FolderOpen]: Api['folders']['open'];
  [IpcChannel.WorkspaceInfo]: Api['workspace']['info'];
  [IpcChannel.WorkspaceAddFolder]: Api['workspace']['addFolder'];
  [IpcChannel.WorkspaceAddRecentFolder]: Api['workspace']['addRecentFolder'];
  [IpcChannel.WorkspaceRemoveFolder]: Api['workspace']['removeFolder'];
  [IpcChannel.WorkspaceKeepReadFolder]: Api['workspace']['keepReadFolder'];
  [IpcChannel.WorkspaceDismissRead]: Api['workspace']['dismissRead'];
  [IpcChannel.WorkspaceClaudeSettings]: Api['workspace']['claudeSettings'];
  [IpcChannel.ListDir]: Api['workspace']['listDir'];
  [IpcChannel.ReadFile]: Api['workspace']['readFile'];
  [IpcChannel.ReadImage]: Api['workspace']['readImage'];
  [IpcChannel.ResolveFiles]: Api['workspace']['resolveFiles'];
  [IpcChannel.RevealFile]: Api['workspace']['revealFile'];
  [IpcChannel.CreateEntry]: Api['workspace']['createEntry'];
  [IpcChannel.RenameEntry]: Api['workspace']['renameEntry'];
  [IpcChannel.TrashEntry]: Api['workspace']['trashEntry'];
  [IpcChannel.WriteFile]: Api['workspace']['writeFile'];
  [IpcChannel.ListFiles]: Api['workspace']['listFiles'];
  [IpcChannel.Search]: Api['workspace']['search'];
  [IpcChannel.GitState]: Api['git']['state'];
  [IpcChannel.GitBranches]: Api['git']['branches'];
  [IpcChannel.GitRun]: Api['git']['run'];
  [IpcChannel.GitDiffSides]: Api['git']['diffSides'];
  [IpcChannel.GitBranchDiffSides]: Api['git']['branchDiffSides'];
  [IpcChannel.GitBaseline]: Api['git']['baseline'];
  [IpcChannel.GitLastMessage]: Api['git']['lastCommitMessage'];
  [IpcChannel.CommandsList]: Api['commands']['list'];
  [IpcChannel.AttachmentSave]: Api['attachments']['save'];
  [IpcChannel.ChecklistGet]: Api['checklist']['get'];
  [IpcChannel.ChecklistApply]: Api['checklist']['apply'];
  [IpcChannel.ChecklistCopy]: Api['checklist']['copy'];
  [IpcChannel.ChecklistUnread]: Api['checklist']['unread'];
  [IpcChannel.WalkthroughGet]: Api['walkthrough']['list'];
  [IpcChannel.WalkthroughGo]: Api['walkthrough']['go'];
  [IpcChannel.WalkthroughClose]: Api['walkthrough']['close'];
  [IpcChannel.WalkthroughDraftComment]: Api['walkthrough']['draftComment'];
  [IpcChannel.WalkthroughPostComment]: Api['walkthrough']['postComment'];
  [IpcChannel.BrowserOpenExternal]: Api['browser']['openExternal'];
  [IpcChannel.BrowserHostsGet]: Api['browser']['hosts'];
  [IpcChannel.BrowserHostsSet]: Api['browser']['setHosts'];
  [IpcChannel.BrowserCredentialLinksGet]: Api['browser']['credentialLinks'];
  [IpcChannel.BrowserCredentialLinksSet]: Api['browser']['setCredentialLinks'];
  [IpcChannel.BrowserAsksGet]: Api['browser']['asks'];
  [IpcChannel.BrowserLoginsGet]: Api['browser']['logins'];
  [IpcChannel.BrowserRemembersGet]: Api['browser']['remembers'];
  [IpcChannel.BrowserPopupsGet]: Api['browser']['popups'];
  [IpcChannel.BrowserMirrorTabs]: Api['browser']['mirrorTabs'];
  [IpcChannel.BrowserMirrorStart]: Api['browser']['mirrorStart'];
  [IpcChannel.BrowserMirrorStop]: Api['browser']['mirrorStop'];
  [IpcChannel.BrowserMirrorNavigate]: Api['browser']['mirrorNavigate'];
};

// 画面 → main の知らせ（ipcRenderer.send ↔ ipcMain.on。返事は無い）。引数は、それを呼ぶ API のメソッドと同じ
export type IpcSend = {
  [IpcChannel.SessionsFocus]: Api['sessions']['focus'];
  [IpcChannel.SessionsInterrupt]: Api['sessions']['interrupt'];
  [IpcChannel.SessionsDismissSuggestion]: Api['sessions']['dismissSuggestion'];
  [IpcChannel.SessionsExportReveal]: Api['sessions']['revealExport'];
  [IpcChannel.PrefsSet]: Api['prefs']['set'];
  [IpcChannel.FocusLost]: Api['diagnostics']['focusLost'];
  [IpcChannel.PtyWrite]: Api['pty']['write'];
  [IpcChannel.RemoteVisible]: Api['remote']['setVisible'];
  [IpcChannel.PtyResize]: Api['pty']['resize'];
  [IpcChannel.PtyResetSize]: Api['pty']['resetSize'];
  [IpcChannel.ShellWrite]: Api['shell']['write'];
  [IpcChannel.ShellResize]: Api['shell']['resize'];
  [IpcChannel.ShellKill]: Api['shell']['kill'];
  [IpcChannel.ShellReveal]: Api['shell']['reveal'];
  [IpcChannel.FolderClose]: Api['folders']['close'];
  [IpcChannel.WatchOpenFiles]: Api['workspace']['watchOpenFiles'];
  [IpcChannel.BrowserAttach]: Api['browser']['attach'];
  [IpcChannel.BrowserActivate]: Api['browser']['activate'];
  [IpcChannel.BrowserPopupView]: Api['browser']['viewPopup'];
  [IpcChannel.BrowserPopupFrameDone]: Api['browser']['popupFrameDone'];
  [IpcChannel.BrowserPopupInput]: Api['browser']['popupInput'];
  [IpcChannel.BrowserMirrorDone]: Api['browser']['mirrorDone'];
  [IpcChannel.BrowserMirrorInput]: Api['browser']['mirrorInput'];
  [IpcChannel.BrowserPopupReveal]: Api['browser']['revealPopup'];
  [IpcChannel.BrowserPopupClose]: Api['browser']['closePopup'];
  [IpcChannel.BrowserAnswer]: Api['browser']['answer'];
  [IpcChannel.BrowserLoginAnswer]: Api['browser']['answerLogin'];
  [IpcChannel.BrowserRememberAnswer]: Api['browser']['answerRemember'];
  [IpcChannel.BrowserViewportReset]: Api['browser']['resetViewport'];
  [IpcChannel.BrowserThrottleClear]: Api['browser']['clearThrottle'];
  [IpcChannel.WalkthroughShown]: Api['walkthrough']['shown'];
  [IpcChannel.WalkthroughViewing]: Api['walkthrough']['viewing'];
};

// main → 画面の知らせ（webContents.send ↔ ipcRenderer.on）。中身の型は、それを受ける API のメソッドの listener の引数と同じ
export type IpcEvent = {
  [IpcChannel.SessionsChanged]: Payload<Api['sessions']['onChanged']>;
  [IpcChannel.SessionsCreateFailed]: Payload<Api['sessions']['onCreateFailed']>;
  [IpcChannel.SessionsSelect]: Payload<Api['sessions']['onSelect']>;
  [IpcChannel.SessionsNew]: undefined;
  [IpcChannel.ChatEvents]: Payload<Api['sessions']['onChat']>;
  [IpcChannel.SessionsProgress]: Payload<Api['sessions']['onProgress']>;
  [IpcChannel.QuestionChanged]: Payload<Api['question']['onChanged']>;
  [IpcChannel.PermissionChanged]: Payload<Api['permission']['onChanged']>;
  [IpcChannel.ElicitationChanged]: Payload<Api['elicitation']['onChanged']>;
  [IpcChannel.WorkflowsChanged]: Payload<Api['workflows']['onChanged']>;
  [IpcChannel.SubagentsChanged]: Payload<Api['subagents']['onChanged']>;
  [IpcChannel.UsageChanged]: Payload<Api['usage']['onChanged']>;
  [IpcChannel.ProfilesChanged]: Payload<Api['profiles']['onChanged']>;
  [IpcChannel.PrefsChanged]: Payload<Api['prefs']['onChanged']>;
  [IpcChannel.ScheduledChanged]: Payload<Api['scheduled']['onChanged']>;
  [IpcChannel.SystemStats]: Payload<Api['system']['onStats']>;
  [IpcChannel.ClaudeVersionChanged]: Payload<Api['claudeVersion']['onChanged']>;
  [IpcChannel.ClaudeVerifiedChanged]: Payload<Api['claudeVersion']['onVerifiedChanged']>;
  [IpcChannel.AppUpdateChanged]: Payload<Api['appUpdate']['onChanged']>;
  [IpcChannel.AppUpdateChecked]: undefined;
  [IpcChannel.StatusLineChanged]: Payload<Api['statusLine']['onChanged']>;
  [IpcChannel.SettingsFilesChanged]: Payload<Api['settingsFiles']['onChanged']>;
  [IpcChannel.KnowledgeChanged]: Payload<Api['knowledge']['onChanged']>;
  [IpcChannel.TasksBashChanged]: Payload<Api['tasks']['onBashChanged']>;
  [IpcChannel.PtyData]: Payload<Api['pty']['onData']>;
  [IpcChannel.PtyResized]: Payload<Api['pty']['onResized']>;
  [IpcChannel.ShellData]: Payload<Api['shell']['onData']>;
  [IpcChannel.ShellResized]: Payload<Api['shell']['onResized']>;
  [IpcChannel.ShellExit]: Payload<Api['shell']['onExit']>;
  [IpcChannel.ShellOpened]: Payload<Api['shell']['onOpened']>;
  [IpcChannel.FilesChanged]: Payload<Api['workspace']['onFilesChanged']>;
  [IpcChannel.ChecklistChanged]: Payload<Api['checklist']['onChanged']>;
  [IpcChannel.WalkthroughChanged]: Payload<Api['walkthrough']['onChanged']>;
  [IpcChannel.CompactChanged]: Payload<Api['compact']['onChanged']>;
  [IpcChannel.BrowserOpen]: Payload<Api['browser']['onOpen']>;
  [IpcChannel.BrowserNewTab]: Payload<Api['browser']['onNewTab']>;
  [IpcChannel.BrowserSelectTab]: Payload<Api['browser']['onSelectTab']>;
  [IpcChannel.BrowserCloseTab]: Payload<Api['browser']['onCloseTab']>;
  [IpcChannel.BrowserPopups]: Payload<Api['browser']['onPopups']>;
  [IpcChannel.BrowserPopupFrame]: Payload<Api['browser']['onPopupFrame']>;
  [IpcChannel.BrowserPopupCursor]: Payload<Api['browser']['onPopupCursor']>;
  [IpcChannel.BrowserActivity]: Payload<Api['browser']['onActivity']>;
  [IpcChannel.BrowserMirrorFrame]: Payload<Api['browser']['onMirrorFrame']>;
  [IpcChannel.BrowserMirroring]: Payload<Api['browser']['onMirroring']>;
  [IpcChannel.BrowserViewport]: Payload<Api['browser']['onViewport']>;
  [IpcChannel.BrowserThrottle]: Payload<Api['browser']['onThrottle']>;
  [IpcChannel.PromptsOpen]: undefined;
  [IpcChannel.McpSettingsOpen]: undefined;
  [IpcChannel.RemoteSettingsOpen]: undefined;
  [IpcChannel.RemoteDevicesChanged]: Payload<Api['remote']['onDevicesChanged']>;
  [IpcChannel.RemoteConnectionsChanged]: Payload<Api['remote']['onConnectionsChanged']>;
  [IpcChannel.ShortcutRun]: Payload<Api['shortcuts']['onRun']>;
  [IpcChannel.BrowserAsk]: Payload<Api['browser']['onAsk']>;
  [IpcChannel.BrowserLogin]: Payload<Api['browser']['onLogin']>;
  [IpcChannel.BrowserRemember]: Payload<Api['browser']['onRemember']>;
  [IpcChannel.BrowserShow]: Payload<Api['browser']['onShow']>;
};

export type IpcChannelName = (typeof IpcChannel)[keyof typeof IpcChannel];
