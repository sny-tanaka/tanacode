import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useMemo, useState } from 'react';
import type { PartialBlock, UnsentPrompt } from '@shared/chat';
import { t } from '@shared/i18n';
import type { SessionSummary, SessionWorktree } from '@shared/ipc';
import type { PendingPermission, PendingQuestion } from '@shared/questions';
import type { ScheduledMessage } from '@shared/scheduled';
import { mockApi } from '../../../../.storybook/mockApi';
import { TooltipLayer } from '../layout/Tooltip';
import type { ReviewComment } from '../review/comments';
import { ClaudePane } from './ClaudePane';
import { EMPTY_CHAT, fixedPartial, NO_PARTIAL, type ChatItem } from './chatState';
import { insertIntoChat } from './insertInput';
import { LONG_URL_ITEMS, LONG_URL_PARTIAL } from './longUrlRows';

// チャットのペイン全体。長い会話を上へスクロールすると、下端に「最新のメッセージへ」のボタンが出る

const noop = () => {};

const session: SessionSummary = {
  id: 's1',
  title: 'チャットのスクロール',
  cwd: '/Users/me/work/app',
  archived: false,
  createdAt: 0,
  updatedAt: 0,
  running: false,
  state: null,
  mode: null,
  unread: false,
  attention: null,
  backgroundTasks: 0,
  model: null,
  effort: null,
  settingsFile: null,
  remoteControl: false,
  worktree: null,
};

// 子セッションのとき（child）の親セッション
const PARENT: SessionSummary = { ...session, id: 'parent-0001', title: 'ログイン画面の作り直し' };

// 発言と返答を交互に並べた、スクロールできる長さの会話
function conversation(count: number): ChatItem[] {
  return Array.from({ length: count }, (_, i): ChatItem =>
    i % 2 === 0
      ? { kind: 'user', id: `u${i}`, text: `${i / 2 + 1} 番目の質問です。この関数の役割を教えてください。` }
      : {
          kind: 'text',
          id: `t${i}`,
          text: `${(i + 1) / 2} 番目の返答です。\n\n- 入力を読み取り、形をそろえてから返します。\n- 失敗したときは \`null\` を返します。\n\n呼び出し元では、戻り値が \`null\` かどうかを先に確かめてください。`,
        },
  );
}

