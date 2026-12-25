import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BranchChanges, FileChange, FileContent, GitEntry, NewSessionOptions, SessionSummary, WorkspaceInfo } from '@shared/ipc';
import { listRecentFolders } from '@shared/recent-folders';
import type { Checklist } from '@shared/checklist';
import { t } from '@shared/i18n';
import type { TaskRef } from '@shared/task';
import { ClaudePane } from './chat/ClaudePane';
import { errorMessage } from './errorMessage';
import { REMOTE_CHAT_EVENTS } from '@shared/chat-tail';
import { chatFromEvents, statusBarStatus, useSessionChats, withStatus, type ChatState } from './chat/chatState';
import { usePendingSends, type PendingSend } from './chat/pendingSends';
import { scheduledOf, useScheduledMessages } from './chat/scheduled';
import { SettingsFilesDialog } from './chat/SettingsFilesDialog';
import { useClaudeSettings } from './explorer/useClaudeSettings';
import { closeSettingsFilesDialog, useSettingsFilesDialogOpen } from './chat/settingsFiles';
import { ProfilesDialog } from './account/ProfilesDialog';
import { closeProfilesDialog, useProfilesDialog } from './account/profiles';
import { useSessionSubagents } from './chat/useSessionSubagents';
import type { EditorHandle, OpenFile, RevealRequest } from './editor/EditorPane';
import { DiffPane, EditorPane, useLanguageLabel } from './editor/LazyEditor';
import { EMPTY_EDITOR, type EditorState, withEditor, withFile, withOpenFile } from './editor/openFiles';
import { saveForLeaving, UnsavedDialog } from './editor/UnsavedDialog';
import { Explorer, type ExplorerFileOps } from './explorer/Explorer';
import type { ReviewComment } from './review/LineComments';
import { branchPaths, ScmPanel } from './scm/ScmPanel';
import { useScmView, type ScmView } from './scm/scmView';
import { gitMarks, useFileRevision, useGitState } from './scm/useGitState';
import { QuickOpen } from './search/QuickOpen';
import { SearchPanel } from './search/SearchPanel';
import { useSessionPermissions } from './screen/useSessionPermissions';
import { useSessionElicitations } from './screen/useSessionElicitations';
import { useSessionQuestions } from './screen/useSessionQuestions';
import { useSessionWorkflows } from './workflow/useSessionWorkflows';
import { ImportDialog } from './sessions/ImportDialog';
import { NewSessionPane } from './sessions/NewSessionPane';
import { Sidebar } from './sessions/Sidebar';
import { WorktreeCleanupDialog } from './sessions/WorktreeCleanupDialog';
import { WorktreeDialog } from './sessions/WorktreeDialog';
import { isWorking, liveDescendantsOf } from './sessions/sessionTree';
import { pendingFolder, preparingLabel, removalNotes } from './sessions/worktree';
import { useHiddenFolders } from './sessions/useHiddenFolders';
import { useSessions } from './sessions/useSessions';
import { StatusBar } from './StatusBar';
import { useClaudeVersion, useVerifiedClaudeVersion } from './system/ClaudeVersion';
import { contextUsage, useSessionKnowledge } from './knowledge/useSessionKnowledge';
import { SessionContextPanel } from './knowledge/ContextPanel';
import { SessionMcpPanel } from './mcp/McpPanel';
import { useSessionStatusLine } from './statusline/useSessionStatusLine';
import { Busy } from './layout/Busy';
import { Resizer, useColumnWidths, type Column } from './layout/columns';
import { AddIcon, BranchIcon, ChecklistIcon, ContextIcon, FilesIcon, GlobeIcon, IconButton, McpIcon, SearchIcon, TasksIcon, TerminalIcon, type IconComponent } from './icons';
import { CardPane } from './checklist/CardPane';
import { ChecklistPanel } from './checklist/ChecklistPanel';
import { useOpenChecklistCard, type CardTarget } from './checklist/openCard';
import { useChecklists } from './checklist/useChecklists';
import { TaskPane } from './tasks/TaskPane';
import { TaskListPanel } from './tasks/TaskListPanel';
import { useStopTask } from './tasks/useStopTask';
import { buildTasks, taskKey, useSessionBash, type TaskEntry } from './tasks/taskList';
import { keepClaudeScreens, noteClaudeScreenSessions, pasteIntoClaudeScreen, useClaudeScreenOutput } from './terminal/ClaudeScreen';
import { TerminalPanel } from './terminal/TerminalPanel';
import { switchTerminalMode } from './terminal/terminalMode';
import { PromptsDialog } from './prompts/PromptsDialog';
import { RemoteSettingsDialog } from './remote/RemoteSettingsDialog';
import { McpSettingsDialog } from './mcp/McpSettingsDialog';
import { onOpenMcpSettings } from './mcp/openMcpSettings';
import { PreviewPane } from './preview/PreviewPane';
import { columnShortcut, useShortcutKeys, useShortcuts } from './layout/shortcuts';
import { TitleBar } from './layout/TitleBar';
import { useAppUpdate } from './layout/AppUpdate';
import { TooltipLayer } from './layout/Tooltip';
import { useNotifications } from './notifications/useNotifications';
import { setCursor } from './editor/cursorStore';
import { rangeQuestionText, restartRequestText, shownStep, stepQuestionText, type Walkthrough, type WalkthroughStep } from '@shared/walkthrough';
import type { RangeQuestion } from './review/LineComments';
import { useOpenWalkthroughTarget } from './walkthrough/openWalkthrough';
import { useWalkthroughs } from './walkthrough/useWalkthroughs';
import { WalkthroughBand } from './walkthrough/WalkthroughBand';
import { CommentDialog } from './walkthrough/CommentDialog';
import type { WalkthroughControls } from './walkthrough/WalkthroughZone';
import { MobileBar } from './mobile/MobileBar';
import { RemoteBrowser } from './preview/RemoteBrowser';
import { ContextMenu } from './explorer/ContextMenu';
import { isRemoteMode, onRemoteResync, rememberSelected, rememberedSelected } from './remote/mode';
import { MobileTabs, MobileWaiting, type MobileTab } from './mobile/MobileTabs';
import { useMobileLayout } from './mobile/useMobileLayout';

const NO_COMMENTS: ReviewComment[] = [];
const NO_CHANGES: Record<string, FileChange> = {};
const NO_SESSIONS: SessionSummary[] = [];
const NO_FOLDERS: string[] = [];
// ウォークスルーを始めてからこの間に届いたファイルの変更は、始める前の Claude の書き込みとみなす（変更の知らせは少し遅れて届く）
const WALK_STALE_GRACE_MS = 3000;

type SidePanel = 'files' | 'search' | 'scm' | 'tasks' | 'checklist' | 'context' | 'mcp';
// サイドパネルの切り替え（左端に縦に並べるアイコン）。名前（パネルの上の見出し）と説明（ツールチップ）は panelLabel・panelTitle で読む
const SIDE_PANELS: { id: SidePanel; Icon: IconComponent }[] = [
  { id: 'files', Icon: FilesIcon },
  { id: 'search', Icon: SearchIcon },
  { id: 'scm', Icon: BranchIcon },
  { id: 'tasks', Icon: TasksIcon },
  { id: 'checklist', Icon: ChecklistIcon },
  { id: 'context', Icon: ContextIcon },
  { id: 'mcp', Icon: McpIcon },
];
const panelLabel = (id: SidePanel) => t(`app.sidePanel.${id}Label`);
const panelTitle = (id: SidePanel) => t(`app.sidePanel.${id}Title`);

let revealSeq = 0;

// エディタの代わりに出す差分。ステージ済み・未ステージの変更か、ブランチの変更（基点 ↔ 作業ツリー）
type DiffView = { source: 'scm'; path: string; staged: boolean } | { source: 'branch'; path: string };
// エディタの場所に出すもの。差分か、タスク（サブエージェントなど）の中身か、チェックリストのカード
type CenterView = DiffView | { source: 'task'; ref: TaskRef } | { source: 'preview' } | { source: 'card'; listId: string; cardId: string };

const COLUMNS: Column[] = ['sessions', 'claude', 'side'];

// アーカイブ済みのセッションのチャットを会話ログから読む。スマホの画面では、最後の limit 個ほどのイベントだけ
async function readArchived(id: string, limit: number): Promise<ChatState> {
  const events = await (isRemoteMode() ? window.tanacode.sessions.history(id, limit) : window.tanacode.sessions.history(id));
  return { ...chatFromEvents(events), status: 'not-started' };
}