// worktree: worktree のセッション（preparing を入れると、準備の途中で起動を待っている）。pending: 起動を待っている最初の指示 /
// scheduled: 予約したメッセージ / input: 入力欄に入れておく文字（予約のボタンを押せるようにする）/
// terminalMode: ターミナルモード（チャットの代わりに Claude Code の画面を出す）で始める。ヘッダーのボタンで切り替えられる /
// comments: コードへのコメント / exited: Claude Code が終了している（exitReason: 終わったわけ）/ running: 作業中 /
// unsent: 送ったが、まだ会話に出ていない発言（送信中・順番待ち。main が送った uuid で追って知らせる）/
// starting: Claude Code の起動を待っている / child: 親セッション（PARENT）から起動した子セッション /
// partial: Claude が書いている途中の応答の文・思考（会話の最後に、素の文で出る）/ permission: 答えを待っている許可の確認（会話の最後にカードで出る）/
// question: 答えを待っている質問（会話の最後にカードで出る）/ width: チャットの列の幅（アプリでは列の境目を動かして変える。320px まで狭められる）/
// contextTokens: コンテキストの量（ヘッダーにメーターが出る）
function Pane({
  items,
  settingsFile = null,
  worktree = null,
  pending = null,
  scheduled = [],
  input = '',
  terminalMode = false,
  comments = [],
  exited = false,
  exitReason = null,
  running = false,
  unsent = [],
  starting = false,
  child = false,
  partial = NO_PARTIAL,
  permission = null,
  question = null,
  width,
  contextTokens = null,
  suggestion,
  onLoadEarlier,
}: {
  items: ChatItem[];
  settingsFile?: string | null;
  worktree?: SessionWorktree | null;
  pending?: string | null;
  scheduled?: ScheduledMessage[];
  input?: string;
  terminalMode?: boolean;
  comments?: ReviewComment[];
  exited?: boolean;
  exitReason?: string | null;
  running?: boolean;
  unsent?: UnsentPrompt[];
  starting?: boolean;
  child?: boolean;
  partial?: PartialBlock[];
  permission?: PendingPermission | null;
  question?: PendingQuestion | null;
  width?: number;
  contextTokens?: number | null;
  suggestion?: string;
  onLoadEarlier?: () => Promise<void>;
}) {
  const [terminalOpen, setTerminalOpen] = useState(terminalMode);
  const [shownComments, setShownComments] = useState(comments);
  // 入力欄の文字は ClaudePane が持つので、外から入れる口（ターミナルの出力を足すときと同じ）を使う
  useEffect(() => {
    if (input) insertIntoChat(session.id, input);
  }, [input]);
  const partials = useMemo(() => fixedPartial(partial), [partial]);
  return (
    <div style={{ height: '100vh', display: 'flex', background: 'var(--bg-panel)', ...(width && { ['--w-claude' as string]: `${width}px` }) }}>
      <ClaudePane
        session={{ ...session, settingsFile, worktree, running: !!worktree?.preparing || starting, parentId: child ? PARENT.id : null, terminal: terminalOpen, suggestion }}
        sessions={child ? [PARENT, session] : [session]}
        onSelectSession={noop}
        chat={{
          ...EMPTY_CHAT,
          status: exited ? 'exited' : worktree?.preparing || starting ? 'starting' : running || terminalOpen ? 'running' : 'idle',
          exitCode: exited ? (exitReason ? 1 : 0) : null,
          exitReason,
          items,
          unsent,
          ...(onLoadEarlier && { earlier: { targets: {} } }),
        }}
        onLoadEarlier={onLoadEarlier}
        partials={partials}
        workflows={new Map()}
        subagents={new Map()}
        bashTasks={new Map()}
        contextTokens={contextTokens}
        statusLine={null}
        tasks={[]}
        activeTaskKey={null}
        onOpenTask={noop}
        onStopTask={noop}
        stoppingTasks={new Set()}
        terminalOpen={terminalOpen}
        comments={shownComments}
        onCommentsChange={setShownComments}
        onShowComment={noop}
        onShowContext={noop}
        onShowShell={noop}
        onToggleTerminal={() => setTerminalOpen((open) => !open)}
        onOpenFile={noop}
        onResume={noop}
        onUnarchive={noop}
        onSend={noop}
        pending={pending === null ? null : { text: pending, attachments: [], pastes: [] }}
        onTakePending={() => null}
        scheduled={scheduled}
        permission={permission}
        question={question}
      />
      <TooltipLayer />
    </div>
  );
}

// ツールの呼び出しの間に思考が挟まる会話。思考はツールのまとまりに入れず、外に出す
const tool = (id: string, name: string, target: string): ChatItem => ({ kind: 'tool', id, name, target, status: 'done', input: '{}' });
const withThinking: ChatItem[] = [
  { kind: 'user', id: 'u1', text: 'ログイン画面のバグを直してください。' },
  { kind: 'thinking', id: 'th1', text: 'まずログイン画面の部品と、フォームの送信の処理を読む。' },
  tool('r1', 'Read', 'src/Login.tsx'),
  tool('r2', 'Grep', 'onSubmit'),
  { kind: 'thinking', id: 'th2', text: '送信のたびに二重に呼ばれている。useEffect の依存の配列が足りないのが原因らしい。' },
  tool('e1', 'Edit', 'src/Login.tsx'),
  tool('b1', 'Bash', 'npm test'),
  { kind: 'text', id: 't1', text: '`useEffect` の依存の配列を直しました。テストも通っています。' },
];

// 未知のイベント（tanacode が知らない、Claude Code からの行）を挟む会話。起きた場所に、畳んだ灰色の 1 行で出る
const unknownRow = (id: string, name: string, count = 1): ChatItem => ({
  kind: 'unknown',
  id,
  name,
  problem: 'unknown',
  count,
  samples: Array.from({ length: count }, (_, i) => ({ id: `${id}:${i}`, source: 'stream' as const, version: '2.1.302', raw: JSON.stringify({ type: 'system', subtype: name.split('/')[1], uuid: `${id}:${i}` }, null, 2) })),
});
const withUnknown: ChatItem[] = [
  { kind: 'user', id: 'u1', text: 'ログイン画面のバグを直してください。' },
  unknownRow('unknown:tp', 'system/turn_preempted'),
  tool('r1', 'Read', 'src/Login.tsx'),
  tool('r2', 'Grep', 'onSubmit'),
  unknownRow('unknown:uit', 'system/ui_toast', 3),
  tool('e1', 'Edit', 'src/Login.tsx'),
  tool('b1', 'Bash', 'npm test'),
  { kind: 'text', id: 't1', text: '`useEffect` の依存の配列を直しました。テストも通っています。' },
];

// スマホの画面の長い会話。最後のところだけを読み、上の端のボタンで読み足す（読んでいた行の位置は動かない）
function EarlierPane() {
  const all = useMemo(() => conversation(60), []);
  const [count, setCount] = useState(10);
  const more = async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    setCount((c) => c * 2);
  };
  return <Pane items={all.slice(-count)} onLoadEarlier={count < all.length ? more : undefined} width={390} />;
}

export const 前の会話を読み足す: Story = { args: { items: [] }, render: () => <EarlierPane /> };

// 3 秒ごとに返答が増える。最下部にいれば追いかけ、上へスクロールしていれば追いかけずにボタンを出す
function GrowingPane() {
  const [count, setCount] = useState(30);
  useEffect(() => {
    const timer = setInterval(() => setCount((c) => c + 2), 3000);
    return () => clearInterval(timer);
  }, []);
  return <Pane items={conversation(count)} />;
}

// 書いている途中の応答。書き終わると、同じ場所で Markdown の本文に入れ替わる
const WRITING = '## 原因\n\n`useEffect` の依存の配列に **`onSubmit`** が足りず、送信のたびに二重に呼ばれていました。\n\n| ファイル | 直したこと |\n| --- | --- |\n| src/Login.tsx | 依存の配列を直した |\n\nテストも通っています。';

// 0.05 秒ごとに数文字ずつ書き足し、書き終わったら本文に入れ替える（入れ替わった本文は、ふわっと出さない）。少し置いて、次の返答を書き始める
function WritingPane() {
  const [round, setRound] = useState(0);
  const [length, setLength] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setLength((n) => n + 4), 50);
    return () => clearInterval(timer);
  }, [round]);
  useEffect(() => {
    if (length < WRITING.length + 40) return;
    setLength(0);
    setRound((r) => r + 1);
  }, [length]);
  const done = Array.from({ length: round }, (_, i): ChatItem => ({ kind: 'text', id: `w${i}`, text: WRITING, settled: true }));
  const writing = length < WRITING.length ? [{ id: `m${round}:0`, kind: 'text' as const, text: WRITING.slice(0, length) }] : [];
  const items = [...conversation(4), ...done, ...(length >= WRITING.length ? [{ kind: 'text' as const, id: `w${round}`, text: WRITING, settled: true as const }] : [])];
  return <Pane items={items} running partial={writing} />;
}

const meta = {
  title: 'チャット/ペイン',
  component: Pane,
  parameters: { bare: true },
  args: { items: conversation(30) },
} satisfies Meta<typeof Pane>;

export default meta;
type Story = StoryObj<typeof meta>;

export const 長い会話: Story = {};

export const 思考を挟む会話: Story = { args: { items: withThinking } };

export const 未知のイベントを挟む会話: Story = { args: { items: withUnknown } };

export const 返答が増える: Story = { render: () => <GrowingPane /> };