export function App() {
  const sessions = useSessions();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 一覧にある（アーカイブしていない）セッション。一覧から消えたセッションの値は、セッションごとの値から捨てる（useSessionValues）
  const listedKey = sessions ? sessions.filter((s) => !s.archived).map((s) => s.id).join(',') : null;
  const listedIds = useMemo(() => (listedKey === null ? null : new Set(listedKey ? listedKey.split(',') : [])), [listedKey]);
  // セッションごとの値は全セッションの分を持つが、App を描き直すのは選択中のセッションの値が変わったときだけ
  const { chatOf: eventChatOf, partials, load, loadEarlier, reset: resetChat } = useSessionChats(selectedId, listedIds);
  // 動いているセッションのチャットの状態は、main が持つ状態（一覧の state）から決める（main が 1 つだけ持つ。設計書 7 節）
  const stateKey = (sessions ?? []).map((s) => `${s.id}:${s.state}`).join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sessionStates = useMemo(() => new Map((sessions ?? []).map((s) => [s.id, s.state])), [stateKey]);
  const chatOf = useCallback(
    (id: string | null) => withStatus(eventChatOf(id), id ? sessionStates.get(id) : null),
    [eventChatOf, sessionStates],
  );
  const pendingSends = usePendingSends(chatOf);
  // 時刻を指定して送信（予約）したメッセージ（すべてのセッションの分）
  const scheduled = useScheduledMessages();
  const selectedScheduled = useMemo(() => (selectedId ? scheduledOf(scheduled, selectedId) : []), [scheduled, selectedId]);
  const { questionOf, load: loadQuestion } = useSessionQuestions(selectedId, listedIds);
  const { permissionOf, load: loadPermission } = useSessionPermissions(selectedId, listedIds);
  const { elicitationOf, load: loadElicitation } = useSessionElicitations(selectedId, listedIds);
  const { workflowsOf, load: loadWorkflows } = useSessionWorkflows(selectedId, listedIds);
  const { subagentsOf, load: loadSubagents } = useSessionSubagents(selectedId, listedIds);
  const { bashOf, load: loadBash } = useSessionBash(selectedId, listedIds);
  const { knowledgeOf, load: loadKnowledge } = useSessionKnowledge(selectedId, listedIds);
  const { statusLineOf, load: loadStatusLine } = useSessionStatusLine(selectedId, listedIds);
  const { listsOf: checklistsOf, load: loadChecklists, unread: checklistUnread } = useChecklists(selectedId, listedIds);
  const columns = useColumnWidths();
  const [notifications, setNotifications] = useNotifications();
  const claudeVersion = useClaudeVersion();
  const claudeVerified = useVerifiedClaudeVersion();
  const appUpdate = useAppUpdate();
  // つまみに渡す関数は、カラムごとに同じものを使う（つまみを、幅が変わったときだけ描き直す）
  const { resize: resizeColumn, reset: resetColumn } = columns;
  const resizeHandlers = useMemo(
    () => new Map(COLUMNS.map((column) => [column, { onResize: (w: number) => resizeColumn(column, w), onReset: () => resetColumn(column) }])),
    [resizeColumn, resetColumn],
  );
  const resizer = (column: Column) => <Resizer width={columns.widths[column]} {...resizeHandlers.get(column)!} onEnd={columns.save} />;
  // 新規セッションの画面を出している。back: キャンセルで戻るセッション / cwd: 最初に選んでおくフォルダ
  // restore: 始められなかった指示（worktree を作れなかった）。新規セッションの画面の入力欄に戻す
  const [composing, setComposing] = useState<{ back: string | null; cwd: string | null; restore?: PendingSend } | null>(null);
  // 新規セッションの画面で選んでいるフォルダを、右パネルとエディタで開いたもの（id はセッションの id と同じように使える）。
  // added: ワークスペースに追加したフォルダ（始めるときにセッションへ渡す）
  const [draft, setDraft] = useState<{ id: string; cwd: string; added: string[] } | null>(null);
  const [workspaces, setWorkspaces] = useState<Record<string, WorkspaceInfo>>({});
  // エディタのタブはフォルダ単位。同じフォルダのセッション間では共有する
  const [editors, setEditors] = useState<Record<string, EditorState>>({});
  // エディタの下のターミナルパネル（シェル）を開いている
  const [terminalOpen, setTerminalOpen] = useState(false);
  const showShell = useCallback(() => setTerminalOpen(true), []);
  const closeShell = useCallback(() => setTerminalOpen(false), []);
  const toggleShell = useCallback(() => setTerminalOpen((open) => !open), []);
  // チャットを見ている間も、Claude Code の画面の出力を受け取っておく（ターミナルモードにしたとき、さかのぼって読める）
  useClaudeScreenOutput();
  // 左から 3 番目のペイン
  const [sidePanel, setSidePanel] = useState<SidePanel>('files');
  const [diffView, setDiffView] = useState<CenterView | null>(null);
  // アプリ内ブラウザで Claude に許す先のダイアログ（メニューから開く）
  // メニューの「Claude に送る文…」
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [mcpSettingsOpen, setMcpSettingsOpen] = useState(false);
  const [remoteSettingsOpen, setRemoteSettingsOpen] = useState(false);
  // ウォークスルーを GitHub の PR に載せる下見のダイアログ（どのセッションのものか）
  const [commenting, setCommenting] = useState<string | null>(null);
  // セッションごとの、コードに付けた Claude へのコメント（次の送信で一緒に送る）
  const [comments, setComments] = useState<Record<string, ReviewComment[]>>({});
  const [quickOpen, setQuickOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  // worktree のセッションをアーカイブ・一覧から削除するときの確認（worktree を残すか消すか）
  const [worktreeDialog, setWorktreeDialog] = useState<{ id: string; action: 'archive' | 'remove' } | null>(null);
  // worktree の片付け（アーカイブ済みのセッションの、残っている worktree と控え）
  const [worktreeCleanup, setWorktreeCleanup] = useState(false);
  const openWorktreeCleanup = useCallback(() => setWorktreeCleanup(true), []);
  // 設定ファイルの管理ダイアログ（チャットの入力欄の下と新規セッションの画面の選択欄から開く）
  const settingsFilesOpen = useSettingsFilesDialogOpen();
  const profilesDialog = useProfilesDialog();
  // 見ているアーカイブ済みセッションのチャット（再開せずに会話ログから作る）。長い会話のチャットは大きいので、見ている 1 つだけ持つ
  const [archivedChat, setArchivedChat] = useState<{ id: string; chat: ChatState } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selected = sessions?.find((s) => s.id === selectedId) ?? null;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  // ターミナルモードとチャットを切り替える。裏のタスクが動いているかは、main が切り替えで見るものと同じ数（一覧の backgroundTasks）で決める。
  // いつも同じ関数を渡す（チャットを、関係の無い描き直しのたびに描き直さない）
  const toggleTerminalMode = useCallback(() => {
    const session = selectedRef.current;
    if (session) void switchTerminalMode(session, (session.backgroundTasks ?? 0) > 0);
  }, []);
  const liveChat = chatOf(selectedId);
  const chat = selected?.archived && liveChat.status === 'not-started' && archivedChat?.id === selected.id ? archivedChat.chat : liveChat;
  // 右パネル・エディタで扱うもの。選んでいるセッションか、新規セッションの画面で選んでいるフォルダ
  const viewId = selected?.id ?? draft?.id ?? null;
  // ブラウザとターミナルの持ち主。セッションを見ているときはそのセッション。新規セッションの画面では、いま開いているフォルダ（どのセッションにも紐づかず、画面を閉じると一緒に閉じる）
  const draftToolId = composing && draft && draft.cwd === composing.cwd ? draft.id : null;
  const toolId = selected ? (selected.archived ? null : selected.id) : draftToolId;
  const cwd = selected?.cwd ?? draft?.cwd ?? null;
  // worktree で始めたセッションには、worktree のフォルダができる前に移る。できるまで、フォルダを読むもの（エクスプローラー・ソース管理・検索・ターミナル）は待つ
  const folderWait = pendingFolder(selected);
  const folderWaitLabel = folderWait && preparingLabel(folderWait);
  // エディタを出すフォルダ（と、ファイルを読み書きするセッション）。新規セッションの画面に移った直後は、フォルダを開き終えるまで
  // 見ているフォルダが無くなるが、同じフォルダなら前のものを出し続ける（エディタを作り直すと、保存していない変更が消えるため）
  const lastEditorHost = useRef<{ id: string; cwd: string } | null>(null);
  const prevHost = lastEditorHost.current;
  const editorHost =
    viewId && cwd
      ? prevHost?.id === viewId && prevHost.cwd === cwd
        ? prevHost
        : { id: viewId, cwd }
      : composing && composing.cwd === prevHost?.cwd
        ? prevHost
        : null;
  lastEditorHost.current = editorHost;
  const editor = (editorHost && editors[editorHost.cwd]) || EMPTY_EDITOR;
  const workspace = viewId ? workspaces[viewId] : undefined;
  // ワークスペースに追加したフォルダ。一覧が届くたびに配列が作り直されるので、中身が同じなら同じ配列を使う（エクスプローラーを描き直さない）
  const addedKey = (selected ? (selected.addedFolders ?? NO_FOLDERS) : (draft?.added ?? NO_FOLDERS)).join('\0');
  const addedFolders = useMemo(() => (addedKey ? addedKey.split('\0') : NO_FOLDERS), [addedKey]);
  // Claude がフォルダの外で読んだ・書いたもの（リポジトリとファイル）。同じく、中身が同じなら同じ配列を使う
  const readFoldersKey = (selected?.readFolders ?? NO_FOLDERS).join('\0');
  const readFolders = useMemo(() => (readFoldersKey ? readFoldersKey.split('\0') : NO_FOLDERS), [readFoldersKey]);
  const readFilesKey = (selected?.readFiles ?? NO_FOLDERS).join('\0');
  const readFiles = useMemo(() => (readFilesKey ? readFilesKey.split('\0') : NO_FOLDERS), [readFilesKey]);
  // このセッションで Claude Code が読み込む設定ファイル（エクスプローラーのいちばん下に並べる）
  const claudeSettings = useClaudeSettings(viewId, cwd, selected?.settingsFile ?? null);
  // フォルダを追加・外せるか（アーカイブしたセッションと、worktree の準備を待っている間は変えない）
  const canEditFolders = !!viewId && !selected?.archived && !folderWait;
  // 選択中のセッションのタスク。ほかのセッションのタスクが動いても、ここは変わらない（stableRuns で参照が保たれる）
  const subagents = subagentsOf(selectedId);
  const workflows = workflowsOf(selectedId);
  const bashTasks = bashOf(selectedId);
  const tasks = useMemo(() => buildTasks(chat.items, subagents, workflows, bashTasks, chat.earlier?.targets), [chat.items, chat.earlier, subagents, workflows, bashTasks]);
  const activeTaskKey = diffView?.source === 'task' ? taskKey(diffView.ref) : null;
  // 入力欄の上に出すのは実行中のものだけ。終わったものはサイドパネルの「タスク」で見る
  const { stopping: stoppingTasks, stop: stopTask } = useStopTask(selectedId);
  const trayTasks = useMemo(() => tasks.filter((t) => t.state === 'running'), [tasks]);
  // 実行中を先に、それぞれ新しい順
  const allTasks = useMemo(() => [...tasks].sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running')), [tasks]);
  // タスクを開いたら、サイドパネルも「タスク」にして、一覧でそのタスクを選んだ状態にする（どこから開いても同じ）
  const openTask = useCallback((ref: TaskRef) => {
    setDiffView({ source: 'task', ref });
    setSidePanel('tasks');
  }, []);
  // 選択中のセッションのチェックリスト。カードを開いたら、サイドパネルも「チェックリスト」にする（チャットの知らせなど、どこから開いても同じ）
  const checklists = checklistsOf(selectedId);
  const activeCardId = diffView?.source === 'card' ? diffView.cardId : null;
  const openCard = useCallback((listId: string, cardId: string) => {
    setDiffView({ source: 'card', listId, cardId });
    setSidePanel('checklist');
  }, []);
  useOpenChecklistCard((target: CardTarget) => {
    if ('listId' in target) return openCard(target.listId, target.cardId);
    const key = target.list.normalize('NFKC').trim().toLowerCase();
    const list = checklists.find((l) => !l.deletedAt && l.name.normalize('NFKC').trim().toLowerCase() === key);
    const card = list?.cards.find((c) => c.number === target.number);
    if (list && card) openCard(list.id, card.id);
    else setSidePanel('checklist');
  });
  // 新規セッションの画面で付けたコメントは、最初の指示と一緒に送る
  const sessionComments = (viewId && comments[viewId]) || NO_COMMENTS;
  const setSessionComments = useCallback(
    (update: (list: ReviewComment[]) => ReviewComment[]) => {
      if (viewId) setComments((prev) => ({ ...prev, [viewId]: update(prev[viewId] ?? []) }));
    },
    [viewId],
  );
  const addComment = useCallback((c: ReviewComment) => setSessionComments((list) => [...list, c]), [setSessionComments]);
  const removeComment = useCallback((id: string) => setSessionComments((list) => list.filter((c) => c.id !== id)), [setSessionComments]);
  const git = useGitState(folderWait ? null : viewId, cwd);
  const [scmView, setScmView] = useScmView();
  // このブランチの基点から作業ツリーまでの変更（エディタ・エクスプローラーの印と、ソース管理の「ブランチの変更」）
  const branchChanges = git.state?.isRepo ? git.state.branchChanges : null;
  const changes = branchChanges?.files ?? NO_CHANGES;
  const marks = useMemo(() => gitMarks(git.state), [git.state]);
  const gitCount = git.state?.isRepo ? git.state.entries.length : 0;
  const editorsRef = useRef(editors);
  editorsRef.current = editors;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  // ターミナルモードの TUI がメニューを出している間は、ボタンから貼るものを預かる（ClaudeScreen）
  useEffect(() => noteClaudeScreenSessions(sessions ?? []), [sessions]);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const initialized = useRef(false);
  useEffect(() => {
    if (!sessions || initialized.current) return;
    initialized.current = true;
    sessions.filter((s) => s.running).forEach((s) => load(s.id));
    // スマホでは、読み込み直す前に見ていたセッションに戻す（まだあれば）
    const remembered = isRemoteMode() ? rememberedSelected() : null;
    const first = (remembered && sessions.some((s) => s.id === remembered) ? remembered : null) ?? sessions.find((s) => !s.archived)?.id ?? null;
    setSelectedId(first);
    // アクティブなセッションが無ければ、新規セッションの画面から始める
    if (!first) setComposing({ back: null, cwd: sessions[0]?.worktree?.root ?? sessions[0]?.cwd ?? null });
  }, [sessions, load]);

  // エディタのフォルダが変わる（エディタを作り直し、保存していない変更が消える）操作は、その前に確かめる。
  // 保存していない変更があれば「保存して移る・保存せずに移る・やめる」を聞き、やめたら移らない。無いか、同じフォルダのままならすぐ移る。
  // next: 移った先のエディタのフォルダ（分からないときは null。変わるものとして扱う）
  const editorRef = useRef<EditorHandle>(null);
  const editorCwdRef = useRef<string | null>(null);
  editorCwdRef.current = editorHost?.cwd ?? null;
  // files: 保存していないファイル（衝突中のものを除く）/ conflicts: ディスク側でも変わったもの
  const [leaving, setLeaving] = useState<{ files: string[]; conflicts: string[]; proceed: () => void } | null>(null);
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;
  const leaveEditorThen = useCallback((next: string | null, proceed: () => void) => {
    const current = editorCwdRef.current;
    const editor = current !== null && current !== next ? editorRef.current : null;
    const unsaved = editor?.unsaved() ?? [];
    // 確かめている間に別の移り先を頼まれたら、新しいほうを確かめる
    if (unsaved.length > 0) {
      const conflicts = editor!.conflicts();
      return setLeaving({ files: unsaved.filter((path) => !conflicts.includes(path)), conflicts, proceed });
    }
    setLeaving(null);
    proceed();
  }, []);
  const finishLeaving = useCallback(() => {
    const pending = leavingRef.current;
    setLeaving(null);
    pending?.proceed();
  }, []);
  const saveAndLeave = useCallback(async () => {
    await saveForLeaving(editorRef.current);
    finishLeaving();
  }, [finishLeaving]);
  // 移らない。衝突中のファイルがあれば、そのファイルをエディタで開く（どちらを残すかを選ぶ知らせを見せる）。
  // ダイアログを出したあと（「保存して移る」で保存しようとしたときなど）に衝突が分かったものも開けるよう、今のエディタに聞く
  const stayInFolder = useCallback(() => {
    const conflict = editorRef.current?.conflicts()[0] ?? leavingRef.current?.conflicts[0];
    const dir = editorCwdRef.current;
    setLeaving(null);
    if (!conflict || !dir) return;
    setDiffView(null);
    setEditors((prev) => ({ ...prev, [dir]: { ...(prev[dir] ?? EMPTY_EDITOR), activePath: conflict } }));
  }, []);

  const showSession = useCallback((id: string | null) => {
    setComposing(null);
    setSelectedId(id);
  }, []);
  const select = useCallback(
    (id: string | null) => leaveEditorThen(folderOfSession(sessionsRef.current, id), () => showSession(id)),
    [leaveEditorThen, showSession],
  );

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  // スマホでは、見ているセッションを手元に控える（読み込み直したときに戻すため）
  useEffect(() => {
    if (selectedId && isRemoteMode()) rememberSelected(selectedId);
  }, [selectedId]);
  // 新規セッションの画面を出す。フォルダは画面の中で選ぶ（見ていたセッションのフォルダを選んでおく）
  const startComposing = useCallback(() => {
    const list = sessionsRef.current ?? [];
    const back = selectedIdRef.current;
    // worktree のセッションなら、元のフォルダ（worktree の中で、また worktree を作らないように）
    const folderOf = (s: SessionSummary | undefined) => s?.worktree?.root ?? s?.cwd;
    const cwd = folderOf(list.find((s) => s.id === back)) ?? folderOf(list[0]) ?? null;
    // 新規セッションの画面を出していれば、そのまま（フォルダも変えない）
    const next = composingRef.current ? composingRef.current.cwd : cwd;
    leaveEditorThen(next, () => {
      setComposing((prev) => prev ?? { back, cwd });
      setSelectedId(null);
    });
  }, [leaveEditorThen]);

  const changeComposingCwd = useCallback(
    (dir: string) => leaveEditorThen(dir, () => setComposing((prev) => (prev ? { ...prev, cwd: dir } : prev))),
    [leaveEditorThen],
  );

  // 新規セッションの画面で選んでいるフォルダを開く。フォルダを変えたり画面を閉じたりしたら閉じる
  const composingCwd = composing?.cwd ?? null;
  useEffect(() => {
    if (!composingCwd) return;
    let alive = true;
    let id: string | null = null;
    window.tanacode.folders.open(composingCwd).then(
      (opened) => {
        if (!alive) return window.tanacode.folders.close(opened);
        id = opened;
        setDraft({ id: opened, cwd: composingCwd, added: [] });
      },
      () => {},
    );
    return () => {
      alive = false;
      if (id) window.tanacode.folders.close(id);
      setDraft(null);
    };
  }, [composingCwd]);

  useEffect(() => window.tanacode.sessions.onSelect(select), [select]);
  useEffect(() => window.tanacode.sessions.onNew(startComposing), [startComposing]);

  // 選んだセッションの、待っている質問・許可の確認・タスク・読んだファイルなどを読む。fresh: 手元の値があっても読んだ値で置き換える
  const loadSelected = useCallback(
    (sessionId: string, fresh: boolean) => {
      loadQuestion(sessionId, fresh);
      loadPermission(sessionId, fresh);
      loadElicitation(sessionId, fresh);
      loadWorkflows(sessionId);
      loadSubagents(sessionId);
      loadBash(sessionId);
      loadKnowledge(sessionId, fresh);
      loadStatusLine(sessionId, fresh);
      loadChecklists(sessionId);
    },
    [loadQuestion, loadPermission, loadElicitation, loadWorkflows, loadSubagents, loadBash, loadKnowledge, loadStatusLine, loadChecklists],
  );
  useEffect(() => {
    window.tanacode.sessions.focus(selectedId);
    // スマホの画面では、開いていないセッションの読んだファイル・ステータスラインなどの知らせは届かない（remote-host）ので、選んだら置き換える
    if (selectedId) loadSelected(selectedId, isRemoteMode());
  }, [selectedId, loadSelected]);
  // スマホの画面で、つなぎ直したとき（切れていた間の知らせは届いていない）。開いているセッションの分を読み直す（画面は読み込み直さない）
  useEffect(
    () =>
      onRemoteResync(() => {
        const id = selectedIdRef.current;
        window.tanacode.sessions.focus(id);
        if (id) {
          loadSelected(id, true);
          load(id);
        }
      }),
    [loadSelected, load],
  );

  // Claude がアプリ内ブラウザを操作し始めたセッション（帯が消えるまで）と、見ていない間に操作したセッション
  const browsing = useRef(new Set<string>());
  const browsedUnseen = useRef(new Set<string>());
  // 見ていない間に、Claude がウォークスルーで場所を示したセッション
  const walkedUnseen = useRef(new Set<string>());
  // 人が、Claude が前に示した場所を見ているか（Claude が次を示したときに追従するか）。描くたびに決める
  const viewingWalkRef = useRef(false);
  // Claude がウォークスルーで場所を示した。見ているセッションで、始めたときか、人が前に示した場所を見ていたら、その場所を開く。
  // 人が自分で別のファイルや画面を開いていたら動かさない（エディタの場所の上の帯から戻れる）
  const walkthroughs = useWalkthroughs((sessionId: string, walk: Walkthrough, prev: Walkthrough | null) => {
    if (sessionId !== selectedIdRef.current) {
      walkedUnseen.current.add(sessionId);
      return 'unseen';
    }
    if (prev && prev.id === walk.id && !viewingWalkRef.current) return 'band';
    showStepRef.current(shownStep(walk));
    return 'moved';
  });
  const walksRef = useRef(walkthroughs);
  walksRef.current = walkthroughs;

  // セッションを切り替えたら、エディタの場所は閉じる。見ていない間に Claude がブラウザを操作したセッションなら、ブラウザを開く。
  // 見ていない間に Claude がウォークスルーで場所を示したセッションなら、その場所を開く
  useEffect(() => {
    setDiffView(viewId && browsedUnseen.current.delete(viewId) ? { source: 'preview' } : null);
    const walk = viewId && walkedUnseen.current.delete(viewId) ? walksRef.current[viewId] : null;
    if (walk?.open) showStepRef.current(shownStep(walk));
  }, [viewId]);

  // Claude によるアプリ内ブラウザの操作。そのセッションを見ているときだけ、操作を始めたときにエディタの場所にブラウザを開く
  // （閉じても、続けて操作している間は開き直さない）。見ていないセッションは裏で動かし、戻ったときに開く
  useEffect(() => {
    const offActivity = window.tanacode.browser.onActivity(({ sessionId, active }) => {
      if (!active) {
        browsing.current.delete(sessionId);
        return;
      }
      if (browsing.current.has(sessionId)) return;
      browsing.current.add(sessionId);
      if (sessionId === selectedIdRef.current) setDiffView({ source: 'preview' });
      else browsedUnseen.current.add(sessionId);
    });
    const offPrompts = window.tanacode.prompts.onOpen(() => setPromptsOpen(true));
    const offMcpSettings = window.tanacode.mcpSettings.onOpen(() => setMcpSettingsOpen(true));
    const offRemoteSettings = window.tanacode.remote.onOpen(() => setRemoteSettingsOpen(true));
    // 画面の中から開くよう頼まれた（アプリ内ブラウザの帯の 1Password の案内）
    const offMcpSettingsInPage = onOpenMcpSettings(() => setMcpSettingsOpen(true));
    return () => {
      offActivity();
      offPrompts();
      offMcpSettings();
      offRemoteSettings();
      offMcpSettingsInPage();
    };
  }, []);

  // Claude がユーザーに操作を頼んだ（ask_user_to_act）。見ているセッションならブラウザを開き、見ていなければ戻ったときに開く。
  // 頼まれたときの通知をクリックしたら、そのセッションを選んでブラウザを開く（閉じていても開き直す）。
  // 画面を作り直したとき（ウィンドウを閉じて開き直した）は、今頼まれているセッションも同じに扱う
  useEffect(() => {
    const open = (sessionId: string) => {
      if (sessionId === selectedIdRef.current) setDiffView({ source: 'preview' });
      else browsedUnseen.current.add(sessionId);
    };
    void window.tanacode.browser.asks().then((list) => list.forEach((c) => c.ask && open(c.sessionId)));
    const offAsk = window.tanacode.browser.onAsk(({ sessionId, ask }) => ask && open(sessionId));
    const offShow = window.tanacode.browser.onShow((sessionId) => {
      open(sessionId);
      select(sessionId);
    });
    return () => {
      offAsk();
      offShow();
    };
  }, [select]);

  // アーカイブしていないセッションと、新規セッションの画面のフォルダ（ブラウザのタブを持っておくもの。消した・アーカイブしたセッション、閉じた画面のタブは閉じる）
  const liveKey = [...(sessions ?? []).filter((s) => !s.archived).map((s) => s.id), ...(draftToolId ? [draftToolId] : [])].join(',');
  const liveSessionIds = useMemo(() => (liveKey ? liveKey.split(',') : []), [liveKey]);
  // 一覧から消した・アーカイブしたセッションの、ターミナルモードの画面（xterm）を片付ける（一覧を読む前は片付けない）
  useEffect(() => {
    if (sessions) keepClaudeScreens(liveSessionIds);
  }, [sessions, liveSessionIds]);

  useEffect(() => {
    if (!viewId || workspaces[viewId]) return;
    void window.tanacode.workspace.info(viewId).then((info) => setWorkspaces((prev) => ({ ...prev, [viewId]: info })));
  }, [viewId, workspaces]);

  // アーカイブ済みセッションを選んだら、会話ログから読む。ほかのセッションに移ったり、再開したりしたら捨てる（もう一度選んだら読み直す）
  const archivedId = selected?.archived ? selected.id : null;
  // スマホの画面で読む、会話の最後のイベントの数
  const archivedLimit = useRef(REMOTE_CHAT_EVENTS);
  useEffect(() => {
    setArchivedChat(null);
    if (!archivedId) return;
    let current = true;
    archivedLimit.current = REMOTE_CHAT_EVENTS;
    void readArchived(archivedId, archivedLimit.current).then((chat) => {
      // 読み終える前に別のセッションに移っていたら、古い返事で上書きしない
      if (current) setArchivedChat({ id: archivedId, chat });
    });
    return () => {
      current = false;
    };
  }, [archivedId]);
  // 前の会話を読み足す（スマホの画面）
  const showsArchived = chat === archivedChat?.chat;
  const loadEarlierChat = useCallback(async () => {
    const id = selectedIdRef.current;
    if (!id) return;
    if (!showsArchived) return loadEarlier(id);
    const limit = archivedLimit.current * 2;
    const next = await readArchived(id, limit);
    if (selectedIdRef.current !== id) return;
    archivedLimit.current = limit;
    setArchivedChat((prev) => (prev?.id === id ? { id, chat: next } : prev));
  }, [showsArchived, loadEarlier]);

  // セッションを開く（止まっていれば再開する）。開けなかったら理由を出す（登録した設定ファイルが読めないときなど）。
  // 一覧が更新されるたびに開き直すので、同じ理由は 1 回だけ出す
  const openFailures = useRef(new Map<string, string>());
  const openSession = useCallback((id: string) => {
    void window.tanacode.sessions
      .open(id)
      .then(() => openFailures.current.delete(id))
      .catch((error: unknown) => {
        const message = errorMessage(error);
        if (openFailures.current.get(id) === message) return;
        openFailures.current.set(id, message);
        window.alert(t('app.session.openFailed', { error: message }));
      });
  }, []);

  // アーカイブすると Claude Code は止まるが、終了の知らせ（process-exit）は届かない（main がランタイムを先に片付けるため）。
  // 動いていたときのチャットのままだと、戻したあとも待機中に見え、送った指示が届かずに消える。
  // アプリを起動し直したときと同じく起動前に戻し、アーカイブ中は会話ログから読み、戻したあとは選んだ時点で再開する
  useEffect(() => {
    for (const s of sessions ?? []) if (s.archived && chatOf(s.id).status !== 'not-started') resetChat(s.id);
  }, [sessions, chatOf, resetChat]);

  // このアプリの起動後にまだ動かしていないセッションは、選んだ時点で再開する
  useEffect(() => {
    if (selected && !selected.archived && !selected.running && chat.status === 'not-started') {
      openSession(selected.id);
    }
  }, [selected, chat.status, openSession]);

  const updateEditor = useCallback((dir: string, fn: (state: EditorState) => EditorState) => {
    setEditors((prev) => withEditor(prev, dir, fn));
  }, []);

  // line を渡すと、ディスクから読み直したうえでその行を表示する（Claude Code の編集直後に開くため）。
  // エディタの場所に差分・タスク・ブラウザを出していたら閉じて、エディタを見せる
  const openFile = useCallback(
    async (path: string, line?: number) => {
      if (!viewId || !cwd) return;
      setDiffView(null);
      if (!line && editorsRef.current[cwd]?.files.some((f) => f.path === path)) {
        updateEditor(cwd, (s) => ({ ...s, activePath: path }));
        // 開いているファイルも、ディスクから読み直す（変更の知らせを取りこぼしていても、開き直せば今の中身になる）。
        // 保存していない変更があれば、読み直さない
        if (editorCwdRef.current === cwd && editorRef.current?.unsaved().includes(path)) return;
        const content = await window.tanacode.workspace.readFile(viewId, path).catch(() => null);
        if (!content) return;
        updateEditor(cwd, (s) => withOpenFile(s, path, content));
        return;
      }
      const content = await window.tanacode.workspace.readFile(viewId, path).catch(() => null);
      if (!content) return;
      updateEditor(cwd, (s) => ({
        files: withFile(s.files, path, content),
        activePath: path,
        reveal: line ? { path, line, seq: ++revealSeq } : s.reveal,
      }));
    },
    [viewId, cwd, updateEditor],
  );

  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;

  // フォルダの中のファイルは相対パスで、外のファイル（Claude が送ったものなど）は絶対パスのままエディタで開く
  const openAbsolute = useCallback(
    (absPath: string, line?: number) => {
      if (!cwd) return;
      void openFile(absPath.startsWith(`${cwd}/`) ? absPath.slice(cwd.length + 1) : absPath, line);
    },
    [cwd, openFile],
  );

  // root の中で変わったファイル（root からの相対パス）を、開いているタブから読み直す。タブはフォルダ単位で、
  // フォルダの中のファイルは相対パス、外のファイル（ワークスペースに追加したフォルダのものなど）は絶対パスで持つ
  const reloadFiles = useCallback(
    (root: string, paths: ReadonlySet<string>) => {
      for (const [dir, state] of Object.entries(editorsRef.current)) {
        const sessionId = sessionsRef.current?.find((s) => s.cwd === dir)?.id ?? (draftRef.current?.cwd === dir ? draftRef.current.id : undefined);
        if (!sessionId) continue;
        for (const file of state.files) {
          const abs = file.path.startsWith('/');
          const rel = !abs && dir === root ? file.path : abs && file.path.startsWith(`${root}/`) ? file.path.slice(root.length + 1) : null;
          if (rel === null || !paths.has(rel)) continue;
          void window.tanacode.workspace
            .readFile(sessionId, file.path)
            .then((content) =>
              updateEditor(dir, (s) => withOpenFile(s, file.path, content)),
            )
            .catch(() => {});
        }
      }
    },
    [updateEditor],
  );

  // 開いているファイルがディスク上で変わったら読み直す（エディタのタブはフォルダ単位）
  useEffect(
    () => window.tanacode.workspace.onFilesChanged(({ root, paths }) => reloadFiles(root, new Set(paths))),
    [reloadFiles],
  );
  // スマホの画面で、つなぎ直したとき（切れていた間の変化は届いていない）。開いているファイルを全部読み直す
  useEffect(
    () =>
      onRemoteResync(() => {
        for (const [dir, state] of Object.entries(editorsRef.current)) {
          const sessionId = sessionsRef.current?.find((s) => s.cwd === dir)?.id ?? (draftRef.current?.cwd === dir ? draftRef.current.id : undefined);
          if (!sessionId) continue;
          for (const file of state.files) {
            void window.tanacode.workspace
              .readFile(sessionId, file.path)
              .then((content) => updateEditor(dir, (s) => withOpenFile(s, file.path, content)))
              .catch(() => {});
          }
        }
      }),
    [updateEditor],
  );

  // 開いているタブを main に知らせる。フォルダの監視では知らせが来ないもの（フォルダの外・out などの監視しないフォルダ・リンク越し）は、
  // main がファイルごとに見張る。タブを閉じたら、見張りもやめる
  const openTabsKey = Object.entries(editors)
    .map(([dir, s]) => [dir, ...s.files.map((f) => f.path)].join('\0'))
    .join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const openTabs = useMemo(() => Object.fromEntries(Object.entries(editors).map(([dir, s]) => [dir, s.files.map((f) => f.path)])), [openTabsKey]);
  useEffect(() => window.tanacode.workspace.watchOpenFiles(openTabs), [openTabs]);

  // ウォークスルーを始めたあとで、ステップのファイルがディスク側で変わった（ウォークスルーの id:パス）。示している位置がずれているかもしれない。
  // ステップのパスは、セッションのフォルダからの相対パスか、フォルダの外のファイルの絶対パス（外のファイルの知らせは、エディタで開いている間だけ届く）
  const [staleWalkFiles, setStaleWalkFiles] = useState<ReadonlySet<string>>(new Set());
  useEffect(
    () =>
      window.tanacode.workspace.onFilesChanged(({ root, paths }) => {
        const changed = new Set(paths.map((p) => `${root}/${p}`));
        const keys: string[] = [];
        for (const [sessionId, walk] of Object.entries(walksRef.current)) {
          const cwd = sessionsRef.current?.find((s) => s.id === sessionId)?.cwd;
          if (!cwd || Date.now() - walk.startedAt < WALK_STALE_GRACE_MS) continue;
          for (const step of walk.steps) if (changed.has(step.path.startsWith('/') ? step.path : `${cwd}/${step.path}`)) keys.push(`${walk.id}:${step.path}`);
        }
        if (keys.length > 0) setStaleWalkFiles((prev) => new Set([...prev, ...keys]));
      }),
    [],
  );

  // ワークスペースにフォルダを追加する（main がフォルダ選択のダイアログを出す）。セッションの一覧は main から届き直すので、
  // 新規セッションの画面のフォルダのときだけ、返ってきた一覧を覚える
  const addFolder = useCallback(() => {
    if (!viewId) return;
    window.tanacode.workspace.addFolder(viewId).then(
      (folders) => {
        if (folders) setDraft((d) => (d && d.id === viewId ? { ...d, added: folders } : d));
      },
      (error: unknown) => window.alert(t('app.sidePanel.addFolderFailed', { error: errorMessage(error) })),
    );
  }, [viewId]);
  // スマホの画面では、Mac のダイアログが無いので、最近使ったフォルダの一覧から選ぶ（Issue #464）
  const [recentFolderMenu, setRecentFolderMenu] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null);
  const addRecentFolder = useCallback(
    (folder: string) => {
      if (!viewId) return;
      window.tanacode.workspace.addRecentFolder(viewId, folder).then(
        (folders) => setDraft((d) => (d && d.id === viewId ? { ...d, added: folders } : d)),
        (error: unknown) => window.alert(t('app.sidePanel.addFolderFailed', { error: errorMessage(error) })),
      );
    },
    [viewId],
  );
  const removeFolder = useCallback(
    (folder: string) => {
      if (!viewId) return;
      window.tanacode.workspace.removeFolder(viewId, folder).then(
        (folders) => setDraft((d) => (d && d.id === viewId ? { ...d, added: folders } : d)),
        (error: unknown) => window.alert(t('app.sidePanel.removeFolderFailed', { error: errorMessage(error) })),
      );
    },
    [viewId],
  );
  // Claude が読んだリポジトリを、追加したフォルダに移す / Claude が読んだものを一覧から消す（一覧は main から届き直す）
  const keepReadFolder = useCallback(
    (folder: string) => {
      if (!viewId) return;
      window.tanacode.workspace
        .keepReadFolder(viewId, folder)
        .catch((error: unknown) => window.alert(t('app.sidePanel.addFolderFailed', { error: errorMessage(error) })));
    },
    [viewId],
  );
  const dismissRead = useCallback(
    (path: string) => {
      if (viewId) void window.tanacode.workspace.dismissRead(viewId, path);
    },
    [viewId],
  );

  const openBranchDiff = useCallback((path: string) => {
    setSidePanel('scm');
    setDiffView({ source: 'branch', path });
  }, []);

  // ウォークスルーのステップを出す場所。diff のステップは、ブランチで変わった（消していない）ファイルなら差分の画面、ほかはエディタ
  const inBranchDiff = useCallback(
    (step: WalkthroughStep) => step.view === 'diff' && !!branchChanges?.base.mergeBase && !!changes[step.path] && changes[step.path].kind !== 'deleted',
    [branchChanges, changes],
  );
  const showStep = useCallback(
    (step: WalkthroughStep) => {
      if (inBranchDiff(step)) openBranchDiff(step.path);
      else void openFile(step.path);
    },
    [inBranchDiff, openBranchDiff, openFile],
  );
  const showStepRef = useRef(showStep);
  showStepRef.current = showStep;

  // コメントを付けた場所を見せる。ブランチの変更にあるファイルなら差分、無ければエディタで開く
  const showComment = useCallback(
    (path: string, line: number) => {
      if (changes[path] && changes[path].kind !== 'deleted') openBranchDiff(path);
      else void openFile(path, line);
    },
    [changes, openBranchDiff, openFile],
  );

  // メニューバーの「移動」のショートカット（layout/shortcuts.ts）。エディタ・ブラウザ・ターミナルのタブと ⌘4 は、それぞれの欄が受け持つ。
  // ここは、ほかの欄が受けなかったもの。カラムが無い・何も無いときは何もしない（開きはしない）
  useShortcutKeys();
  useShortcuts((shortcut) => {
    if (shortcut !== 'toggleTerminal') return columnShortcut(shortcut);
    toggleShell();
    return true;
  });

  // ⌘P: ファイル名で開く / ⌘⇧F: 全文検索
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !viewId) return;
      const key = e.key.toLowerCase();
      if (key === 'p' && !e.shiftKey) {
        e.preventDefault();
        setQuickOpen(true);
      } else if (key === 'f' && e.shiftKey) {
        e.preventDefault();
        setSidePanel('search');
        requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [viewId]);

  const editorCwd = editorHost?.cwd ?? null;
  const editorId = editorHost?.id ?? null;
  const closeFile = useCallback(
    (path: string) => {
      if (!editorCwd) return;
      updateEditor(editorCwd, (s) => {
        const index = s.files.findIndex((f) => f.path === path);
        const files = s.files.filter((f) => f.path !== path);
        const activePath = path === s.activePath ? (files[Math.min(index, files.length - 1)]?.path ?? null) : s.activePath;
        return { ...s, files, activePath };
      });
    },
    [editorCwd, updateEditor],
  );

  // エクスプローラーで名前を変えた・ゴミ箱に入れたものに、開いているタブを合わせる（path はツリーの行のパス。フォルダならその中のファイルも）。
  // 保存していない変更は黙って失わない。名前を変える前には保存し（人に確かめる）、ゴミ箱に入れたときは、そのタブを開いたまま残す
  // （保存すると、ファイルを作り直す）。アーカイブしたセッションと、worktree の準備を待っている間は、ファイルを変えない
  const explorerFileOps = useMemo<ExplorerFileOps | undefined>(() => {
    if (!canEditFolders || !cwd) return undefined;
    const under = (path: string) => (p: string) => p === path || p.startsWith(`${path}/`);
    const unsavedUnder = (path: string) => (editorCwdRef.current === cwd ? (editorRef.current?.unsaved() ?? []) : []).filter(under(path));
    return {
      beforeRename: async (path) => {
        const unsaved = unsavedUnder(path);
        if (unsaved.length === 0) return true;
        if (!window.confirm(t('explorer.confirm.saveBeforeRename', { name: path.split('/').pop() ?? path }))) return false;
        await editorRef.current?.saveAll(unsaved).catch(() => {});
        if (unsavedUnder(path).length === 0) return true;
        window.alert(t('explorer.confirm.saveFailed'));
        return false;
      },
      renamed: (from, to) => {
        const moved = (p: string) => (under(from)(p) ? to + p.slice(from.length) : p);
        updateEditor(cwd, (s) => ({
          files: s.files.map((f) => ({ ...f, path: moved(f.path) })),
          activePath: s.activePath && moved(s.activePath),
          reveal: s.reveal && { ...s.reveal, path: moved(s.reveal.path) },
        }));
      },
      hasUnsaved: (path) => unsavedUnder(path).length > 0,
      trashed: (path) => {
        const keep = new Set(unsavedUnder(path));
        updateEditor(cwd, (s) => {
          const files = s.files.filter((f) => !under(path)(f.path) || keep.has(f.path));
          const index = s.files.findIndex((f) => f.path === s.activePath);
          const activePath = files.some((f) => f.path === s.activePath) ? s.activePath : (files[Math.min(index, files.length - 1)]?.path ?? null);
          return { ...s, files, activePath };
        });
      },
    };
  }, [canEditFolders, cwd, updateEditor]);

  // 選んだフォルダで Claude Code を起動し、最初の発言は起動が終わるのを待って送る。
  // worktree で始めるときも、Claude Code が worktree を作るのを待たずにそのセッションに移る（作っている間は、移った先に準備の段階が出る）
  const composingRef = useRef(composing);
  composingRef.current = composing;
  // 最後に worktree で始めたセッションと、そのときの新規セッションの画面の戻り先（作れなかったときに、画面を元に戻す）
  const worktreeStart = useRef<{ id: string; back: string | null } | null>(null);
  const startSession = useCallback(
    async (dir: string, text: string, attachments: string[], options: NewSessionOptions, pastes: string[] = [], asParent = false) => {
      // 新規セッションの画面でワークスペースに追加したフォルダも、一緒に渡す
      const added = draftRef.current?.cwd === dir ? draftRef.current.added : [];
      const id = await window.tanacode.sessions.create(dir, added.length > 0 ? { ...options, addedFolders: added } : options);
      pendingSends.send(id, text, attachments, pastes, asParent);
      if (options.worktree) worktreeStart.current = { id, back: composingRef.current?.back ?? null };
      // 始めている間に、新規セッションの画面でフォルダを変えた・画面を離れたなら、移らない（始めたセッションは一覧に出る）。
      // worktree で始めたセッションのフォルダは、worktree のフォルダ（エディタのフォルダが変わる）
      if (composingRef.current?.cwd === dir) leaveEditorThen(options.worktree ? null : dir, () => showSession(id));
    },
    [pendingSends.send, leaveEditorThen, showSession],
  );
  // worktree で始めたが、Claude Code が worktree を作れなかった（まだ信頼していないフォルダなど）。セッションは、もう一覧から消えている。
  // 新規セッションの画面に戻し、送るはずだった指示を入力欄に戻して、理由を出す（worktree なしで始め直すなど、その場でやり直せるように）
  const [startFailure, setStartFailure] = useState<string | null>(null);
  useEffect(
    () =>
      window.tanacode.sessions.onCreateFailed(({ id, cwd: dir, error }) => {
        const restore = pendingSends.take(id) ?? undefined;
        const viewing = selectedIdRef.current;
        const started = worktreeStart.current?.id === id ? worktreeStart.current : null;
        // 戻り先は、ほかのセッションを見ていればそのセッション、始めたセッションを見ていれば、始める前の戻り先
        const back = viewing && viewing !== id ? viewing : (started?.back ?? null);
        leaveEditorThen(dir, () => {
          setComposing((prev) => ({ back: prev ? prev.back : back, cwd: dir, restore }));
          setSelectedId(null);
        });
        setStartFailure(error);
      }),
    [pendingSends.take, leaveEditorThen],
  );
  // 理由のダイアログは、画面を戻してから出す（ダイアログが出ている間は、画面が描き直されない）
  useEffect(() => {
    if (startFailure === null) return;
    window.alert(t('sessions.newSession.startFailed', { error: startFailure }));
    setStartFailure(null);
  }, [startFailure]);
  // 最近使ったフォルダ（新しい順）。新規セッションの画面から外したフォルダは出さない
  const [hiddenFolders, hideFolder] = useHiddenFolders();
  const recentFolders = useMemo(() => listRecentFolders(sessions ?? [], hiddenFolders), [sessions, hiddenFolders]);

  // 子の部品（memo している）に渡す関数。描き直しのたびに作り直すと memo が効かないので固定する
  const statusKey = (sessions ?? []).map((s) => `${s.id}:${chatOf(s.id).status}`).join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const statuses = useMemo(() => new Map((sessions ?? []).map((s) => [s.id, chatOf(s.id).status])), [statusKey]);
  const statusOf = useCallback((id: string) => statuses.get(id) ?? 'not-started', [statuses]);
  const openImport = useCallback(() => setImporting(true), []);
  const closeCenter = useCallback(() => setDiffView(null), []);
  // 中央にアプリ内ブラウザを出す（ターミナルのリンクを ⌘ クリックしたとき）
  const showPreview = useCallback(() => setDiffView({ source: 'preview' }), []);
  // 一覧から消したセッションを見ていたら、ほかのセッションに移る
  const nextAfterRemoval = (id: string) => sessionsRef.current?.find((s) => s.id !== id && !s.archived)?.id ?? null;
  const forgetSession = useCallback(
    (id: string) => {
      pendingSends.drop(id);
      if (id === selectedIdRef.current) setSelectedId(nextAfterRemoval(id));
    },
    [pendingSends.drop],
  );
  const removeSession = useCallback(
    (id: string) => {
      const remove = () => {
        // worktree のセッションは、worktree をどうするかを聞いてから
        if (sessionsRef.current?.find((s) => s.id === id)?.worktree) {
          setWorktreeDialog({ id, action: 'remove' });
          return;
        }
        void window.tanacode.sessions.remove(id);
        forgetSession(id);
      };
      // 見ているセッションを消すと、ほかのセッションに移る。エディタのフォルダが変わるなら、消す前に確かめる
      if (id === selectedIdRef.current) leaveEditorThen(folderOfSession(sessionsRef.current, nextAfterRemoval(id)), remove);
      else remove();
    },
    [forgetSession, leaveEditorThen],
  );
  const archiveSession = useCallback(
    (id: string) => {
      const list = sessionsRef.current ?? [];
      // 親をアーカイブすると、子孫のセッション（子と孫）も一緒にアーカイブされる（子の worktree は残る）。アクティブな子孫があれば、先に確かめる
      const children = liveDescendantsOf(list, id);
      const working = children.filter((c) => isWorking(c, statusOf(c.id))).length;
      const question =
        working > 0
          ? t('app.session.archiveChildrenWorking', { count: children.length, working })
          : t('app.session.archiveChildren', { count: children.length });
      if (children.length > 0 && !window.confirm(question)) return;
      if (list.find((s) => s.id === id)?.worktree) setWorktreeDialog({ id, action: 'archive' });
      else void window.tanacode.sessions.archive(id);
    },
    [statusOf],
  );
  // 確認のダイアログで選んだとおりに、アーカイブ・一覧から削除する。worktree を消したら、控えや残したブランチを知らせる
  const finishWorktreeDialog = useCallback(
    async (id: string, action: 'archive' | 'remove', removeWorktree: boolean) => {
      const removal =
        action === 'archive'
          ? await window.tanacode.sessions.archive(id, { removeWorktree })
          : await window.tanacode.sessions.remove(id, { removeWorktree });
      if (action === 'remove') forgetSession(id);
      const notes = removalNotes(removal);
      if (notes.length > 0) window.alert(t('app.session.worktreeRemoved', { notes: notes.join('\n') }));
    },
    [forgetSession],
  );
  const replaceComments = useCallback((list: ReviewComment[]) => setSessionComments(() => list), [setSessionComments]);
  const showCommentOf = useCallback((c: ReviewComment) => showComment(c.path, c.startLine), [showComment]);
  const openSelected = useCallback(() => {
    if (selectedIdRef.current) openSession(selectedIdRef.current);
  }, [openSession]);
  const sendToSelected = useCallback(
    (text: string, attachments: string[], pastes?: string[]) => {
      if (selectedIdRef.current) pendingSends.send(selectedIdRef.current, text, attachments, pastes);
    },
    [pendingSends.send],
  );
  // ボタンで Claude に送るもの（ウォークスルーの質問・やり直し・頼み・範囲への質問）。ターミナルモードのセッションには送らず、
  // Claude Code の画面の入力欄に貼るだけにする（Enter は人が押す。設計書 9 節）
  const sendOrPaste = useCallback(
    (id: string, text: string) => {
      if (sessionsRef.current?.find((s) => s.id === id)?.terminal) void pasteIntoClaudeScreen(id, text);
      else pendingSends.send(id, text, []);
    },
    [pendingSends.send],
  );
  const takeSelectedPending = useCallback(
    () => (selectedIdRef.current ? pendingSends.take(selectedIdRef.current) : null),
    [pendingSends.take],
  );
  const openPath = useCallback((path: string, line?: number) => void openFile(path, line), [openFile]);
  // エディタに落としたファイル（絶対パス）を開く。いくつも落としたら、すべてタブで開く
  const openDropped = useCallback((paths: string[]) => paths.forEach((path) => openAbsolute(path)), [openAbsolute]);
  const openScmDiff = useCallback((path: string, staged: boolean) => setDiffView({ source: 'scm', path, staged }), []);
  const openTaskEntry = useCallback((t: TaskEntry) => openTask(t.ref), [openTask]);
  const activatePath = useCallback(
    (path: string) => editorCwd && updateEditor(editorCwd, (s) => ({ ...s, activePath: path })),
    [editorCwd, updateEditor],
  );
  // ディスク側でも変わっていて書かなかったら（衝突）、main が返した今の内容をタブに入れる（エディタが衝突の知らせを出す）。
  // 変更の知らせが届く前や、監視しないフォルダのファイルでも、知らせを出せるように。エディタのフォルダが無ければ書けないので、
  // 書けなかったことにする（保存していないまま残す）
  const saveFile = useCallback(
    async (path: string, text: string, expected: string | null) => {
      if (!editorId || !editorCwd) return false;
      const result = await window.tanacode.workspace.writeFile(editorId, path, text, expected);
      updateEditor(editorCwd, (s) => {
        const files = withFile(s.files, path, result.ok ? { kind: 'text', text } : result.disk);
        return files === s.files ? s : { ...s, files };
      });
      return result.ok;
    },
    [editorId, editorCwd, updateEditor],
  );

  // タスクは会話のあるセッションだけ。新規セッションの画面ではエクスプローラー・検索・ソース管理だけを出す
  const shownPanel = sidePanel;
  const openScm = useCallback(() => setSidePanel('scm'), []);
  const showContext = useCallback(() => setSidePanel('context'), []);

  // ウォークスルー（選んでいるセッションのもの）。walkAll は閉じたものも含む（ソース管理の一覧に出し、もう一度開ける）。
  // walk は開いているものだけ（吹き出し・帯・「ここを聞く」）。人が今、Claude の示している場所を見ているか
  const walkAll = (selected && !selected.archived && walkthroughs[selected.id]) || null;
  const walk = walkAll?.open ? walkAll : null;
  const walkShown = walk ? shownStep(walk) : null;
  const walkInDiff = !!walkShown && inBranchDiff(walkShown);
  const viewingWalk =
    !!walkShown &&
    (walkInDiff ? diffView?.source === 'branch' && diffView.path === walkShown.path : !diffView && editor.activePath === walkShown.path);
  viewingWalkRef.current = viewingWalk;
  // walkthrough_status で、人が別のセッション・別のファイルを見ていることを Claude に返せるよう、main に知らせる
  useEffect(() => window.tanacode.walkthrough.viewing(selectedId, viewingWalk), [selectedId, viewingWalk]);
  const walkStale = !!walk && !walk.aside && staleWalkFiles.has(`${walk.id}:${walkShown!.path}`);
  // ステップへ移る（閉じていれば開く）。先にエディタで開き、main に知らせる（範囲までのスクロールは、main から届いた変更で吹き出しが行う）
  const goWalk = useCallback(
    (index: number) => {
      if (!walkAll || !selectedId) return;
      const step = walkAll.steps[Math.min(Math.max(index, 0), walkAll.steps.length - 1)];
      if (step) showStepRef.current(step);
      void window.tanacode.walkthrough.go(selectedId, index);
    },
    [walkAll, selectedId],
  );
  const closeWalk = useCallback(() => selectedId && void window.tanacode.walkthrough.close(selectedId), [selectedId]);
  const publishWalk = useCallback(() => selectedId && setCommenting(selectedId), [selectedId]);
  const walkControls = useMemo<WalkthroughControls | null>(() => {
    if (!walk || !selectedId) return null;
    const sessionId = selectedId;
    return {
      walkthrough: walk,
      stale: walkStale,
      onGo: goWalk,
      onClose: closeWalk,
      onAsk: (question) => sendOrPaste(sessionId, stepQuestionText(walk, question)),
      onRestart: () => sendOrPaste(sessionId, restartRequestText(walk)),
      onPublish: publishWalk,
      onShowList: () => setSidePanel('scm'),
    };
  }, [walk, walkStale, selectedId, goWalk, closeWalk, publishWalk, sendOrPaste]);
  // ソース管理パネルの一覧（寄り道だけで、ステップが無いものは出さない）
  const walkList = useMemo(
    () => (walkAll && walkAll.steps.length > 0 ? { walkthrough: walkAll, onGo: goWalk, onPublish: publishWalk } : null),
    [walkAll, goWalk, publishWalk],
  );
  // ソース管理の「ブランチの変更」の「Claude にウォークスルーしてもらう」
  const requestWalkthrough = useCallback(() => selectedIdRef.current && sendOrPaste(selectedIdRef.current, t('app.walkthroughRequest')), [sendOrPaste]);
  const askRange = useCallback(
    (q: RangeQuestion) => selectedIdRef.current && sendOrPaste(selectedIdRef.current, rangeQuestionText(q.path, q.startLine, q.endLine, q.quote, q.text)),
    [sendOrPaste],
  );
  const showWalk = useCallback(() => walkShown && showStep(walkShown), [walkShown, showStep]);
  // チャットのウォークスルーのツールの行から。start_walkthrough は今の場所（閉じていれば、最後に見たステップから開き直す）、show_code はその場所を開く
  useOpenWalkthroughTarget((target) => {
    if (target.kind === 'walkthrough') {
      if (walk) showWalk();
      else if (walkAll && walkAll.steps.length > 0) goWalk(walkAll.current);
    }
    else if (target.path.startsWith('/')) openAbsolute(target.path, target.line);
    else void openFile(target.path, target.line);
  });

  const activeFile = editor.files.find((f) => f.path === editor.activePath);

  // スマホの配置（Issue #464。スマホの画面で、幅が狭いときだけ）。上の帯のボタンでセッションの引き出しを開き、下のタブで選んだセッションの中を切り替える
  const mobile = useMobileLayout();
  const [mobileTab, setMobileTab] = useState<MobileTab>('chat');
  // スマホの配置では、エディタ（Monaco）を、エディタのタブを開くかファイルを開くまで描かない（読み込まない）。
  // 開いた直後に読み込むと、Monaco を読み解く処理がチャットを描く処理とぶつかり、出るのが遅れた。一度描いたら、そのまま残す
  const [editorWanted, setEditorWanted] = useState(false);
  const needEditor = !mobile || mobileTab === 'editor' || editor.files.length > 0;
  useEffect(() => {
    if (needEditor) setEditorWanted(true);
  }, [needEditor]);
  const [sessionDrawer, setSessionDrawer] = useState(false);
  // ほかのセッションの答え待ち（質問・許可の確認・ブラウザでの頼み）。アーカイブしたものは数えない
  const waitingOthers = (sessions ?? []).filter((s) => s.attention !== null && !s.archived && s.id !== selectedId);
  const selectFromDrawer = useCallback(
    (id: string) => {
      select(id);
      setSessionDrawer(false);
    },
    [select],
  );
  const composeFromDrawer = useCallback(() => {
    startComposing();
    setSessionDrawer(false);
    setMobileTab('chat');
  }, [startComposing]);
  // ターミナルのタブを開いたら、ターミナルも開く
  useEffect(() => {
    if (mobile && mobileTab === 'terminal') showShell();
  }, [mobile, mobileTab, showShell]);
  // ブラウザのタブを選んだら、真ん中の列にブラウザを出す。エディタのタブを選んだら、ブラウザを閉じてエディタを出す
  const changeMobileTab = useCallback(
    (tab: MobileTab) => {
      setMobileTab(tab);
      if (tab === 'browser') showPreview();
      else if (tab === 'editor') setDiffView((view) => (view?.source === 'preview' ? null : view));
    },
    [showPreview],
  );
  // チャットのファイルのパスを押したら、エディタのタブへ移る（開いたことが分かるように）。
  // 下の、開いたものに合わせて移る決まりでは、チャットのタブからは移らない（Claude が開いたもので、読んでいるチャットから離さないため）。人が押したときだけ移す
  const openFromChat = useCallback(
    (absPath: string, line?: number) => {
      openAbsolute(absPath, line);
      if (mobile) changeMobileTab('editor');
    },
    [openAbsolute, mobile, changeMobileTab],
  );
  // パネルからファイルや差分を開いたら、エディタのタブへ移る。ブラウザを開いたら（パネル・エディタのタブを見ている間に、Claude が開いたときも）、
  // ブラウザのタブへ移る。ブラウザのタブで、ブラウザを閉じたらエディタのタブへ移る
  const openedInCenter = `${diffView?.source ?? ''}:${editor.activePath ?? ''}`;
  const lastOpened = useRef(openedInCenter);
  useEffect(() => {
    if (lastOpened.current === openedInCenter) return;
    lastOpened.current = openedInCenter;
    if (!mobile) return;
    // ブラウザを閉じた（ブラウザの ×）・ほかのものを開いたら、エディタのタブへ
    if (mobileTab === 'browser') {
      if (diffView?.source !== 'preview') setMobileTab('editor');
      return;
    }
    if (mobileTab !== 'panel' && mobileTab !== 'editor') return;
    if (diffView?.source === 'preview') setMobileTab('browser');
    else if (mobileTab === 'panel' && (diffView || editor.activePath)) setMobileTab('editor');
  }, [mobile, mobileTab, openedInCenter, diffView, editor.activePath]);
  const language = useLanguageLabel(activeFile?.content.kind === 'text' ? activeFile.path : null);
  // worktree のフォルダができるのを待っている間、フォルダを読むパネル（エクスプローラー・ソース管理・検索）の代わりに出す
  const folderWaitNote = folderWaitLabel ? (
    <div className="scm-empty">
      <Busy>{folderWaitLabel}…</Busy>
    </div>
  ) : null;

  return (
    <div className={`app${mobile ? ' mobile' : ''}`} data-mobile-tab={mobile ? mobileTab : undefined} data-session-drawer={mobile && sessionDrawer ? 'open' : undefined}>
      <TooltipLayer />
      {mobile ? (
        <MobileBar session={selected ?? null} waiting={waitingOthers.length} drawerOpen={sessionDrawer} onToggleSessions={() => setSessionDrawer((open) => !open)} />
      ) : (
        <TitleBar notifications={notifications} onNotificationsChange={setNotifications} update={appUpdate} />
      )}
      <div
        className="main"
        ref={columns.mainRef}
        style={
          {
            '--w-sessions': `${columns.widths.sessions}px`,
            '--w-claude': `${columns.widths.claude}px`,
            '--w-side': `${columns.widths.side}px`,
          } as React.CSSProperties
        }
      >
        <Sidebar
          sessions={sessions ?? []}
          selectedId={selectedId}
          statusOf={statusOf}
          onSelect={mobile ? selectFromDrawer : select}
          onCreate={mobile ? composeFromDrawer : startComposing}
          onImport={openImport}
          onRename={renameSession}
          onRemove={removeSession}
          onCleanupWorktrees={openWorktreeCleanup}
          onArchive={archiveSession}
          onUnarchive={unarchiveSession}
          scheduled={scheduled}
          checklistUnread={checklistUnread}
        />
        {mobile && <div className="mobile-backdrop" onClick={() => setSessionDrawer(false)} />}
        {resizer('sessions')}
        {composing && (
          <NewSessionPane
            folders={recentFolders}
            onForgetFolder={hideFolder}
            cwd={composing.cwd}
            onCwdChange={changeComposingCwd}
            addedFolders={draft && draft.cwd === composing.cwd ? addedFolders : NO_FOLDERS}
            sessions={sessions ?? NO_SESSIONS}
            branch={draft && draft.cwd === composing.cwd && git.state ? (git.state.isRepo ? git.state.branch : null) : undefined}
            onOpenScm={openScm}
            gitId={draft && draft.cwd === composing.cwd ? draft.id : null}
            onGitChanged={git.refresh}
            comments={sessionComments}
            onCommentsChange={replaceComments}
            onShowComment={showCommentOf}
            onStart={startSession}
            restore={composing.restore ?? null}
            onCancel={composing.back ? () => select(composing.back) : null}
          />
        )}
        {composing && resizer('claude')}
        {selected && (
          <ClaudePane
            session={selected}
            sessions={sessions ?? NO_SESSIONS}
            onSelectSession={select}
            chat={chat}
            partials={partials}
            onLoadEarlier={loadEarlierChat}
            question={questionOf(selected.id)}
            permission={permissionOf(selected.id)}
            elicitation={elicitationOf(selected.id)}
            workflows={workflows}
            subagents={subagents}
            bashTasks={bashTasks}
            contextTokens={knowledgeOf(selected.id).contextTokens}
            statusLine={statusLineOf(selected.id)}
            tasks={tasks}
            activeTaskKey={activeTaskKey}
            onOpenTask={openTask}
            onStopTask={stopTask}
            stoppingTasks={stoppingTasks}
            terminalOpen={!!selected.terminal}
            comments={sessionComments}
            onCommentsChange={replaceComments}
            onShowComment={showCommentOf}
            onShowContext={showContext}
            onShowShell={showShell}
            onToggleTerminal={toggleTerminalMode}
            onOpenFile={openFromChat}
            onResume={openSelected}
            onUnarchive={openSelected}
            onSend={sendToSelected}
            pending={pendingSends.pendingOf(selected.id)}
            onTakePending={takeSelectedPending}
            scheduled={selectedScheduled}
          />
        )}
        {selected && resizer('claude')}
        {viewId && cwd && workspace && (
          <aside className="explorer">
            <div className="activity-bar">
              {SIDE_PANELS.map(({ id, Icon }) => {
                const title = panelTitle(id);
                const badge = id === 'scm' ? gitCount : id === 'tasks' ? trayTasks.length : id === 'checklist' ? (selectedId ? (checklistUnread[selectedId] ?? 0) : 0) : 0;
                return (
                  <button key={id} className={shownPanel === id ? 'on' : ''} onClick={() => setSidePanel(id)} data-tip={title} data-tip-side="right" aria-label={title}>
                    <Icon size={22} />
                    {badge > 0 && <span className={`activity-badge${id === 'tasks' ? ' live' : ''}`}>{badge}</span>}
                  </button>
                );
              })}
              {/* パネルの切り替えではなく、中央のブラウザと下のターミナルを開く・閉じる（セッションか、新規セッションの画面のフォルダがあるとき） */}
              {toolId && (
                <>
                  <span className="activity-sep" />
                  <button
                    className={`activity-toggle${diffView?.source === 'preview' ? ' on' : ''}`}
                    onClick={() => setDiffView(diffView?.source === 'preview' ? null : { source: 'preview' })}
                    data-tip={t('app.sidePanel.browserTip')}
                    data-tip-side="right"
                    aria-label={t('app.sidePanel.browser')}
                    aria-pressed={diffView?.source === 'preview'}
                  >
                    <GlobeIcon size={22} />
                  </button>
                  <button
                    className={`activity-toggle${terminalOpen ? ' on' : ''}`}
                    onClick={toggleShell}
                    data-tip={t('app.sidePanel.terminalTip')}
                    data-tip-side="right"
                    aria-label={t('app.sidePanel.terminal')}
                    aria-pressed={terminalOpen}
                  >
                    <TerminalIcon size={22} />
                  </button>
                </>
              )}
            </div>
            <div className="side-panel">
              <div className="side-panel-title">
                {panelLabel(shownPanel)}
                {shownPanel === 'files' && canEditFolders && (
                  <IconButton
                    size="sm"
                    icon={AddIcon}
                    label={t('app.sidePanel.addFolder')}
                    tip={t('app.sidePanel.addFolderTip')}
                    onClick={(e) => {
                      if (!isRemoteMode()) return addFolder();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setRecentFolderMenu({ x: rect.left, y: rect.bottom + 4, anchor: e.currentTarget });
                    }}
                  />
                )}
                {recentFolderMenu && (
                  <ContextMenu
                    x={recentFolderMenu.x}
                    y={recentFolderMenu.y}
                    anchor={recentFolderMenu.anchor}
                    items={(() => {
                      const choices = recentFolders.filter((dir) => dir !== cwd);
                      return choices.length > 0
                        ? choices.map((dir) => ({ label: dir.replace(/^\/Users\/[^/]+/, '~'), onSelect: () => addRecentFolder(dir) }))
                        : [{ label: t('app.sidePanel.noRecentFolder'), disabled: true, onSelect: () => {} }];
                    })()}
                    onClose={() => setRecentFolderMenu(null)}
                  />
                )}
              </div>
              <div hidden={shownPanel !== 'files'} className="side-body">
                {folderWaitNote ?? (
                  <Explorer
                    key={cwd}
                    sessionId={viewId}
                    root={cwd}
                    rootName={workspace.name}
                    activePath={editor.activePath}
                    changes={changes}
                    knowledge={knowledgeOf(selectedId).files}
                    gitMarks={marks}
                    onOpenFile={openPath}
                    folders={addedFolders}
                    onRemoveFolder={canEditFolders ? removeFolder : undefined}
                    fileOps={explorerFileOps}
                    readFolders={readFolders}
                    readFiles={readFiles}
                    onKeepReadFolder={canEditFolders ? keepReadFolder : undefined}
                    onDismissRead={canEditFolders ? dismissRead : undefined}
                    claudeSettings={claudeSettings}
                  />
                )}
              </div>
              <div hidden={shownPanel !== 'scm'} className="side-body">
                {folderWaitNote ?? (
                  <ScmPanel
                    key={cwd}
                    sessionId={viewId}
                    state={git.state}
                    view={scmView}
                    onViewChange={setScmView}
                    onRefresh={git.refresh}
                    onOpenDiff={openScmDiff}
                    onOpenBranchDiff={openBranchDiff}
                    activeBranchPath={diffView?.source === 'branch' ? diffView.path : null}
                    comments={sessionComments}
                    onShowComment={showCommentOf}
                    onRemoveComment={removeComment}
                    onWalkthrough={selected && !selected.archived ? requestWalkthrough : undefined}
                    walkthrough={walkList}
                  />
                )}
              </div>
              <div hidden={shownPanel !== 'tasks'} className="side-body">
                {selected ? (
                  <TaskListPanel
                    tasks={allTasks}
                    activeKey={activeTaskKey}
                    onOpen={openTaskEntry}
                    onStop={stopTask}
                    stopping={stoppingTasks}
                    visible={shownPanel === 'tasks'}
                  />
                ) : (
                  // 新規セッションの画面にはセッションがない。ボタンは残して、開いたら何が見られるかを伝える
                  <div className="scm-empty">{t('app.sidePanel.tasksEmpty')}</div>
                )}
              </div>
              <div hidden={shownPanel !== 'checklist'} className="side-body">
                {selected ? (
                  <ChecklistPanel
                    session={selected}
                    lists={checklists}
                    sessions={sessions ?? NO_SESSIONS}
                    activeCardId={activeCardId}
                    onOpen={openCard}
                  />
                ) : (
                  <div className="scm-empty">{t('app.sidePanel.checklistEmpty')}</div>
                )}
              </div>
              <div hidden={shownPanel !== 'context'} className="side-body">
                {selected ? (
                  <SessionContextPanel
                    key={selected.id}
                    sessionId={selected.id}
                    visible={shownPanel === 'context'}
                    revision={chat.items.length}
                    {...contextUsage(selected.model, statusLineOf(selected.id), knowledgeOf(selected.id).contextTokens)}
                  />
                ) : (
                  <div className="scm-empty">{t('app.sidePanel.contextEmpty')}</div>
                )}
              </div>
              <div hidden={shownPanel !== 'mcp'} className="side-body">
                {selected ? (
                  <SessionMcpPanel key={selected.id} sessionId={selected.id} visible={shownPanel === 'mcp'} />
                ) : (
                  <div className="scm-empty">{t('app.sidePanel.mcpEmpty')}</div>
                )}
              </div>
              <div hidden={shownPanel !== 'search'} className="side-body">
                {folderWaitNote ?? <SearchPanel key={cwd} ref={searchInputRef} sessionId={viewId} onOpen={openPath} />}
              </div>
            </div>
          </aside>
        )}
        {viewId && cwd && workspace && resizer('side')}
        {importing && (
          <ImportDialog
            onImport={(s) => void window.tanacode.sessions.import(s).then((id) => leaveEditorThen(s.cwd, () => setSelectedId(id)))}
            onClose={() => setImporting(false)}
          />
        )}
        {settingsFilesOpen && <SettingsFilesDialog onClose={closeSettingsFilesDialog} />}
        {profilesDialog && <ProfilesDialog mode={profilesDialog} onClose={closeProfilesDialog} />}
        {promptsOpen && <PromptsDialog onClose={() => setPromptsOpen(false)} />}
        {remoteSettingsOpen && <RemoteSettingsDialog onClose={() => setRemoteSettingsOpen(false)} />}
        {mcpSettingsOpen && <McpSettingsDialog onClose={() => setMcpSettingsOpen(false)} />}
        {commenting && <CommentDialog sessionId={commenting} onClose={() => setCommenting(null)} />}
        {worktreeDialog && sessions?.some((s) => s.id === worktreeDialog.id && s.worktree) && (
          <WorktreeDialog
            session={sessions.find((s) => s.id === worktreeDialog.id)!}
            action={worktreeDialog.action}
            onConfirm={(removeWorktree) => finishWorktreeDialog(worktreeDialog.id, worktreeDialog.action, removeWorktree)}
            onClose={() => setWorktreeDialog(null)}
          />
        )}
        {worktreeCleanup && <WorktreeCleanupDialog onClose={() => setWorktreeCleanup(false)} />}
        {leaving && (
          <UnsavedDialog files={leaving.files} conflicts={leaving.conflicts} onSave={saveAndLeave} onDiscard={finishLeaving} onCancel={stayInFolder} />
        )}
        {quickOpen && viewId && (
          <QuickOpen sessionId={viewId} onOpen={(path) => void openFile(path)} onClose={() => setQuickOpen(false)} />
        )}
        <div className="center">
          {walk && !viewingWalk && <WalkthroughBand walkthrough={walk} onShow={showWalk} onClose={closeWalk} />}
          {selected && cwd && diffView?.source === 'task' && (
            <TaskView
              sessionId={selected.id}
              view={diffView.ref}
              tasks={tasks}
              subagents={subagents}
              workflows={workflows}
              bash={bashTasks}
              stopping={stoppingTasks}
              onStop={stopTask}
              onClose={() => setDiffView(null)}
              onOpenFile={(absPath, line) => {
                setDiffView(null);
                openAbsolute(absPath, line);
              }}
            />
          )}
          {selected && diffView?.source === 'card' && (
            <CardView session={selected} sessions={sessions ?? NO_SESSIONS} lists={checklists} view={diffView} onClose={() => setDiffView(null)} />
          )}
          {viewId && cwd && diffView && diffView.source !== 'task' && diffView.source !== 'preview' && diffView.source !== 'card' && (
            <Suspense fallback={null}>
            <DiffView
              sessionId={viewId}
              cwd={cwd}
              view={diffView}
              scmEntry={git.state?.isRepo ? (git.state.entries.find((e) => e.path === diffView.path) ?? null) : null}
              branchChanges={branchChanges}
              scmView={scmView}
              comments={sessionComments}
              onAddComment={addComment}
              onRemoveComment={removeComment}
              onChange={setDiffView}
              onOpenFile={(path) => void openFile(path)}
              walkthrough={walkInDiff ? walkControls : null}
              onAsk={walk ? askRange : undefined}
            />
            </Suspense>
          )}
          {editorHost ? (
            // 差分を見ている間もエディタは残しておく（未保存の変更やスクロール位置を保つ）
            <div className="editor-host" hidden={!!diffView}>
            {/* エディタは使うときに読み込む（LazyEditor）。読み込むまでは空 */}
            {(needEditor || editorWanted) && (
            <Suspense fallback={null}>
            <EditorPane
              key={editorHost.cwd}
              handle={editorRef}
              sessionId={editorHost.id}
              files={editor.files}
              activePath={editor.activePath}
              changes={changes}
              mergeBase={branchChanges?.base.mergeBase ?? null}
              onShowDiff={openBranchDiff}
              onOpenFile={openPath}
              onDropFiles={openDropped}
              reveal={editor.reveal}
              onActivate={activatePath}
              onClose={closeFile}
              onSave={saveFile}
              onCursor={setCursor}
              comments={sessionComments}
              onAddComment={addComment}
              onRemoveComment={removeComment}
              walkthrough={walkInDiff ? null : walkControls}
              onAsk={walk ? askRange : undefined}
            />
            </Suspense>
            )}
            </div>
          ) : composing ? (
            <div className="empty-state">
              <p>{t('app.empty.composing')}</p>
            </div>
          ) : (
            <div className="empty-state">
              <p>{t('app.empty.noSessions')}</p>
              <button className="send-button" onClick={startComposing}>
                {t('app.empty.newSession')}
              </button>
            </div>
          )}
          {/* 見ていないセッションのブラウザも持っておく（Claude が裏で操作できるように） */}
          {/* スマホの画面には <webview> が無いので、Mac のアプリ内ブラウザのタブを映す（ミラーリング。Issue #464） */}
          {isRemoteMode() ? (
            <div className="preview-pane remote" hidden={!(diffView?.source === 'preview' && !!toolId)}>
              {/* スマホの配置では、下のタブがブラウザのときだけ見ている（ほかのタブでは、真ん中の列がブラウザのままでも映さない） */}
              <RemoteBrowser sessionId={toolId} visible={diffView?.source === 'preview' && !!toolId && (!mobile || mobileTab === 'browser')} />
            </div>
          ) : (
            <PreviewPane
              sessionId={toolId}
              visible={diffView?.source === 'preview' && !!toolId}
              liveSessionIds={liveSessionIds}
              onShow={showPreview}
              onClose={closeCenter}
            />
          )}
          <TerminalPanel
            sessionId={toolId}
            waiting={folderWaitLabel}
            liveOwners={sessions ? liveSessionIds : null}
            open={terminalOpen}
            visible={!mobile || mobileTab === 'terminal'}
            onOpen={showShell}
            onClose={closeShell}
          />
        </div>
      </div>
      {mobile && mobileTab === 'chat' && <MobileWaiting count={waitingOthers.length} onShow={() => select(waitingOthers[0].id)} />}
      {mobile && <MobileTabs tab={mobileTab} onChange={changeMobileTab} />}
      <StatusBar
        status={statusBarStatus(chat.status, selected)}
        exitCode={chat.exitCode}
        branch={(git.state?.isRepo ? git.state.branch : workspace?.branch) ?? null}
        worktree={selected?.worktree ?? null}
        onOpenScm={openScm}
        pr={chat.pr}
        showCursor={activeFile?.content.kind === 'text'}
        language={language}
        claudeVersion={claudeVersion}
        claudeVerified={claudeVerified}
      />
    </div>
  );
}