export const 書いている途中: Story = {
  args: {
    items: conversation(4),
    running: true,
    partial: [
      { id: 'm:0', kind: 'thinking', text: '送信のたびに二重に呼ばれている。useEffect の依存の配列を見る。' },
      { id: 'm:1', kind: 'text', text: WRITING.slice(0, 90) },
    ],
  },
};

export const 書いている途中の文が伸びる: Story = { render: () => <WritingPane /> };

// 切れ目の無い長い URL を含む行（チェックリストの返信の知らせ・開ける知らせ・お知らせ・エラー・質問の答え・思考。longUrlRows.ts）を、
// いちばん狭い列で。どれも列の幅で折り返し、一覧は横にスクロールしない（直す前は、中央揃えの知らせの帯が左右の両端で切れ、一覧ごと横にずれた）
export const 長いURLの知らせ: Story = {
  args: { width: 320, items: [...conversation(2), ...LONG_URL_ITEMS], running: true, partial: LONG_URL_PARTIAL },
};

// 長い会話の最後に、許可の確認のカード。少し上へスクロールして選択肢が下端に来ても、「最新のメッセージへ」のボタンは選択肢に重ならない
// （カードが見えている間は出さない）。カードが見えなくなるまで上へスクロールすると出る
export const 許可の確認を待っている長い会話: Story = {
  args: {
    items: conversation(30),
    running: true,
    permission: {
      id: 'req-1',
      tool: 'Bash',
      title: 'Claude wants to run a command',
      description: 'テストを流す',
      input: { command: 'npm test -- --run test/session-manager.test.ts', description: 'テストを流す' },
      reason: null,
      always: ['Bash(npm test:*)'],
      plan: null,
      agent: null,
    },
  },
};

// 長い会話の最後に、プレビュー付きの質問のカード。プレビューの高さは選択肢ごとに違う。
// プレビューはホバーした選択肢のものを、カードの右（エディタの側）に、選択肢の高さにそろえてポップアップで出し、カードの高さは変えない。
// 右に場所が足りなければ（表示の幅を狭くする）、カードの上に出す。
// 直す前: プレビューをカードの中に出していたので、ホバーで高さが変わってカードが上下に動き（一覧は最下部を保つ）、止めたマウスの下に
// 別の選択肢が来てプレビューが替わり、また動くのを繰り返した
export const プレビュー付きの質問を待っている長い会話: Story = {
  args: {
    items: conversation(30),
    running: true,
    question: {
      id: 'q-1',
      answered: {},
      questions: [
        {
          question: '設定の画面の並べ方はどうしますか？',
          header: '並べ方',
          multiSelect: false,
          options: [
            {
              label: '縦に並べる',
              description: '項目を上から下へ並べる',
              preview: ['┌────────┐', ...Array.from({ length: 8 }, (_, i) => `│ 項目 ${i + 1} │`), '└────────┘'].join('\n'),
            },
            { label: '横に並べる', description: '項目を左から右へ並べる', preview: '┌──────┬──────┐\n│ 項目 │ 項目 │\n└──────┴──────┘' },
            { label: 'タブで分ける', description: 'プレビューの無い選択肢' },
          ],
        },
      ],
    },
  },
};

// 質問に答えたあと。答えはカードとして会話に残る。選択肢と一緒に送った補足（会話ログの annotations の notes）は、答えの下に出す。
// 2 問めは、選択肢に無い答え（入力だけで答えた）
export const 質問への回答: Story = {
  args: {
    items: [
      { kind: 'user', id: 'u1', text: '設定の画面を作り直してください。' },
      {
        kind: 'tool',
        id: 'ask1',
        name: 'AskUserQuestion',
        target: '',
        status: 'done',
        input: '{}',
        answers: [
          { header: '並べ方', question: '設定の画面の並べ方はどうしますか？', answer: '縦に並べる', notes: '余白は広めに\n2 列で並べたい' },
          { header: '色', question: '画面の色はどうしますか？', answer: '目に優しい緑' },
        ],
      },
      { kind: 'text', id: 't1', text: '縦に並べ、余白を広めにして 2 列で作ります。' },
    ],
  },
};

const LITELLM = { id: 'f1', name: 'litellm', path: '/Users/me/.claude/settings-litellm.json', error: null, model: 'sonnet' };

// 設定ファイルの選択欄は、登録が 0 件でも入力欄の下に出る（「管理…」から最初の 1 件を登録する）。標準のままなら、色は付かない
export const 設定ファイルが無い: Story = {
  beforeEach: () => mockApi({ 'settingsFiles.list': () => Promise.resolve([]) }),
};

// 登録した設定ファイルがあるとき。標準のままなので、色は付かない
export const 設定ファイルを選べる: Story = {
  beforeEach: () => mockApi({ 'settingsFiles.list': () => Promise.resolve([LITELLM]) }),
};

// 標準以外の設定ファイルで動いているセッション。取り違えないよう、選択欄に色が付く（一覧の行にも名前が出る）
export const 設定ファイルで動いている: Story = {
  beforeEach: () => mockApi({ 'settingsFiles.list': () => Promise.resolve([LITELLM]) }),
  args: { settingsFile: 'f1' },
};

// 選んでいた設定ファイルを登録から外したとき。黙って標準に見せず、「（登録なし）」と出す
export const 設定ファイルの登録なし: Story = {
  beforeEach: () => mockApi({ 'settingsFiles.list': () => Promise.resolve([]) }),
  args: { settingsFile: 'f1' },
};

const WORKTREE: SessionWorktree = { name: 'tc-1002-k3x9', branch: 'worktree-tc-1002-k3x9', root: '/Users/me/work/app', preparing: null };

// worktree の準備の途中（package-lock.json が元のフォルダと違うので npm install している）。最初の指示は、準備が終わるのを待って送る。
// 「ターミナルで見る」（モニターのアイコンのボタン）で、npm install の進み具合のタブを出す
export const worktreeの準備中: Story = {
  args: { items: [], worktree: { ...WORKTREE, preparing: 'installing' }, pending: 'ログイン画面のバグを直してください。' },
};

// worktree の準備が終わったあと。何をしたかを、知らせとして出す
export const worktreeで始めた: Story = {
  args: {
    items: [
      { kind: 'info', id: 'i1', text: 'worktree .claude/worktrees/tc-1002-k3x9（ブランチ worktree-tc-1002-k3x9）で始めました。node_modules は元のフォルダから複製しました' },
      ...conversation(2),
    ],
    worktree: WORKTREE,
  },
};

// 予約したメッセージ（時刻を指定して送信）。チャットの末尾に、点線の枠で出す。時刻を待っている・送っている途中（手が空くのを待っている）・
// 時刻に送れなかった・送れなかった、の 4 つ。入力欄の時計のボタンで、時刻を選ぶメニューが開く。
// Claude が自分に入れた予約（schedule_wakeup）は、「Claude の予約」の印を付けて、Claude の色で出す
const later = (minutes: number) => Date.now() + minutes * 60_000;
const SCHEDULED: ScheduledMessage[] = [
  { id: 'm1', sessionId: 's1', text: '昨日の変更のテストを流して、落ちたものを直してください。', attachments: [], pastes: [], at: later(90), createdAt: 0, state: 'scheduled', error: null },
  { id: 'm2', sessionId: 's1', text: '/compact', attachments: [], pastes: [], at: later(-1), createdAt: 0, state: 'sending', error: null },
  { id: 'm3', sessionId: 's1', text: 'PR の説明を書いてください。', attachments: ['/tmp/a.png'], pastes: [], at: later(-600), createdAt: 0, state: 'missed', error: null },
  { id: 'm4', sessionId: 's1', text: 'ビルドしてください。', attachments: [], pastes: [], at: later(-30), createdAt: 0, state: 'failed', error: 'Claude Code が終了しました' },
  {
    id: 'm5',
    sessionId: 's1',
    text: '子セッション「登録画面」と「一覧画面」の状態を get_session で確かめる。終わっていなければ、次の予約を入れる。',
    attachments: [],
    pastes: [],
    at: later(5),
    createdAt: 0,
    state: 'scheduled',
    error: null,
    by: 'claude',
  },
];