function DiffView({
  sessionId,
  cwd,
  view,
  scmEntry,
  branchChanges,
  scmView,
  comments,
  onAddComment,
  onRemoveComment,
  onChange,
  onOpenFile,
  walkthrough,
  onAsk,
}: {
  sessionId: string;
  // セッションのフォルダ（差分のパスは、ここからの相対）
  cwd: string;
  view: DiffView;
  // ソース管理の差分のファイルの、git status の印（ステージした・コミットした・戻したら変わる）。一覧に無ければ null
  scmEntry: GitEntry | null;
  branchChanges: BranchChanges | null;
  scmView: ScmView;
  comments: ReviewComment[];
  onAddComment: (comment: ReviewComment) => void;
  onRemoveComment: (id: string) => void;
  onChange: (view: DiffView | null) => void;
  onOpenFile: (path: string) => void;
  // ウォークスルー（diff のステップのときだけ。ブランチの変更の差分に出す）と「ここを聞く」
  walkthrough: WalkthroughControls | null;
  onAsk: ((question: RangeQuestion) => void) | undefined;
}) {
  const lineComments = { list: comments.filter((c) => c.path === view.path), onAdd: onAddComment, onRemove: onRemoveComment };
  // ファイルがディスク上で変わったら（Claude が書き換えたなど）、差分を読み直す。読み直さないと、古い差分のまま、行のコメントや
  // 「ここを聞く」を使ってしまう。git status の印や、ブランチの差分の増減の行数は、書き換えても同じことがあるので、それだけでは気づけない
  const revision = useFileRevision(cwd, view.path);
  if (view.source === 'scm') {
    return (
      <DiffPane
        path={view.path}
        subtitle={view.staged ? t('app.diff.staged') : t('app.diff.unstaged')}
        load={() => window.tanacode.git.diffSides(sessionId, view.path, view.staged)}
        reloadKey={JSON.stringify([view.staged, scmEntry, revision])}
        onClose={() => onChange(null)}
        onOpenFile={onOpenFile}
        comments={lineComments}
        onAsk={onAsk}
      />
    );
  }
  const paths = branchPaths(branchChanges, scmView);
  const index = paths.indexOf(view.path);
  const change = branchChanges?.files[view.path];
  const mergeBase = branchChanges?.base.mergeBase ?? null;
  const go = (i: number) => (i >= 0 && i < paths.length ? () => onChange({ source: 'branch', path: paths[i] }) : null);
  if (!branchChanges || !mergeBase) return null;
  return (
    <DiffPane
      path={view.path}
      subtitle={t('app.diff.fromBase', { ref: branchChanges.base.ref })}
      load={() => window.tanacode.git.branchDiffSides(sessionId, mergeBase, view.path)}
      reloadKey={JSON.stringify([change ?? null, mergeBase, revision])}
      onClose={() => onChange(null)}
      onOpenFile={change?.kind === 'deleted' ? null : onOpenFile}
      comments={change?.kind === 'deleted' ? undefined : lineComments}
      walkthrough={walkthrough}
      onAsk={onAsk}
      nav={{ position: index === -1 ? '—' : `${index + 1} / ${paths.length}`, onPrev: go(index - 1), onNext: index === -1 ? go(0) : go(index + 1) }}
    />
  );
}