export const 予約したメッセージ: Story = {
  args: { items: conversation(4), scheduled: SCHEDULED, input: 'あしたの朝、依存を更新してください。' },
};

// 作業中に送った発言。Claude Code に渡したばかりのものは「送信中」（見た目は発言と同じ）、Claude Code が順番待ちにしたものは
// 「順番待ち」（点線）で、会話に出るまで末尾に出す。進み具合は main が stream-json の行から作って知らせる
export const 送信中と順番待ち: Story = {
  args: {
    items: conversation(4),
    running: true,
    unsent: [
      { id: 'q1', text: 'ついでに README も直してください。', pastes: [], images: 0, state: 'queued' },
      { id: 'q2', text: 'このスクリーンショットも見てください。', pastes: [], images: 1, state: 'sending' },
    ],
  },
  beforeEach: () => {
    mockApi({ 'sessions.progress': () => Promise.resolve({ phase: 'writing', elapsed: '1m 5s', tokens: '1.2k' }) });
  },
};

// 「親にする」（ヘッダーの組織図のアイコン）。セッションのフォルダに TANACODE_PARENT.md があるので押せる。
// 押すと、TANACODE_PARENT.md を Claude に 1 回読ませ、チャットには知らせとして出る（開くと、前書きと中身が読める）
const PARENT_RULES = '# 親として動くときの決まり\n- 作業は子のセッションに任せ、自分は見張る\n- 子には worktree で始めさせる';
export const 親にした: Story = {
  args: {
    items: [
      ...conversation(2),
      {
        kind: 'notice',
        id: 'n-parent',
        text: t('chat.transcript.parentRole', { file: 'TANACODE_PARENT.md' }),
        detail: `${t('chat.parentRole.intro', { file: 'TANACODE_PARENT.md' })}\n\n${PARENT_RULES}`,
      },
      { kind: 'text', id: 't-parent', text: '分かりました。これからは作業を子のセッションに任せ、進み具合を見張ります。' },
    ],
  },
  beforeEach: () => {
    mockApi({ 'sessions.parentInstructions': () => Promise.resolve('/Users/me/work/app/TANACODE_PARENT.md') });
  },
};

// 作業中に「親にする」を押したとき。順番待ちに入り、今のターンが終わると読ませる
export const 親にするを順番待ち: Story = {
  args: {
    items: conversation(4),
    running: true,
    unsent: [{ id: 'q1', text: t('chat.parentRole.queued', { file: 'TANACODE_PARENT.md' }), pastes: [], images: 0, state: 'queued' }],
  },
  beforeEach: () => {
    mockApi({
      'sessions.parentInstructions': () => Promise.resolve('/Users/me/work/app/TANACODE_PARENT.md'),
      'sessions.progress': () => Promise.resolve({ phase: 'writing', elapsed: '42s', tokens: '0.8k' }),
    });
  },
};

// セッションのフォルダに TANACODE_PARENT.md が無いとき。「親にする」は押せず、ツールチップに置けば使えることを出す
export const 親にするファイルが無い: Story = {
  args: { items: conversation(2) },
  beforeEach: () => {
    mockApi({ 'sessions.parentInstructions': () => Promise.resolve(null) });
  },
};

// 子セッションで、作業中に親セッションの Claude から届いた指示。会話に出たときと同じく、親の見出しを付けて人の発言と見分ける
export const 親からの指示の順番待ち: Story = {
  args: {
    items: conversation(2),
    running: true,
    child: true,
    unsent: [{ id: 'q1', text: 'ログインのテストも直してください。終わったら report_result で知らせてください。', pastes: [], images: 0, state: 'queued', parent: PARENT.id }],
  },
  beforeEach: () => {
    mockApi({ 'sessions.progress': () => Promise.resolve({ phase: 'thinking', elapsed: '12s', tokens: null }) });
  },
};

// Claude Code の起動に時間がかかっている（initialize の返事が無いまま 10 秒を過ぎた）。経過と、Claude Code の標準エラーの末尾を出す
// （MCP サーバーやフックを待っている・止まっている理由が出ることがある）
export const 起動に時間がかかっている: Story = {
  args: { items: [], starting: true },
  beforeEach: () => {
    mockApi({
      'sessions.progress': () =>
        Promise.resolve({
          phase: 'starting',
          elapsed: '25s',
          tokens: null,
          stderr: '[MCP] Connecting to "postgres" (stdio)…\n[MCP] "postgres": still waiting for the server to start (20s)\n[SessionStart hook] npm run setup: installing dependencies…',
        }),
    });
  },
};

// 貼り付けた長い文（4 行以上・800 文字より長いもの）は、入力欄で札になる（Claude Code の CLI の [Pasted text #1 +30 lines] と同じ）。
// 札には冒頭の文字と行数を出し、押すと中身を確かめられ、× で外せる。送った発言・予約したメッセージにも、同じ札で出す
const PASTED_LOG = Array.from({ length: 30 }, (_, i) => `2026-10-12T09:${String(i).padStart(2, '0')}:00Z ERROR request ${i + 1} failed: connect ECONNREFUSED 127.0.0.1:5432`).join('\n');
const PASTED_ARTICLE = 'セッションは、作業フォルダごとに会話を分けて持ちます。'.repeat(40);
export const 貼り付けた長い文の札: Story = {
  args: {
    items: [
      { kind: 'user', id: 'u1', text: 'このログを見て、原因を教えてください。', pastes: [PASTED_LOG, PASTED_ARTICLE] },
      { kind: 'text', id: 'a1', text: 'データベースに接続できていません。5432 番で PostgreSQL が動いているかを確かめてください。' },
    ],
    scheduled: [{ id: 'm1', sessionId: 's1', text: 'あとで、このログも見てください。', attachments: [], pastes: [PASTED_LOG], at: later(90), createdAt: 0, state: 'scheduled', error: null }],
    // ターミナルの「Claude へ送る」などで差し込んだ長い文も、札になる
    input: PASTED_LOG,
  },
};

// ターミナルモード。ヘッダーは残し、チャットと入力欄の代わりに Claude Code そのものの画面を出す。モニターのアイコンでチャットに戻る
const CLAUDE_SCREEN = [
  '\x1b[38;5;208m✻\x1b[0m Welcome to \x1b[1mClaude Code\x1b[0m',
  '',
  '\x1b[2m>\x1b[0m ログイン画面のバグを直してください。',
  '',
  '\x1b[38;5;114m⏺\x1b[0m \x1b[1mRead\x1b[0m(src/Login.tsx)',
  '  \x1b[2m⎿  Read 84 lines\x1b[0m',
  '',
  '\x1b[38;5;114m⏺\x1b[0m `useEffect` の依存の配列を直しました。テストも通っています。',
  '',
  '\x1b[2m────────────────────────────────────────────────\x1b[0m',
  '❯ ',
].join('\r\n');
const showClaudeScreen = () =>
  mockApi({
    'pty.onData': (listener) => {
      (listener as (payload: { sessionId: string; data: string }) => void)({ sessionId: session.id, data: CLAUDE_SCREEN });
      return () => {};
    },
  });

// チャットの列を狭めたときのヘッダー。ボタンがすべて出る（メーター・Remote Control・離席モード・最適化圧縮・親にする・再起動・書き出す・
// ターミナルモード）。列が 390px より狭いと、あまり使わないボタン（親にする・再起動・書き出す）を「…」のメニューにまとめ、右端のボタンを欄の中に収める
export const 狭い列のヘッダー: Story = { args: { items: conversation(4), width: 360, contextTokens: 92_000 } };