function TaskView({
  sessionId,
  view,
  tasks,
  subagents,
  workflows,
  bash,
  stopping,
  onStop,
  onClose,
  onOpenFile,
}: {
  sessionId: string;
  view: TaskRef;
  tasks: TaskEntry[];
  subagents: ReturnType<ReturnType<typeof useSessionSubagents>['subagentsOf']>;
  workflows: ReturnType<ReturnType<typeof useSessionWorkflows>['workflowsOf']>;
  bash: ReturnType<ReturnType<typeof useSessionBash>['bashOf']>;
  stopping: ReadonlySet<string>;
  onStop: (task: TaskEntry) => void;
  onClose: () => void;
  onOpenFile: (absPath: string, line?: number) => void;
}) {
  const task = tasks.find((t) => t.key === taskKey(view));
  if (!task) return null;
  return (
    <TaskPane
      key={task.key}
      sessionId={sessionId}
      task={task}
      subagent={subagents.get(view.toolUseId)}
      workflow={workflows.get(view.toolUseId)}
      bash={bash.get(view.toolUseId)}
      stopping={stopping.has(task.key)}
      onStop={() => onStop(task)}
      onClose={onClose}
      onOpenFile={onOpenFile}
    />
  );
}

// チェックリストのカードの詳細。カードが消えた（ゴミ箱に入れた・ほかのセッションから消した）ら何も出さない
function CardView({
  session,
  sessions,
  lists,
  view,
  onClose,
}: {
  session: SessionSummary;
  sessions: SessionSummary[];
  lists: Checklist[];
  view: { listId: string; cardId: string };
  onClose: () => void;
}) {
  // 別のリストへ移したカードも追いかける
  const list = lists.find((l) => !l.deletedAt && l.cards.some((c) => c.id === view.cardId && !c.deletedAt));
  const card = list?.cards.find((c) => c.id === view.cardId);
  if (!list || !card) return null;
  return <CardPane session={session} sessions={sessions} list={list} card={card} onClose={onClose} />;
}

// セッションのフォルダ（エディタのフォルダ）。分からなければ null
const folderOfSession = (sessions: SessionSummary[] | null | undefined, id: string | null) => (id && sessions?.find((s) => s.id === id)?.cwd) || null;

const renameSession = (id: string, title: string) => void window.tanacode.sessions.rename(id, title);
const unarchiveSession = (id: string) => void window.tanacode.sessions.unarchive(id);