// アプリで狭められるいちばん狭い幅（320px）
export const いちばん狭い列のヘッダー: Story = { args: { items: conversation(4), width: 320, contextTokens: 92_000 } };

// 広い列（既定の 400px）では、ボタンを今までどおり並べる（「…」は出さない）
export const 広い列のヘッダー: Story = { args: { items: conversation(4), width: 400, contextTokens: 92_000 } };

// ターンの終わりに Claude Code が予想した次の発言（prompt_suggestion）。入力欄が空のときだけ、チャット欄の上にグラデーションの枠のボタンで出す。押すと入力欄に入る
export const 次の返信の候補: Story = { args: { items: conversation(4), suggestion: 'テストも足して、npm test で通ることを確かめてください' } };

// 長い候補も、押してよいかを読んで決められるよう、省略せずに全文を折り返して出す
export const 長い次の返信の候補: Story = {
  args: {
    items: conversation(4),
    width: 360,
    suggestion: 'このまま PR を作って、CI が通ったら squash でマージしてください。マージしたら develop を手元に取り込んでおいてください',
  },
};

export const ターミナルモード: Story = {
  beforeEach: showClaudeScreen,
  args: { items: conversation(4), terminalMode: true },
};

// コードへのコメントは、画面の下に出す。「入力欄に貼る」で Claude Code の入力欄に貼る
const COMMENTS: ReviewComment[] = [
  { id: 'c1', path: 'src/tax.ts', startLine: 3, endLine: 3, quote: 'const rate = 0.1;', text: '税率は引数で受け取るようにしてください' },
  { id: 'c2', path: 'src/cart/total.ts', startLine: 12, endLine: 18, quote: 'function total() {}', text: '端数は切り捨てで' },
];
export const ターミナルモードでコメントがある: Story = {
  beforeEach: showClaudeScreen,
  args: { items: conversation(4), terminalMode: true, comments: COMMENTS },
};

// ターミナルモードで Claude Code が終わった（/exit など）。チャットには戻さず、画面の下に終了と「再開」を出す。
// 再開もターミナルモードで起動する。チャットには、ヘッダーのターミナルモードのボタンで戻す
export const ターミナルモードで止まった: Story = {
  beforeEach: showClaudeScreen,
  args: { items: conversation(4), terminalMode: true, exited: true },
};

// 切り替えた先の TUI が、起動を終える前に終わった（フォルダの信頼の確認で「No, exit」など）。終了コードの代わりに、わけを出す
// （わけは main が画面の言語で作る。ツールバーの言語に合わせるため、描くときに作る）
export const ターミナルモードで起動の前に終わった: Story = {
  beforeEach: showClaudeScreen,
  args: { items: conversation(4), terminalMode: true, exited: true },
  render: (args) => <Pane {...args} exitReason={t('main.terminal.tuiExited', { code: 1 })} />,
};

// 起動し直したときの知らせ（screen の付いたお知らせ）。チャットは隠れているので、画面の下にも出す。× で閉じる（チャットには残る）。
// 上: チャットに戻した先が起動の途中で終わって、ターミナルモードに戻した（開くと標準エラーの末尾）/ 下: 起動し直して権限モードを下げた
export const ターミナルモードで起動し直したときの知らせ: Story = {
  beforeEach: showClaudeScreen,
  args: { items: conversation(4), terminalMode: true },
  render: (args) => (
    <Pane
      {...args}
      items={[
        ...args.items,
        {
          kind: 'info',
          id: 'switch-back:1',
          text: t('main.terminal.chatExited', { code: 1 }),
          detail: 'Error: Invalid settings file: /Users/me/.claude/settings.json',
          warning: true,
          screen: true,
        },
        {
          kind: 'info',
          id: 'mode-lowered:1',
          text: t('main.session.modeCapped', { from: t('composer.mode.auto'), to: t('composer.mode.acceptEdits') }),
          warning: true,
          screen: true,
        },
      ]}
    />
  ),
};

