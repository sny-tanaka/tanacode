// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '@shared/ipc';
import type { PendingQuestion } from '@shared/questions';
import { ClaudePane } from '../../src/renderer/src/chat/ClaudePane';
import { insertIntoChat } from '../../src/renderer/src/chat/insertInput';
import { EMPTY_CHAT, fixedPartial, type ChatItem, type ChatState } from '../../src/renderer/src/chat/chatState';
import { closeSettingsFilesDialog } from '../../src/renderer/src/chat/settingsFiles';
import type { ReviewComment } from '../../src/renderer/src/review/comments';
import './dom';
import { mockApi } from './mock-api';

// チャットのペイン（ClaudePane）のヘッダー・入力欄の下の選択欄・チャットの中の案内のボタンを押して、開いているセッションに効くかを確かめる。
// どのボタンも、描き直してほかのセッションに切り替えた直後に押したら、新しいセッションに効くか

// ペインはコメントの本文を作る関数（formatComments）を LineComments から読むので、Monaco も読み込まれる。ペインでは使わないので、空にして速くする
vi.mock('../../src/renderer/src/editor/monaco', () => ({ monaco: {} }));

const summary = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  title: `セッション ${id}`,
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
  ...over,
});
const S1 = summary('s1', { mode: 'manual' });
const S2 = summary('s2', { model: 'opus', effort: 'high', settingsFile: 'f1', remoteControl: true });
// フックが答えを待っている質問
const questionOf = (id: string, question: string): PendingQuestion => ({ id, questions: [{ question, header: '確認', multiSelect: false, options: [{ label: 'はい', description: '' }] }], answered: {} });
const USER: ChatItem = { kind: 'user', id: 'u1', text: 'ログインを直してください' };
const chatOf = (over: Partial<ChatState> = {}): ChatState => ({ ...EMPTY_CHAT, status: 'idle', items: [USER], ...over });

type Props = ComponentProps<typeof ClaudePane>;
const noop = () => {};
function props(over: Partial<Props> = {}): Props {
  return {
    session: S1,
    sessions: [S1, S2],
    onSelectSession: noop,
    chat: chatOf(),
    workflows: new Map(),
    subagents: new Map(),
    bashTasks: new Map(),
    contextTokens: null,
    statusLine: null,
    tasks: [],
    activeTaskKey: null,
    onOpenTask: noop,
    onStopTask: noop,
    stoppingTasks: new Set(),
    terminalOpen: false,
    comments: [],
    onCommentsChange: noop,
    onShowComment: noop,
    onShowContext: noop,
    onShowShell: noop,
    onToggleTerminal: noop,
    onOpenFile: noop,
    onResume: noop,
    onUnarchive: noop,
    onSend: noop,
    pending: null,
    onTakePending: () => null,
    scheduled: [],
    ...over,
  };
}

let api: ReturnType<typeof mockApi>;
let alerts: string[];
let confirms: string[];
let confirmAnswer: boolean;
function install(responses: Parameters<typeof mockApi>[0] = {}) {
  api = mockApi({ 'settingsFiles.list': () => Promise.resolve([{ id: 'f1', name: 'LiteLLM', path: '/Users/me/.claude/litellm.json', error: null, model: null }]), ...responses });
  api.install();
}
beforeEach(() => {
  install();
  localStorage.removeItem('tanacode.compactMode');
  alerts = [];
  confirms = [];
  confirmAnswer = true;
  vi.spyOn(window, 'alert').mockImplementation((message) => void alerts.push(String(message)));
  vi.spyOn(window, 'confirm').mockImplementation((message) => {
    confirms.push(String(message));
    return confirmAnswer;
  });
});
afterEach(() => {
  cleanup();
  closeSettingsFilesDialog();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// IPC の返事を待つ
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const box = () => document.querySelector('.chat-input textarea') as HTMLTextAreaElement;
const selectByTitle = (prefix: string) => document.querySelector(`.chat-options select[title^="${prefix}"]`) as HTMLSelectElement;

describe('前の会話を読み足す（スマホの画面）', () => {
  it('行が届くのと読み終わりが同じ描画になっても、読んでいた行の位置を保つ', async () => {
    // jsdom には配置が無いので、一覧の高さを行の数から作る
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this.children.length * 100;
    });
    const row = (i: number) => ({ kind: 'text' as const, id: `t${i}`, text: `${i} 番目` });
    const rows = (from: number) => Array.from({ length: 40 - from }, (_, i) => row(from + i));
    let done = noop;
    const onLoadEarlier = () => new Promise<void>((resolve) => (done = resolve));
    const view = render(<ClaudePane {...props({ chat: chatOf({ items: rows(30), earlier: { targets: {} } }), onLoadEarlier })} />);
    const list = document.querySelector('.chat-list') as HTMLElement;
    const button = screen.getByRole('button', { name: '前の会話を表示' }) as HTMLButtonElement;
    list.scrollTop = 50;
    const fromBottom = list.scrollHeight - 50;
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    await act(async () => {
      done();
      await Promise.resolve();
      view.rerender(<ClaudePane {...props({ chat: chatOf({ items: rows(0) }), onLoadEarlier })} />);
    });
    expect(screen.queryByRole('button', { name: '前の会話を表示' })).toBeNull();
    expect(list.scrollHeight - list.scrollTop).toBe(fromBottom);
  });
});

describe('ヘッダー', () => {
  it('Remote Control のスイッチは、開いているセッションの切り替えを頼み、終わるまで押せない。描き直してセッションが変わったら、そのセッションのものを切り替える', async () => {
    let answer: (error: string | null) => void = noop;
    install({ 'sessions.setRemoteControl': () => new Promise((resolve) => (answer = resolve)) });
    const view = render(<ClaudePane {...props()} />);
    const toggle = () => screen.getByRole('switch', { name: 'Remote Control' }) as HTMLButtonElement;
    await settle();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle());
    expect(api.argsOf('sessions.setRemoteControl')).toEqual([['s1', true]]);
    expect(toggle().disabled).toBe(true);
    await act(async () => answer(null));
    expect(toggle().disabled).toBe(false);
    expect(alerts).toEqual([]);

    view.rerender(<ClaudePane {...props({ session: S2 })} />);
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle());
    expect(api.argsOf('sessions.setRemoteControl').at(-1)).toEqual(['s2', false]);
    // 切り替えられなかったら、わけを出す
    await act(async () => answer('Claude Code が質問の答えを待っているため、今は切り替えられません'));
    expect(alerts).toEqual(['Claude Code が質問の答えを待っているため、今は切り替えられません']);
    expect(toggle().disabled).toBe(false);
  });

  it('「親にする」は、開いているセッションの TANACODE_PARENT.md を読ませる。作業中も押せる。描き直してセッションが変わったら、そのセッションに効く', async () => {
    install({ 'sessions.parentInstructions': (id: never) => Promise.resolve(`/work/${id}/TANACODE_PARENT.md`) });
    const view = render(<ClaudePane {...props()} />);
    const parent = () => screen.getByRole('button', { name: '親にする' }) as HTMLButtonElement;
    await settle();
    expect(api.argsOf('sessions.parentInstructions')).toEqual([['s1']]);
    expect(parent().disabled).toBe(false);
    expect(parent().getAttribute('data-tip')).toContain('このセッションを親にします。TANACODE_PARENT.md を Claude に 1 回読ませます');
    fireEvent.click(parent());
    expect(api.argsOf('sessions.becomeParent')).toEqual([['s1']]);
    // 押した印は付けない（押すたびに 1 回読ませる）
    fireEvent.click(parent());
    expect(api.argsOf('sessions.becomeParent')).toEqual([['s1'], ['s1']]);
    view.rerender(<ClaudePane {...props({ chat: chatOf({ status: 'running' }) })} />);
    expect(parent().disabled).toBe(false);
    view.rerender(<ClaudePane {...props({ session: S2 })} />);
    await settle();
    expect(api.argsOf('sessions.parentInstructions').at(-1)).toEqual(['s2']);
    fireEvent.click(parent());
    expect(api.argsOf('sessions.becomeParent').at(-1)).toEqual(['s2']);
  });

  it('「親にする」は、ファイルが無ければ押せず、わけを出す。置いたことが見張りで分かると押せる。読ませられなかったら、わけを出す', async () => {
    let found: string | null = null;
    install({
      'sessions.parentInstructions': () => Promise.resolve(found),
      'sessions.becomeParent': () => Promise.reject(new Error("Error invoking remote method 'sessions:become-parent': Error: TANACODE_PARENT.md が見つかりません")),
    });
    render(<ClaudePane {...props()} />);
    const parent = () => screen.getByRole('button', { name: '親にする' }) as HTMLButtonElement;
    await settle();
    expect(parent().disabled).toBe(true);
    expect(parent().getAttribute('data-tip')).toBe('セッションのフォルダに TANACODE_PARENT.md（親として動くときの決まり）を置くと使えます');
    found = '/work/s1/TANACODE_PARENT.md';
    await act(async () => api.emit('workspace.onFilesChanged', { root: '/work/s1', paths: ['TANACODE_PARENT.md'] }));
    await settle();
    expect(parent().disabled).toBe(false);
    fireEvent.click(parent());
    await settle();
    expect(alerts).toEqual(['親にできませんでした: TANACODE_PARENT.md が見つかりません']);
  });

  // 「…」は、欄が狭いときだけ CSS（@container）で出る。テストでは CSS を読まないので、いつも押せる
  it('「…」（その他の操作）は、親にする・再起動・書き出すのメニューを開く。開いているときに押すと閉じる。押せない「親にする」には、わけを添える', async () => {
    install({ 'sessions.parentInstructions': () => Promise.resolve(null) });
    render(<ClaudePane {...props()} />);
    await settle();
    const more = () => screen.getByRole('button', { name: 'その他の操作' });
    const items = () => screen.queryAllByRole('menuitem') as HTMLButtonElement[];
    expect(items()).toEqual([]);
    fireEvent.click(more());
    expect(more().getAttribute('aria-expanded')).toBe('true');
    expect(items().map((item) => [item.textContent, item.disabled, item.getAttribute('data-tip')])).toEqual([
      ['親にする', true, 'セッションのフォルダに TANACODE_PARENT.md（親として動くときの決まり）を置くと使えます'],
      ['再起動', false, null],
      ['作業を書き出す…', false, null],
    ]);
    // 開いているときに押すと、閉じるだけ（外を押したことにして閉じ、すぐ開き直さない）
    fireEvent.mouseDown(more());
    fireEvent.click(more());
    expect(items()).toEqual([]);
    expect(more().getAttribute('aria-expanded')).toBe('false');
    // 外を押しても閉じる
    fireEvent.click(more());
    fireEvent.mouseDown(document.body);
    expect(items()).toEqual([]);
    // 項目は、ヘッダーのボタンと同じことをする
    fireEvent.click(more());
    fireEvent.click(screen.getByRole('menuitem', { name: '再起動' }));
    expect(api.argsOf('sessions.restart')).toEqual([['s1']]);
    expect(items()).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(more());
    fireEvent.click(screen.getByRole('menuitem', { name: '作業を書き出す…' }));
    expect(within(screen.getByRole('dialog')).getByText('作業を書き出す')).toBeTruthy();
  });

  it('「親にする」は、子のセッション・止まっているセッションには出さない', async () => {
    install({ 'sessions.parentInstructions': () => Promise.resolve('/work/TANACODE_PARENT.md') });
    const view = render(<ClaudePane {...props({ session: { ...S1, parentId: 'p1' } })} />);
    await settle();
    expect(screen.queryByRole('button', { name: '親にする' })).toBeNull();
    expect(api.argsOf('sessions.parentInstructions')).toEqual([]);
    view.rerender(<ClaudePane {...props({ chat: chatOf({ status: 'exited' }) })} />);
    await settle();
    expect(screen.queryByRole('button', { name: '親にする' })).toBeNull();
  });

  it('「最適化圧縮」は、main に流れを始めさせる（/compact は送らない）。作業中・会話がまだ無いときは押せない', async () => {
    const onSend = vi.fn();
    const view = render(<ClaudePane {...props({ onSend })} />);
    const compact = () => screen.getByRole('button', { name: '最適化圧縮' }) as HTMLButtonElement;
    await act(async () => {});
    expect(api.argsOf('compact.get')).toEqual([['s1']]);
    fireEvent.click(compact());
    expect(api.argsOf('compact.start')).toEqual([['s1']]);
    expect(onSend).not.toHaveBeenCalled();
    view.rerender(<ClaudePane {...props({ onSend, chat: chatOf({ status: 'running' }) })} />);
    expect(compact().disabled).toBe(true);
    view.rerender(<ClaudePane {...props({ onSend, session: S2, chat: chatOf({ items: [] }) })} />);
    expect(compact().disabled).toBe(true);
    expect(api.argsOf('compact.start')).toHaveLength(1);
  });

  it('最適化圧縮が進んでいる間は、段階をツールチップに出して押せない。再開の文を待っている・取りやめたことは、ボタンの左に出す', async () => {
    render(<ClaudePane {...props()} />);
    const compact = () => screen.getByRole('button', { name: '最適化圧縮' }) as HTMLButtonElement;
    const status = (over: object) => act(async () => api.emit('compact.onChanged', { sessionId: 's1', status: { phase: null, failure: null, unavailable: null, ...over } }));
    await status({ phase: 'finalizing' });
    expect(compact().disabled).toBe(true);
    expect(compact().getAttribute('aria-busy')).toBe('true');
    expect(compact().getAttribute('data-tip')).toBe('最適化圧縮: 続きに要ることを、Claude がチェックリストに書いています');
    await status({ phase: 'waiting' });
    expect(screen.getByRole('status').textContent).toBe('再開の文を送るのを待っています');
    // ほかのセッションの知らせでは変えない
    await act(async () => api.emit('compact.onChanged', { sessionId: 's2', status: { phase: null, failure: 'busy', unavailable: null } }));
    expect(compact().disabled).toBe(true);
    await status({ failure: 'interrupted' });
    expect(compact().disabled).toBe(false);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('最適化圧縮を取りやめました');
    expect(alert.getAttribute('data-tip')).toBe('仕上げを中断したので、最適化圧縮を取りやめました。会話は消していません');
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('最適化圧縮の枠の中のスイッチで、このセッションの自動の最適化圧縮を切り替える。ツールチップに、始める大きさを出す', async () => {
    api = mockApi({ 'compact.get': () => Promise.resolve({ phase: null, failure: null, unavailable: null, autoPercent: 60, autoPaused: false }) });
    api.install();
    const view = render(<ClaudePane {...props()} />);
    const toggle = () => screen.getByRole('switch', { name: '自動の最適化圧縮' }) as HTMLButtonElement;
    await act(async () => {});
    // 指定の無いセッション（新しいセッション）はオン
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    // スイッチに文字は出さない（何のスイッチかは、ツールチップと読み上げの名前で伝える）
    expect(toggle().textContent).toBe('');
    expect(toggle().getAttribute('data-tip')).toContain('自動: コンテキストが 60% を超えたら、自動で最適化圧縮する');
    // 今すぐ始めるボタンと、同じ 1 つの枠に入っている
    const capsule = screen.getByRole('group', { name: '最適化圧縮' });
    expect(capsule.contains(toggle())).toBe(true);
    expect(capsule.contains(screen.getByRole('button', { name: '最適化圧縮' }))).toBe(true);
    expect(capsule.className).toBe('compact-capsule on');
    expect(toggle().getAttribute('data-tip')).toContain('オフにすると、Claude Code の自動の圧縮（要約）が動きます');
    fireEvent.click(toggle());
    expect(api.argsOf('sessions.setAutoCompact')).toEqual([['s1', false]]);
    view.rerender(<ClaudePane {...props({ session: { ...S1, autoCompact: false } })} />);
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('group', { name: '最適化圧縮' }).className).toBe('compact-capsule');
    fireEvent.click(toggle());
    expect(api.argsOf('sessions.setAutoCompact')).toEqual([['s1', false], ['s1', true]]);
  });

  it('自動を休んでいるときは、枠の左に出す。オフのセッションでは出さない', async () => {
    render(<ClaudePane {...props()} />);
    await act(async () => api.emit('compact.onChanged', { sessionId: 's1', status: { phase: null, failure: null, unavailable: null, autoPercent: 80, autoPaused: true } }));
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('自動の最適化圧縮を休んでいます');
    expect(status.getAttribute('data-tip')).toContain('右のスイッチ（自動）を入れ直すと戻ります');
    cleanup();
    render(<ClaudePane {...props({ session: { ...S1, autoCompact: false } })} />);
    await act(async () => api.emit('compact.onChanged', { sessionId: 's1', status: { phase: null, failure: null, unavailable: null, autoPercent: 80, autoPaused: true } }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('「MCP → チェックリスト」がオフのときは、最適化圧縮を押せず、理由をツールチップに出す', async () => {
    api = mockApi({ 'compact.get': () => Promise.resolve({ phase: null, failure: null, unavailable: 'checklist-off' }) });
    api.install();
    render(<ClaudePane {...props()} />);
    const compact = () => screen.getByRole('button', { name: '最適化圧縮' }) as HTMLButtonElement;
    await act(async () => {});
    expect(compact().disabled).toBe(true);
    expect(compact().getAttribute('data-tip')).toBe('メニューの「tanacode → MCP の設定…」で「チェックリスト」をオンにすると使えます');
    fireEvent.click(compact());
    expect(api.argsOf('compact.start')).toEqual([]);
    // 自動のスイッチも押せず、同じ理由を出す（オンの指定でも、オフに見せる）
    const toggle = screen.getByRole('switch', { name: '自動の最適化圧縮' }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(toggle.getAttribute('data-tip')).toBe('メニューの「tanacode → MCP の設定…」で「チェックリスト」をオンにすると使えます');
  });

  it('発言の「ここまで戻す」は、開いているセッションで、コードを戻すと変わるファイルを調べてから、戻すものを選ばせる。見つからなければ、わけを出す', async () => {
    const preview = { files: ['/Users/me/work/app/src/login.ts', '/Users/me/work/app/test/login.test.ts'], insertions: 12, deletions: 3, codeError: null };
    install({
      'screen.rewindPreview': (id: never) => Promise.resolve(id === 's1' ? preview : null),
      'screen.rewind': () => Promise.resolve({ ok: true, prefillText: 'ログインを直してください', error: null }),
    });
    const view = render(<ClaudePane {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    expect(api.argsOf('screen.rewindPreview')).toEqual([['s1', 'u1']]);
    const card = () => document.querySelector('.menu-card.rewind');
    expect(card()?.textContent).toContain('コードを戻すと、2 個のファイルが変わります（+12 −3）');
    // ファイルは作業フォルダからの相対パスで出す
    expect(card()?.querySelector('.menu-context')?.textContent).toBe('src/login.ts\ntest/login.test.ts');
    fireEvent.change(box(), { target: { value: '書きかけ' } });
    fireEvent.click(screen.getByText('会話とコードを戻す'));
    await settle();
    expect(api.argsOf('screen.rewind')).toEqual([['s1', 'u1', { conversation: true, code: true }]]);
    // 戻した発言の文は、入力欄に戻す（打ちかけの文字の前に）。カードは閉じる
    expect(box().value).toBe('ログインを直してください\n書きかけ');
    expect(card()).toBeNull();
    // 描き直してセッションが変わったら、そのセッションで調べる。戻す先が無ければ、わけを出す
    view.rerender(<ClaudePane {...props({ session: S2, chat: chatOf({ items: [{ kind: 'user', id: 'u9', text: 'テストを足して' }] }) })} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await waitFor(() => expect(alerts).toEqual(['巻き戻し先の発言が見つかりませんでした']));
    expect(api.argsOf('screen.rewindPreview').at(-1)).toEqual(['s2', 'u9']);
    // 作業中は巻き戻せない
    view.rerender(<ClaudePane {...props({ session: S2, chat: chatOf({ status: 'running' }) })} />);
    expect(screen.queryByRole('button', { name: 'ここまで戻す' })).toBeNull();
  });

  it('巻き戻し: 変わるファイルが無ければ、会話を戻すだけを出す。コードを戻せないときは理由を出す。戻せなかったら、わけを出してカードは残す', async () => {
    let preview: unknown = { files: [], insertions: 0, deletions: 0, codeError: null };
    install({
      'screen.rewindPreview': () => Promise.resolve(preview),
      'screen.rewind': () => Promise.resolve({ ok: false, prefillText: null, error: 'stale_target' }),
    });
    render(<ClaudePane {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    const labels = () => [...document.querySelectorAll('.menu-card.rewind .menu-option-label')].map((e) => e.textContent);
    expect(labels()).toEqual(['会話を戻す']);
    expect(document.querySelector('.menu-card.rewind')?.textContent).toContain('Claude が変えたファイルはありません');
    fireEvent.click(screen.getByText('会話を戻す'));
    await settle();
    expect(api.argsOf('screen.rewind')).toEqual([['s1', 'u1', { conversation: true, code: false }]]);
    expect(alerts).toEqual(['巻き戻せませんでした（stale_target）']);
    expect(document.querySelector('.menu-card.rewind')).not.toBeNull();
    fireEvent.click(within(document.querySelector('.menu-card.rewind') as HTMLElement).getByLabelText('キャンセル'));
    expect(document.querySelector('.menu-card.rewind')).toBeNull();
    preview = { files: null, insertions: 0, deletions: 0, codeError: 'File rewinding is not enabled.' };
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    expect(document.querySelector('.menu-card.rewind')?.textContent).toContain('コードは戻せません（File rewinding is not enabled.）');
    expect(labels()).toEqual(['会話を戻す']);
  });

  it('巻き戻し: コードを戻したあとで会話を断られたら、コードは戻したことを出して、カードを閉じる', async () => {
    install({
      'screen.rewindPreview': () => Promise.resolve({ files: ['/repo/src/login.ts'], insertions: 1, deletions: 1, codeError: null }),
      'screen.rewind': () => Promise.resolve({ ok: false, prefillText: null, error: '送る予定の発言があります', codeRewound: true }),
    });
    render(<ClaudePane {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    fireEvent.click(screen.getByText('会話とコードを戻す'));
    await settle();
    expect(alerts).toEqual(['コードは戻しました。会話は戻せませんでした（送る予定の発言があります）']);
    expect(document.querySelector('.menu-card.rewind')).toBeNull();
  });

  it('巻き戻し: 下見の返事が来る前にほかのセッションへ移ったら、移った先にカードも、見つからなかったわけも出さない', async () => {
    const answers: ((preview: unknown) => void)[] = [];
    install({ 'screen.rewindPreview': () => new Promise((resolve) => answers.push(resolve)) });
    const view = render(<ClaudePane {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    view.rerender(<ClaudePane {...props({ session: S2 })} />);
    await act(async () => answers[0]({ files: [], insertions: 0, deletions: 0, codeError: null }));
    await act(async () => answers[1](null));
    expect(document.querySelector('.menu-card.rewind')).toBeNull();
    expect(alerts).toEqual([]);
  });

  it('巻き戻し: 戻している途中でほかのセッションへ移ったら、戻した文は元のセッションの書きかけに入れ、移った先の入力欄とカードには触らない', async () => {
    let finish!: (outcome: unknown) => void;
    install({
      'screen.rewindPreview': () => Promise.resolve({ files: [], insertions: 0, deletions: 0, codeError: null }),
      'screen.rewind': () => new Promise((resolve) => (finish = resolve)),
    });
    const view = render(<ClaudePane {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    fireEvent.change(box(), { target: { value: 's1 の書きかけ' } });
    fireEvent.click(screen.getByText('会話を戻す'));
    expect(api.argsOf('screen.rewind')).toEqual([['s1', 'u1', { conversation: true, code: false }]]);
    // 戻している途中に移り、移った先でも巻き戻しのカードを開く（戻している途中の印は持ち越さない）
    view.rerender(<ClaudePane {...props({ session: S2, chat: chatOf({ items: [{ kind: 'user', id: 'u9', text: 'テストを足して' }] }) })} />);
    fireEvent.change(box(), { target: { value: 's2 の書きかけ' } });
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    const option = () => screen.getByText('会話を戻す').closest('button') as HTMLButtonElement;
    expect(option().disabled).toBe(false);
    await act(async () => finish({ ok: true, prefillText: 'ログインを直してください', error: null }));
    expect(box().value).toBe('s2 の書きかけ');
    expect(document.querySelector('.menu-card.rewind')).not.toBeNull();
    expect(option().disabled).toBe(false);
    // 元のセッションに戻ると、戻した文が書きかけの前に入っている
    view.rerender(<ClaudePane {...props()} />);
    expect(box().value).toBe('ログインを直してください\ns1 の書きかけ');
  });

  it('巻き戻し: 戻している途中の印は、セッションごとに持つ（ほかのセッションでも戻し始めてから戻っても、もう一度は押せない）', async () => {
    const finishes: ((outcome: unknown) => void)[] = [];
    install({
      'screen.rewindPreview': () => Promise.resolve({ files: [], insertions: 0, deletions: 0, codeError: null }),
      'screen.rewind': () => new Promise((resolve) => finishes.push(resolve)),
    });
    const s2 = () => props({ session: S2, chat: chatOf({ items: [{ kind: 'user', id: 'u9', text: 'テストを足して' }] }) });
    const option = () => screen.getByText('会話を戻す').closest('button') as HTMLButtonElement;
    const view = render(<ClaudePane {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    fireEvent.click(option());
    view.rerender(<ClaudePane {...s2()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    fireEvent.click(option());
    view.rerender(<ClaudePane {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    expect(option().disabled).toBe(true);
    // s2 が終わっても、s1 はまだ戻している途中
    await act(async () => finishes[1]({ ok: true, prefillText: null, error: null }));
    expect(option().disabled).toBe(true);
    await act(async () => finishes[0]({ ok: true, prefillText: null, error: null }));
    expect(api.argsOf('screen.rewind').map(([id]) => id)).toEqual(['s1', 's2']);
  });

  it('巻き戻し: ほかのセッションへ移ってから、会話もコードも戻せなかった・呼び出しそのものが失敗したときも、どのセッションの話かを添える', async () => {
    const finishes: { resolve: (outcome: unknown) => void; reject: (error: unknown) => void }[] = [];
    install({
      'screen.rewindPreview': () => Promise.resolve({ files: [], insertions: 0, deletions: 0, codeError: null }),
      'screen.rewind': () => new Promise((resolve, reject) => finishes.push({ resolve, reject })),
    });
    const view = render(<ClaudePane {...props()} />);
    // s1 で戻し始めて s2 へ移る
    const rewindThenLeave = async () => {
      view.rerender(<ClaudePane {...props()} />);
      fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
      await settle();
      fireEvent.click(screen.getByText('会話を戻す'));
      view.rerender(<ClaudePane {...props({ session: S2 })} />);
    };
    await rewindThenLeave();
    await act(async () => finishes[0].resolve({ ok: false, prefillText: null, error: 'stale_target' }));
    await rewindThenLeave();
    await act(async () => finishes[1].reject(new Error('つながりません')));
    expect(alerts).toEqual(['「セッション s1」を巻き戻せませんでした（stale_target）', '「セッション s1」を巻き戻せませんでした（つながりません）']);
  });

  it('巻き戻し: 戻している途中でほかのセッションへ移ってから断られたら、どのセッションの話かを添えてわけを出す。移った先のカードは閉じない', async () => {
    let finish!: (outcome: unknown) => void;
    install({
      'screen.rewindPreview': () => Promise.resolve({ files: [], insertions: 0, deletions: 0, codeError: null }),
      'screen.rewind': () => new Promise((resolve) => (finish = resolve)),
    });
    const view = render(<ClaudePane {...props()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    fireEvent.click(screen.getByText('会話を戻す'));
    view.rerender(<ClaudePane {...props({ session: S2, chat: chatOf({ items: [{ kind: 'user', id: 'u9', text: 'テストを足して' }] }) })} />);
    fireEvent.click(screen.getByRole('button', { name: 'ここまで戻す' }));
    await settle();
    await act(async () => finish({ ok: false, prefillText: null, error: '送る予定の発言があります', codeRewound: true }));
    expect(alerts).toEqual(['「セッション s1」のコードは戻しました。会話は戻せませんでした（送る予定の発言があります）']);
    expect(document.querySelector('.menu-card.rewind')).not.toBeNull();
  });

  it('画像を保存している間にほかのセッションへ移ったら、保存した画像を移った先の入力欄に添付しない', async () => {
    let saved!: (path: string) => void;
    install({ 'attachments.save': () => new Promise<string>((resolve) => (saved = resolve)) });
    const view = render(<ClaudePane {...props()} />);
    const image = new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' });
    fireEvent.paste(box(), { clipboardData: { files: [image] } });
    await waitFor(() => expect(api.argsOf('attachments.save')).toHaveLength(1));
    view.rerender(<ClaudePane {...props({ session: S2 })} />);
    await act(async () => saved('/tmp/attachments/0123abcd-shot.png'));
    expect(screen.queryByText('画像 shot.png')).toBeNull();
  });

  it('起動を待っている発言の「取り消す」は、その発言と画像を入力欄に戻す（打ちかけの文字の前に）。取り下げられなかったら何もしない', async () => {
    let taken: { text: string; attachments: string[]; pastes: string[] } | null = { text: 'テストも足して', attachments: ['/tmp/attachments/0123abcd-shot.png'], pastes: [] };
    const onTakePending = vi.fn(() => taken);
    render(<ClaudePane {...props({ chat: chatOf({ status: 'starting', items: [] }), pending: { text: 'テストも足して', attachments: [], pastes: [] }, onTakePending })} />);
    fireEvent.change(box(), { target: { value: '書きかけ' } });
    fireEvent.click(screen.getByRole('button', { name: '取り消す' }));
    expect(onTakePending).toHaveBeenCalledTimes(1);
    expect(box().value).toBe('テストも足して\n書きかけ');
    expect(screen.getByText('画像 shot.png')).toBeTruthy();
    taken = null;
    fireEvent.click(screen.getByRole('button', { name: '取り消す' }));
    expect(onTakePending).toHaveBeenCalledTimes(2);
    expect(box().value).toBe('テストも足して\n書きかけ');
  });

  it('起動中は「起動しています」を出し、main が起動に時間がかかっていると知らせたら、経過と Claude Code の標準エラーの末尾を出す', async () => {
    render(<ClaudePane {...props({ chat: chatOf({ status: 'starting', items: [] }) })} />);
    await settle();
    expect(document.querySelector('.chat-list')?.textContent).toContain('起動しています');
    act(() => api.emit('sessions.onProgress', { sessionId: 's1', activity: { phase: 'starting', elapsed: '12s', tokens: null, stderr: 'MCP server "slow": connecting' } }));
    const callout = document.querySelector('.chat-callout.slow-start');
    expect(callout?.textContent).toContain('Claude Code の起動に時間がかかっています（12秒）');
    expect(callout?.querySelector('pre')?.textContent).toBe('MCP server "slow": connecting');
    expect(document.querySelector('.chat-list')?.textContent).not.toContain('起動しています');
    // ほかのセッションの知らせでは変わらない。起動が終われば消す
    act(() => api.emit('sessions.onProgress', { sessionId: 's2', activity: null }));
    expect(document.querySelector('.chat-callout.slow-start')).not.toBeNull();
    act(() => api.emit('sessions.onProgress', { sessionId: 's1', activity: null }));
    expect(document.querySelector('.chat-callout.slow-start')).toBeNull();
  });

  it('送信中・順番待ちの親からの指示は、会話に出たときと同じく、親の見出しを付けて出す', () => {
    const parent = summary('parent-0001', { title: '親の作業' });
    render(
      <ClaudePane
        {...props({
          session: summary('s1', { parentId: parent.id }),
          sessions: [parent, S1],
          chat: chatOf({ unsent: [{ id: 'q1', text: 'テストも直して', pastes: [], images: 0, state: 'queued', parent: parent.id }] }),
        })}
      />,
    );
    const row = screen.getByText('テストも直して', { exact: false }).closest('.chat-user');
    expect(row?.classList.contains('from-parent')).toBe(true);
    expect(row?.textContent).toContain('親セッション「親の作業」からの指示');
    expect(row?.textContent).toContain('順番待ち');
  });

  it('答えを待っている質問は、カードで出し、入力欄は止める。答えると、その返事を渡す。待っていなければ出さない', async () => {
    const question = questionOf('p1', 'フックの質問ですか？');
    const view = render(<ClaudePane {...props({ question })} />);
    expect(screen.getByText('フックの質問ですか？')).toBeTruthy();
    expect(box().placeholder).toBe('上の選択肢から選んでください');
    fireEvent.click(screen.getByText('はい'));
    await settle();
    expect(api.argsOf('question.reply')).toEqual([['s1', 'p1', { kind: 'answer', answers: { 'フックの質問ですか？': 'はい' } }]]);
    view.rerender(<ClaudePane {...props({ question: null })} />);
    expect(screen.queryByText('フックの質問ですか？')).toBeNull();
  });

  it('質問や確認のカードが出たとき、最下部にいれば追いかける（カードの選択肢が、見えている範囲の下に隠れない）。上を読んでいる間は動かさない', () => {
    // カードは会話ログから来ない。会話・送信中・予約は変わらない（変わると、そちらの追いかけが動く）
    const base = props({ chat: chatOf({ status: 'running' }) });
    const view = render(<ClaudePane {...base} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    let height = 1000;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => 200 });
    list.scrollTop = 800;
    // カードの分だけ伸びる
    height = 1400;
    view.rerender(<ClaudePane {...base} question={questionOf('p1', 'どちらにしますか？')} />);
    expect(list.scrollTop).toBe(1400);
    // 上を読んでいる間に次のカードが出ても、動かさない（人がホイールで上へ動かした）
    fireEvent.wheel(list, { deltaY: -100 });
    list.scrollTop = 100;
    fireEvent.scroll(list);
    height = 1600;
    view.rerender(<ClaudePane {...base} question={questionOf('p2', '次はどれにしますか？')} />);
    expect(list.scrollTop).toBe(100);
  });

  it('最下部を追いかけている間に、指で上へスクロールしたら追いかけをやめる（スマホ）。指で下へ動かしたとき・指が少しぶれただけのときは送り直す', () => {
    const base = props({ chat: chatOf({ status: 'running' }) });
    render(<ClaudePane {...base} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => 1000 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => 200 });
    list.scrollTop = 800;
    fireEvent.scroll(list);
    fireEvent(list, new Event('scrollend'));
    // 指を上へ動かす（一覧は下へ動く）: 最下部へ送り直す
    fireEvent.touchStart(list, { touches: [{ clientX: 100, clientY: 300 }] });
    fireEvent.touchMove(list, { touches: [{ clientX: 100, clientY: 250 }] });
    list.scrollTop = 780;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(1000);
    fireEvent.touchEnd(list);
    fireEvent(list, new Event('scrollend'));
    // 押すつもりの指が少し下へぶれた・横になぞった: スクロールと見なさない（あとで一覧が押し戻されても、最下部へ送り直す）
    fireEvent.touchStart(list, { touches: [{ clientX: 100, clientY: 300 }] });
    fireEvent.touchMove(list, { touches: [{ clientX: 100, clientY: 304 }] });
    fireEvent.touchMove(list, { touches: [{ clientX: 160, clientY: 320 }] });
    fireEvent.touchEnd(list);
    list.scrollTop = 900;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(1000);
    // 指を下へ動かす（一覧は上へ動く）: 人が上を読み始めたので、送り戻さない
    fireEvent.touchStart(list, { touches: [{ clientX: 100, clientY: 300 }] });
    fireEvent.touchMove(list, { touches: [{ clientX: 100, clientY: 400 }] });
    list.scrollTop = 600;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(600);
  });

  it('書いている途中の文は、会話の最後（作業中の表示の上）に素の文で出し、伸びたら最下部を追いかける。会話ログに出たら、同じ場所で本文に入れ替わる', () => {
    const writing = (text: string) => props({ chat: chatOf({ status: 'running' }), partials: fixedPartial([{ id: 'm:1', kind: 'thinking', text: '考え' }, { id: 'm:2', kind: 'text', text }]) });
    const view = render(<ClaudePane {...writing('**パン**は')} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    let height = 1000;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => 200 });
    // Markdown にせず、記号のまま出す。翻訳のボタンは書き終わってから
    const partial = list.querySelector('.chat-partial-text')!;
    expect(partial.textContent).toBe('**パン**は');
    expect(partial.querySelector('strong')).toBeNull();
    expect(list.querySelector('.chat-thinking .chat-thinking-text')?.textContent).toBe('考え');
    expect(list.querySelector('.chat-translate')).toBeNull();
    // 書き途中と分かるよう、本文・思考とも書き途中の印（少し暗い色。CSS の .partial）を付ける
    expect([...list.querySelectorAll('.chat-response, .chat-thinking')].map((e) => e.classList.contains('partial'))).toEqual([true, true]);
    // 発言のあと、作業中の表示の前
    expect(list.querySelector('.chat-user')!.compareDocumentPosition(partial) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(partial.compareDocumentPosition(list.querySelector('.chat-note.working')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    list.scrollTop = 800;
    height = 1200;
    view.rerender(<ClaudePane {...writing('**パン**は小麦から')} />);
    expect(list.querySelector('.chat-partial-text')?.textContent).toBe('**パン**は小麦から');
    expect(list.scrollTop).toBe(1200);
    view.rerender(
      <ClaudePane
        {...props({
          chat: chatOf({
            status: 'running',
            items: [USER, { kind: 'thinking', id: 'a:0', text: '考え', settled: true }, { kind: 'text', id: 'b:0', text: '**パン**は小麦から', settled: true }],
          }),
          partials: fixedPartial([]),
        })}
      />,
    );
    expect(list.querySelector('.chat-partial-text')).toBeNull();
    expect(list.querySelector('.chat-response strong')?.textContent).toBe('パン');
    // 入れ替わった本文・思考は、ふわっと出さない（CSS の .settled）。書き途中の印（少し暗い色。CSS の .partial）は外れる
    expect([...list.querySelectorAll('.chat-response, .chat-thinking')].map((e) => e.classList.contains('settled'))).toEqual([true, true]);
    expect(list.querySelector('.partial')).toBeNull();
    view.rerender(<ClaudePane {...props({ chat: chatOf({ status: 'running', items: [USER, { kind: 'text', id: 'c:0', text: '途中の文の無かった本文' }] }) })} />);
    expect(list.querySelector('.chat-response')!.classList.contains('settled')).toBe(false);
  });

  // 一覧の高さ（中身・見えている範囲）を決める。scrollTop は、ブラウザと同じく 0 から（中身 − 見えている範囲）までに収める
  const sizeList = (list: HTMLElement, content: () => number, view = 200) => {
    let top = 0;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: content });
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => view });
    Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => (top = Math.max(0, Math.min(value, content() - view))) });
  };

  it('最下部を追いかけている間に、下に隠れた選択肢を見ようと下へスクロールしても、「最新のメッセージへ」を出さずに最下部へ送る', () => {
    // 追いかけない伸び方で、カードの選択肢が見えている範囲の下に隠れたとき。見ようとして下へスクロールしたところで
    // 最下部から離れたことにすると、ボタンが選択肢の上に出て、選択肢の代わりにボタンを押してしまう
    render(<ClaudePane {...props()} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    let height = 1000;
    sizeList(list, () => height);
    list.scrollTop = 800;
    fireEvent.scroll(list);
    height = 1300;
    list.scrollTop = 900;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(1100);
    expect(screen.queryByRole('button', { name: '最新のメッセージへ' })).toBeNull();
  });

  it('追いかけたスクロールの知らせが、そのあと伸びてから届いても、追いかけをやめない', () => {
    // 追いかけ（scrollTop を変える）の知らせは、次に描くときに届く。CPU が忙しいと、その前に行が伸びて、届いたときには最下部から離れている
    render(<ClaudePane {...props()} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    let height = 1000;
    sizeList(list, () => height);
    list.scrollTop = 800;
    height = 1300;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(1100);
    expect(screen.queryByRole('button', { name: '最新のメッセージへ' })).toBeNull();
    // 人が上へスクロールしたら、追いかけをやめる
    fireEvent.wheel(list, { deltaY: -100 });
    list.scrollTop = 600;
    fireEvent.scroll(list);
    height = 1600;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(600);
    expect(screen.queryByRole('button', { name: '最新のメッセージへ' })).toBeTruthy();
  });

  // 直す前: ホイールで動いた位置の知らせ（scroll）が届く前に行が増えると、まだ最下部を追いかけているつもりで最下部へ送り直し、
  // 人が上へ動かした位置を打ち消していた。CI の E2E（chat-scroll）で、許可のカードを出してホイールで上へ送った直後に、会話ログから
  // ツールの行が届いて、最下部に戻されて落ちた（CPU が忙しいと、知らせが届くまでの間が長い）
  it('ホイールで上へ動かした知らせが届く前に、行が増えて追いかけが動いても、人が動かした位置を打ち消さない', () => {
    const view = render(<ClaudePane {...props({ chat: chatOf({ status: 'running' }) })} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    let height = 1000;
    sizeList(list, () => height);
    list.scrollTop = 800;
    fireEvent.scroll(list);
    // ホイールで 70px 上へ。位置はすぐ動くが、知らせは次に描くときに届く
    fireEvent.wheel(list, { deltaY: -70 });
    list.scrollTop = 730;
    // その前に、会話ログから行が届いて伸びる（会話が変わったときの追いかけが動く）
    height = 1030;
    view.rerender(<ClaudePane {...props({ chat: chatOf({ status: 'running', items: [USER, { kind: 'text', id: 't1', text: '届いた行' }] }) })} />);
    expect(list.scrollTop).toBe(730);
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(730);
    expect(screen.queryByRole('button', { name: '最新のメッセージへ' })).toBeTruthy();
    // 追いかけをやめたので、さらに伸びても動かさない
    height = 1100;
    view.rerender(<ClaudePane {...props({ chat: chatOf({ status: 'running', items: [USER, { kind: 'text', id: 't1', text: '届いた行' }, { kind: 'text', id: 't2', text: '次の行' }] }) })} />);
    expect(list.scrollTop).toBe(730);
  });

  // 直す前: 一覧が縮んで位置が押し戻された知らせを、人が上へスクロールしたものと取り違えて、追いかけをやめていた。
  // CI の E2E（browser-shot）で、許可のカードの選択肢が下に隠れ、その上に「最新のメッセージへ」が出て、「Yes」を押せずに落ちていた
  it('一覧が縮んで押し戻された知らせが、そのあと伸びてから届いても、追いかけをやめない（人が上へスクロールしたのではない）', () => {
    render(<ClaudePane {...props()} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    let height = 1000;
    sizeList(list, () => height);
    list.scrollTop = 800;
    fireEvent.scroll(list);
    // 上の行が縮む（最下部にいるので、位置が 700 に押し戻される）→ 知らせが届く前に、カードが伸びる
    height = 900;
    list.scrollTop = list.scrollTop + 0;
    expect(list.scrollTop).toBe(700);
    height = 1200;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(1000);
    expect(screen.queryByRole('button', { name: '最新のメッセージへ' })).toBeNull();
  });

  it('人が上へスクロールしたとき（ホイール・上へ送るキー・スクロールバー）だけ、追いかけをやめる。下へのホイールや、入力欄で押したキーでは、やめない', () => {
    render(<ClaudePane {...props({ chat: chatOf({ items: [{ kind: 'user', id: 'u1', text: '質問' }] }) })} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    let height = 1000;
    sizeList(list, () => height);
    const jump = () => screen.queryByRole('button', { name: '最新のメッセージへ' });
    // 最下部から 300px 上へ動いたところで、知らせを届ける。止まったら、人の操作の印を消す
    const pushedUp = () => {
      list.scrollTop = height - 200 - 300;
      fireEvent.scroll(list);
      fireEvent(list, new Event('scrollend'));
    };
    const backToBottom = () => {
      fireEvent.click(jump()!);
      list.scrollTop = height;
      fireEvent.scroll(list);
      fireEvent(list, new Event('scrollend'));
      expect(jump()).toBeNull();
    };
    list.scrollTop = 800;
    fireEvent.scroll(list);
    list.scrollTo = (() => {}) as typeof list.scrollTo;
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;

    // 人の操作でないもの・下へのホイール・入力欄で押したキーでは、最下部へ送り直す
    for (const before of [
      () => {},
      () => fireEvent.wheel(list, { deltaY: 100 }),
      () => fireEvent.keyDown(document.querySelector('.chat-input textarea, textarea')!, { key: 'PageUp' }),
    ]) {
      before();
      pushedUp();
      expect(list.scrollTop).toBe(800);
      expect(jump()).toBeNull();
    }
    // 行の中（文字・カードの選択肢など）を押したとき。離したら最下部へ送り直す
    // （押せる要素なら、押している間は位置を保つ。下の「一覧の行の中の押せる要素を押している間は…」）
    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(list.firstElementChild!);
      pushedUp();
      fireEvent.pointerUp(list.firstElementChild!);
      vi.runOnlyPendingTimers();
      expect(list.scrollTop).toBe(800);
      expect(jump()).toBeNull();
    } finally {
      vi.useRealTimers();
    }

    // ホイールで上へ・上へ送るキー（入力欄の外）・スクロールバーを押したときは、やめる
    for (const before of [
      () => fireEvent.wheel(list, { deltaY: -100 }),
      () => fireEvent.keyDown(document.body, { key: 'PageUp' }),
      () => fireEvent.keyDown(document.body, { key: ' ', shiftKey: true }),
      () => fireEvent.pointerDown(list),
    ]) {
      before();
      pushedUp();
      expect(list.scrollTop).toBe(500);
      expect(jump()).toBeTruthy();
      backToBottom();
    }
    // 下へ送るキーのあとは、上へ動いても人のスクロールとは見なさない
    fireEvent.keyDown(document.body, { key: 'PageUp' });
    fireEvent.keyDown(document.body, { key: 'End' });
    pushedUp();
    expect(list.scrollTop).toBe(800);
  });

  // 直す前: 1px より多く上へ動いたときだけ、上へ動いたと見ていた。画素密度 1 の画面では、↑ のキーのなめらかなスクロールが 1px ずつ動くので、
  // そのたびに最下部へ送り戻し、1 秒ほど（なめらかなスクロールが終わるまで）一覧が動かなかった（CI の E2E の keyboard で落ちた）
  it('上へ送るキーのなめらかなスクロールが 1px ずつ動いても、上へ動いたと見て、最下部へ送り戻さない', () => {
    render(<ClaudePane {...props({ chat: chatOf({ items: [{ kind: 'user', id: 'u1', text: '質問' }] }) })} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    sizeList(list, () => 1000);
    list.scrollTop = 800;
    fireEvent.scroll(list);
    fireEvent.keyDown(document.body, { key: 'ArrowUp' });
    list.scrollTop = 799;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(799);
    list.scrollTop = 798;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(798);
  });

  // 直す前: 上へ送るキーを押した直後に、その前のスクロール（カードを開いて最下部へ送り直したなど）の scrollend が届くと、人の操作の印を下ろし、
  // キーのスクロールの最初の動きを最下部へ送り戻した。送り戻しの scrollend がまた印を下ろすので、1 秒ほど一覧が動かなかった（CI の E2E の keyboard で落ちた）
  it('上へ送るキーを押した直後に、その前のスクロールの scrollend が届いても、キーのスクロールを最下部へ送り戻さない', () => {
    render(<ClaudePane {...props({ chat: chatOf({ items: [{ kind: 'user', id: 'u1', text: '質問' }] }) })} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    sizeList(list, () => 1000);
    list.scrollTop = 800;
    fireEvent.scroll(list);
    fireEvent.keyDown(document.body, { key: 'ArrowUp' });
    fireEvent(list, new Event('scrollend'));
    list.scrollTop = 799;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(799);
  });

  // 直す前: Tab で上の見えていない要素へフォーカスを移すと、ブラウザが一覧を上へ送って見せたのに、人の操作でない上へのスクロールとして
  // 最下部へ戻し、フォーカスした要素が見えなくなっていた（本物の画面で確かめた。ブラウザは、focusin より先に一覧を動かす）
  it('Tab（Shift+Tab）で一覧の中の上の要素へフォーカスを移し、一覧が上へ動いたら、人のスクロールとして追いかけをやめる', () => {
    render(<ClaudePane {...props({ chat: chatOf({ items: [{ kind: 'user', id: 'u1', text: '質問' }] }) })} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    sizeList(list, () => 1000);
    const jump = () => screen.queryByRole('button', { name: '最新のメッセージへ' });
    list.scrollTop = 800;
    fireEvent.scroll(list);
    const row = list.firstElementChild!;
    const input = document.querySelector('.chat-input textarea, textarea')!;
    // フォーカスを移すと、ブラウザが一覧を上へ送り、それから focusin・keyup が届き、スクロールの知らせは次に描くときに届く
    const focusUp = (focus: () => void) => {
      focus();
      list.scrollTop = 100;
      fireEvent.focusIn(row);
      fireEvent.keyUp(input, { key: 'Tab' });
      fireEvent.scroll(list);
      fireEvent(list, new Event('scrollend'));
    };

    // アプリが動かしたフォーカス（Tab を押していない）では、今までどおり最下部へ送り直す
    focusUp(() => {});
    expect(list.scrollTop).toBe(800);
    expect(jump()).toBeNull();
    // Tab で移したフォーカスでも、一覧が上へ動かなければ（見えている要素へ移った）、追いかけたまま
    fireEvent.keyDown(input, { key: 'Tab' });
    fireEvent.focusIn(row);
    fireEvent.keyUp(input, { key: 'Tab' });
    list.scrollTop = 500;
    fireEvent.scroll(list);
    expect(list.scrollTop).toBe(800);
    // 入力欄からの Shift+Tab で上へ動いたら、動いた所に残し、「最新のメッセージへ」を出す
    focusUp(() => fireEvent.keyDown(input, { key: 'Tab', shiftKey: true }));
    expect(list.scrollTop).toBe(100);
    expect(jump()).toBeTruthy();
  });

  it('行の中身や一覧の高さが変わったら（会話や画面は変わらない）、最下部にいれば追いかける。上を読んでいる間は動かさない', () => {
    // 大きさの変化の知らせを、テストから送る
    const callbacks: (() => void)[] = [];
    const observed = new Set<Element>();
    const original = window.ResizeObserver;
    window.ResizeObserver = class {
      constructor(callback: () => void) {
        callbacks.push(callback);
      }
      observe(target: Element) {
        observed.add(target);
      }
      unobserve(target: Element) {
        observed.delete(target);
      }
      disconnect() {
        observed.clear();
      }
    } as unknown as typeof ResizeObserver;
    try {
      const view = render(<ClaudePane {...props()} />);
      const list = document.querySelector('.chat-list') as HTMLDivElement;
      // 一覧と、その行を見張る（あとから足した行も）
      expect(observed.has(list)).toBe(true);
      expect([...list.children].every((row) => observed.has(row))).toBe(true);
      let height = 1000;
      sizeList(list, () => height);
      list.scrollTop = 800;
      fireEvent.scroll(list);
      height = 1300;
      callbacks.forEach((callback) => callback());
      expect(list.scrollTop).toBe(1100);

      fireEvent.wheel(list, { deltaY: -100 });
      list.scrollTop = 500;
      fireEvent.scroll(list);
      height = 1500;
      callbacks.forEach((callback) => callback());
      expect(list.scrollTop).toBe(500);
      view.unmount();
      expect(observed.size).toBe(0);
    } finally {
      window.ResizeObserver = original;
    }
  });

  // 一覧の中のカードの選択肢を押して離す場面。大きさの変化の知らせ（ResizeObserver）はテストから送り、離したあとの片付けはタイマーを進めて流す。
  // 選択肢の画面の上の位置は、ブラウザと同じく、中身の頭からの位置（offset。上の行の高さの変化 above を足す）＋ 一覧の上の余白 − スクロールで決まる。
  // 中身の高さ（scrollHeight）には、上と下の余白も入る
  function pressScene({ content, view, offset }: { content: number; view: number; offset: number }) {
    const callbacks: (() => void)[] = [];
    window.ResizeObserver = class {
      constructor(callback: () => void) {
        callbacks.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    render(<ClaudePane {...props({ question: questionOf('p1', 'どちらにしますか？') })} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    const option = screen.getByRole('button', { name: /はい/ });
    const scene = { above: 0, below: 0 };
    const pad = () => Number.parseFloat(list.style.paddingTop || '0');
    const padBottom = () => Number.parseFloat(list.style.paddingBottom || '0');
    sizeList(list, () => content + scene.above + scene.below + pad() + padBottom(), view);
    option.getBoundingClientRect = () => ({ top: offset + scene.above + pad() - list.scrollTop }) as DOMRect;
    return {
      list,
      option,
      scene,
      top: () => option.getBoundingClientRect().top,
      // 行の大きさが変わった知らせ
      resized: () => callbacks.forEach((callback) => callback()),
    };
  }

  describe('一覧の行の中の押せる要素を押している間は、押した要素を画面の上で動かさない', () => {
    // 直す前: 押して離す間に、上の行が縮んだり、最下部を追いかけたりして、押した選択肢が動き、離した所が選択肢から外れて、
    // click が選択肢に届かなかった（人が押しても効かない。E2E では Playwright の click が成功で返ったまま、カードが閉じるのを待って止まる）
    const original = window.ResizeObserver;
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
      vi.useRealTimers();
      window.ResizeObserver = original;
    });

    it('一覧がスクロールしないとき（中身が見えている範囲より短い）は、上の行が縮んだ分を一覧の上の余白で戻す。離したら余白を外す', () => {
      const { list, option, scene, top, resized } = pressScene({ content: 150, view: 400, offset: 120 });
      fireEvent.pointerDown(option);
      scene.above = -30;
      resized();
      expect(top()).toBe(120);
      expect(list.style.paddingTop).toBe('30px');
      fireEvent.pointerUp(option);
      vi.runOnlyPendingTimers();
      expect(list.style.paddingTop).toBe('');
      expect(top()).toBe(90);
    });

    it('最下部に張り付いているときは、下に行が増えても追いかけず、上の行が縮んだ分はスクロールで戻す。離したら最下部へ送る', () => {
      const { list, option, scene, top, resized } = pressScene({ content: 1000, view: 200, offset: 950 });
      list.scrollTop = 800;
      fireEvent.scroll(list);
      expect(top()).toBe(150);
      fireEvent.pointerDown(option);
      // 下に行が増える（最下部を追いかけると、選択肢が上へ動く）
      scene.below = 100;
      resized();
      fireEvent.scroll(list);
      expect(top()).toBe(150);
      expect(list.scrollTop).toBe(800);
      // 上の行が縮む
      scene.above = -60;
      resized();
      expect(top()).toBe(150);
      expect(list.style.paddingTop).toBe('');
      fireEvent.pointerUp(option);
      vi.runOnlyPendingTimers();
      expect(list.scrollTop).toBe(1000 - 60 + 100 - 200);
    });

    // 直す前: 位置を戻すのは、大きさの変化の知らせ（次に描くときに来る）と、一覧の直下の行の出入りのときだけだった。行の中が変わってから
    // 次に描くまでに離すと、ずれた所で離していた（CI の chat の E2E で、ツールのまとまりの見出しを押しても開かなかった）
    it('行の中が変わったら、大きさの変化の知らせを待たずに、変わった直後に位置を戻す', async () => {
      const { list, option, scene, top } = pressScene({ content: 1000, view: 200, offset: 950 });
      list.scrollTop = 800;
      fireEvent.scroll(list);
      // 選択肢と同じ行の中に、あとで消える要素（閉じたまとまりの下の、終わったツールの行の代わり）を置いておく
      const leaving = document.createElement('span');
      option.parentElement!.append(leaving);
      fireEvent.pointerDown(option);
      // その要素が消えて、選択肢の下が縮む。最下部に張り付いた一覧は、ブラウザがスクロールの位置を詰めるので、選択肢が下へずれる
      leaving.remove();
      scene.below = -24;
      list.scrollTop = 800;
      expect(top()).toBe(174);
      await Promise.resolve();
      expect(top()).toBe(150);
    });

    // 直す前: 大きさの変化の知らせでは、最下部にいるときしか位置を戻さず、上の行が伸びた（選択肢が下へずれた）分は、スクロールしない一覧では戻せなかった
    it('最下部にいない（少し上を読んでいる）ときも、上の行が縮んだ分をスクロールで戻す', () => {
      const { list, option, scene, top, resized } = pressScene({ content: 1000, view: 200, offset: 600 });
      list.scrollTop = 800;
      fireEvent.scroll(list);
      fireEvent.wheel(list, { deltaY: -100 });
      list.scrollTop = 500;
      fireEvent.scroll(list);
      fireEvent(list, new Event('scrollend'));
      expect(top()).toBe(100);
      fireEvent.pointerDown(option);
      scene.above = -40;
      resized();
      expect(top()).toBe(100);
      expect(list.scrollTop).toBe(460);
    });

    it('一覧がスクロールしないときに上の行が伸びたら（選択肢が下へずれる）、一覧の下に余白を足してスクロールで戻す。離したら余白を外す', () => {
      const { list, option, scene, top, resized } = pressScene({ content: 150, view: 400, offset: 120 });
      fireEvent.pointerDown(option);
      scene.above = 30;
      resized();
      expect(top()).toBe(120);
      expect(list.style.paddingTop).toBe('');
      // 上に縮んでから伸びる（上に足した余白から先に戻す）
      scene.above = -20;
      resized();
      expect(top()).toBe(120);
      scene.above = 10;
      resized();
      expect(top()).toBe(120);
      fireEvent.pointerUp(option);
      vi.runOnlyPendingTimers();
      expect(list.style.paddingTop).toBe('');
      expect(list.style.paddingBottom).toBe('');
      expect(top()).toBe(130);
    });

    // 直す前: 行の中ならどこを押しても位置を保ったので、文字を押してドラッグで選ぶときの自動のスクロールや、押したままのホイールまで戻していた
    it('文字（押せる要素でないもの）を押したあとのホイール（配置の変化でないスクロール）は、戻さない', () => {
      const { list } = pressScene({ content: 1000, view: 200, offset: 950 });
      const text = screen.getByText('ログインを直してください');
      text.getBoundingClientRect = () => ({ top: 50 - list.scrollTop }) as DOMRect;
      list.scrollTop = 800;
      fireEvent.scroll(list);
      fireEvent.pointerDown(text);
      fireEvent.wheel(list, { deltaY: -100 });
      list.scrollTop = 700;
      fireEvent.scroll(list);
      expect(list.scrollTop).toBe(700);
    });

    it('選択肢を押したままでも、ホイールを回す・押した点から動かす（ドラッグ）・ウインドウから離れると、位置を保つのをやめる。少し動いただけなら保つ', () => {
      for (const leave of [
        () => fireEvent.wheel(screen.getByRole('button', { name: /はい/ }), { deltaY: -100 }),
        () => fireEvent.pointerMove(window, { clientX: 100, clientY: 112 }),
        () => fireEvent.blur(window),
      ]) {
        const { list, option, scene, top, resized } = pressScene({ content: 150, view: 400, offset: 120 });
        fireEvent.pointerDown(option, { clientX: 100, clientY: 100 });
        // 少し動いただけ（手のぶれ）では、まだ保つ
        fireEvent.pointerMove(window, { clientX: 101, clientY: 102 });
        scene.above = -10;
        resized();
        expect(top()).toBe(120);
        leave();
        expect(list.style.paddingTop).toBe('');
        scene.above = -40;
        resized();
        expect(top()).toBe(80);
        cleanup();
      }
    });

    // 直す前: ウインドウから離れたかを、capture で付けた blur で見ていたので、ほかの要素の blur でもやめていた。押した要素へフォーカスが
    // 移ると、入力欄などから外れた blur が押してから離すまでの間に届き、その場で最下部へ送っていた（CI の chat の E2E で、Playwright が
    // 見出しを見せようと一覧を上へ送った直後に押すと、送った知らせが届く前に最下部へ戻り、離した所が見出しから外れて開かなかった）
    it('押した要素へフォーカスが移って、ほかの要素（入力欄）からフォーカスが外れても、位置を保つ', () => {
      const { list, option, top } = pressScene({ content: 1000, view: 200, offset: 950 });
      list.scrollTop = 800;
      fireEvent.scroll(list);
      // 最下部を追いかけている一覧が上へ送られ、その知らせが届く前に押す
      list.scrollTop = 750;
      expect(top()).toBe(200);
      fireEvent.pointerDown(option);
      fireEvent.blur(box());
      expect(list.scrollTop).toBe(750);
      fireEvent.scroll(list);
      expect(top()).toBe(200);
      fireEvent.pointerUp(option);
      vi.runOnlyPendingTimers();
      expect(list.scrollTop).toBe(800);
    });

    it('押したのが一覧そのもの（スクロールバー）なら、何もしない（今までどおり、人のスクロールとして扱う）', () => {
      const { list, scene, resized } = pressScene({ content: 1000, view: 200, offset: 950 });
      list.scrollTop = 800;
      fireEvent.scroll(list);
      fireEvent.pointerDown(list);
      scene.below = 100;
      resized();
      expect(list.scrollTop).toBe(900);
    });
  });

  it('上へスクロールすると「最新のメッセージへ」を出し、押すと最下部へ送ってボタンを消す（動きを減らす設定なら、なめらかにしない）', () => {
    const items: ChatItem[] = Array.from({ length: 20 }, (_, i) => ({ kind: 'user', id: `u${i}`, text: `${i} 番目の質問` }));
    render(<ClaudePane {...props({ chat: chatOf({ items }) })} />);
    const list = document.querySelector('.chat-list') as HTMLDivElement;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => 1000 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => 200 });
    const scrollTo = vi.fn();
    list.scrollTo = scrollTo as typeof list.scrollTo;
    let reduce = false;
    window.matchMedia = ((query: string) => ({ matches: reduce && query === '(prefers-reduced-motion: reduce)' })) as typeof window.matchMedia;
    const jump = () => screen.queryByRole('button', { name: '最新のメッセージへ' });

    // 最下部（40px 以内）では出さない
    list.scrollTop = 780;
    fireEvent.scroll(list);
    expect(jump()).toBeNull();
    fireEvent.wheel(list, { deltaY: -100 });
    list.scrollTop = 100;
    fireEvent.scroll(list);
    fireEvent.click(jump()!);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1000, behavior: 'smooth' });
    expect(jump()).toBeNull();
    // 送っている途中の位置では、離れたことにしない
    fireEvent.scroll(list);
    expect(jump()).toBeNull();
    fireEvent(list, new Event('scrollend'));

    reduce = true;
    fireEvent.scroll(list);
    fireEvent.click(jump()!);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1000, behavior: 'auto' });
  });
});

describe('worktree の準備中', () => {
  it('install の間の「ターミナルで見る」は、画面に出さずに動かしている install をタブに出させてから（人が見たい）、ターミナルパネルを開く', () => {
    const shown: string[] = [];
    const session = summary('s1', { worktree: { name: 'w', branch: 'worktree-w', root: '/Users/me/work/app', preparing: 'installing' } });
    const view = render(<ClaudePane {...props({ session, sessions: [session], onShowShell: () => shown.push('panel') })} />);
    fireEvent.click(screen.getByLabelText('ターミナルで見る'));
    expect(api.argsOf('shell.reveal')).toEqual([['s1']]);
    expect(shown).toEqual(['panel']);
    // install の前（複製している間）は出さない
    const copying = { ...session, worktree: { ...session.worktree!, preparing: 'copying' as const } };
    view.rerender(<ClaudePane {...props({ session: copying, sessions: [copying] })} />);
    expect(screen.queryByLabelText('ターミナルで見る')).toBeNull();
  });
});

describe('入力欄の下の選択欄', () => {
  it('設定ファイルを変えると、会話があれば確かめてから、開いているセッションの設定を変える（モデルとエフォートは今の値を添える）。やめたら変えない', async () => {
    const view = render(<ClaudePane {...props()} />);
    await settle();
    confirmAnswer = false;
    fireEvent.change(selectByTitle('設定ファイル'), { target: { value: 'f1' } });
    expect(confirms).toHaveLength(1);
    expect(confirms[0]).toContain('設定ファイルを「LiteLLM」に変えます');
    expect(api.argsOf('sessions.configure')).toEqual([]);
    confirmAnswer = true;
    fireEvent.change(selectByTitle('設定ファイル'), { target: { value: 'f1' } });
    expect(api.argsOf('sessions.configure')).toEqual([['s1', { model: null, effort: null, settingsFile: 'f1' }]]);

    // 会話がまだ無いセッションでは確かめない
    view.rerender(<ClaudePane {...props({ session: S2, chat: chatOf({ items: [] }) })} />);
    fireEvent.change(selectByTitle('設定ファイル'), { target: { value: '' } });
    expect(confirms).toHaveLength(2);
    expect(api.argsOf('sessions.configure').at(-1)).toEqual(['s2', { model: 'opus', effort: 'high', settingsFile: null }]);
  });

  it('モデルを選ぶと、開いているセッションのモデルを変える（エフォートと設定ファイルは今の値を添える）。描き直してセッションが変わったら、そのセッションのものを変える', () => {
    const view = render(<ClaudePane {...props()} />);
    fireEvent.change(selectByTitle('モデル'), { target: { value: 'sonnet' } });
    expect(api.argsOf('sessions.configure')).toEqual([['s1', { model: 'sonnet', effort: null, settingsFile: null }]]);
    view.rerender(<ClaudePane {...props({ session: S2 })} />);
    expect(selectByTitle('モデル').value).toBe('opus');
    fireEvent.change(selectByTitle('モデル'), { target: { value: 'sonnet' } });
    expect(api.argsOf('sessions.configure').at(-1)).toEqual(['s2', { model: 'sonnet', effort: 'high', settingsFile: 'f1' }]);
    // 今のエフォートを選べないモデル（エフォートの無いモデル）に変えるときは、エフォートの指定を外す
    fireEvent.change(selectByTitle('モデル'), { target: { value: 'haiku' } });
    expect(api.argsOf('sessions.configure').at(-1)).toEqual(['s2', { model: 'haiku', effort: null, settingsFile: 'f1' }]);
    // 作業中は変えられない
    view.rerender(<ClaudePane {...props({ session: S2, chat: chatOf({ status: 'running' }) })} />);
    expect(selectByTitle('モデル').disabled).toBe(true);
  });

  it('動いている間は、Claude Code がその場で切り替えられるモデル（initialize の models）のエフォートを選択肢にし、控えに無いモデルを足す', async () => {
    install({
      'sessions.models': () =>
        Promise.resolve([
          { value: 'opus', resolvedModel: 'claude-opus-5', name: 'Opus', efforts: ['low', 'medium'] },
          { value: 'us.anthropic.claude-x', resolvedModel: null, name: 'Bedrock X', efforts: [] },
        ]),
    });
    render(<ClaudePane {...props({ session: S2 })} />);
    await settle();
    expect(api.argsOf('sessions.models')).toEqual([['s2']]);
    expect([...selectByTitle('エフォート').options].map((o) => o.value)).toEqual(['low', 'medium']);
    expect([...selectByTitle('モデル').options].map((o) => o.textContent)).toContain('Bedrock X');
    // 動いているモデルで選べないエフォート（high）のまま、別のモデルに変えるときは、エフォートの指定を外す
    fireEvent.change(selectByTitle('モデル'), { target: { value: 'us.anthropic.claude-x' } });
    expect(api.argsOf('sessions.configure').at(-1)).toEqual(['s2', { model: 'us.anthropic.claude-x', effort: null, settingsFile: 'f1' }]);
  });

  it('モデルを変えられなかったら、わけを出す', async () => {
    install({ 'sessions.configure': () => Promise.reject(new Error("Error invoking remote method 'sessions:configure': Error: 設定ファイルが読めません")) });
    render(<ClaudePane {...props()} />);
    fireEvent.change(selectByTitle('モデル'), { target: { value: 'opus' } });
    await waitFor(() => expect(alerts).toEqual(['変更できませんでした: 設定ファイルが読めません']));
  });

  it('エフォートを選ぶと、開いているセッションのエフォートを変える。エフォートの無いモデルでは選べない', () => {
    const view = render(<ClaudePane {...props()} />);
    fireEvent.change(selectByTitle('エフォート'), { target: { value: 'max' } });
    expect(api.argsOf('sessions.configure')).toEqual([['s1', { model: null, effort: 'max', settingsFile: null }]]);
    view.rerender(<ClaudePane {...props({ session: S2 })} />);
    expect(selectByTitle('エフォート').value).toBe('high');
    fireEvent.change(selectByTitle('エフォート'), { target: { value: 'low' } });
    expect(api.argsOf('sessions.configure').at(-1)).toEqual(['s2', { model: 'opus', effort: 'low', settingsFile: 'f1' }]);
    view.rerender(<ClaudePane {...props({ session: summary('s3', { model: 'haiku' }) })} />);
    expect(selectByTitle('エフォート').disabled).toBe(true);
    expect(selectByTitle('エフォート').selectedOptions[0].textContent).toBe('エフォートなし');
  });

  it('「モデル一覧を更新」で、Claude Code のモデル一覧を読み直して選択肢を替える。読めなかったら、わけを出す', async () => {
    const catalog = {
      updatedAt: 0,
      choices: [
        { value: 'opus', name: 'Opus 5', detail: '', disabled: false, efforts: ['low', 'high'] },
        { value: 'opus[1m]', name: 'Opus 5', detail: '', disabled: false, efforts: ['low', 'high'] },
        { value: 'claude-old', name: 'Old', detail: '更新が必要', disabled: true, efforts: [] },
      ],
    };
    let answer: (value: unknown) => void = noop;
    install({ 'models.refresh': () => new Promise((resolve) => (answer = resolve)) });
    // 動いているモデル（Claude Code が知らせた名前）は Opus 5
    const statusLine = { model: { id: 'claude-opus-5', name: 'Opus 5' }, effort: null, version: null, context: null, rateLimits: null, costUsd: null, transcriptPath: null, updatedAt: 0 };
    render(<ClaudePane {...props({ statusLine })} />);
    const options = (prefix: string) => [...selectByTitle(prefix).options].map((o) => [o.value, o.textContent, o.disabled]);
    // 控えの無いうちは、別名の一覧（Opus など）なので、動いているモデルを選べない
    expect(options('モデル')[0]).toEqual(['', 'Opus 5', false]);
    const refresh = screen.getByRole('button', { name: 'モデル一覧を更新' }) as HTMLButtonElement;
    fireEvent.click(refresh);
    expect(api.argsOf('models.refresh')).toEqual([[]]);
    expect(refresh.disabled).toBe(true);
    await act(async () => answer({ catalog }));
    expect(options('モデル')).toEqual([
      ['opus', 'Opus 5', false],
      ['opus[1m]', 'Opus 5 1M', false],
      ['claude-old', 'Old（要更新）', true],
    ]);
    expect(selectByTitle('モデル').value).toBe('opus');
    // エフォートも、そのモデルで選べるものになる
    expect(options('エフォート').map(([value]) => value)).toEqual(['', 'low', 'high']);
    fireEvent.click(refresh);
    await act(async () => answer({ error: 'モデル一覧の控えがありません' }));
    expect(alerts).toEqual(['モデルの一覧を読み込めませんでした: モデル一覧の控えがありません']);
    expect(refresh.disabled).toBe(false);
  });

  it('権限モードを選ぶと、開いているセッションのモードを切り替える。描き直してセッションが変わったら、そのセッションのものを切り替える。質問や確認が出ている間は選べない', () => {
    const view = render(<ClaudePane {...props()} />);
    expect(selectByTitle('権限モード').value).toBe('manual');
    fireEvent.change(selectByTitle('権限モード'), { target: { value: 'plan' } });
    view.rerender(<ClaudePane {...props({ session: { ...S2, mode: 'acceptEdits' } })} />);
    expect(selectByTitle('権限モード').value).toBe('acceptEdits');
    fireEvent.change(selectByTitle('権限モード'), { target: { value: 'auto' } });
    expect(api.argsOf('screen.setMode')).toEqual([
      ['s1', 'plan'],
      ['s2', 'auto'],
    ]);
    view.rerender(<ClaudePane {...props({ session: S2, question: questionOf('p1', 'どちらにしますか？') })} />);
    expect(selectByTitle('権限モード').disabled).toBe(true);
  });

  it('権限モードを切り替えられなかったら、知らせる', async () => {
    install({ 'screen.setMode': () => Promise.resolve(false) });
    render(<ClaudePane {...props()} />);
    fireEvent.change(selectByTitle('権限モード'), { target: { value: 'auto' } });
    await waitFor(() => expect(alerts).toHaveLength(1));
    expect(alerts[0]).toContain('権限モードを「');
  });
});

describe('入力欄', () => {
  it('コードへのコメントの札を押すとそのコメントを見せ、「外す」で、そのコメントを除いた一覧に替える', () => {
    const comments: ReviewComment[] = [
      { id: 'c1', path: 'src/tax.ts', startLine: 3, endLine: 3, quote: '', text: '設定から読む' },
      { id: 'c2', path: 'src/cart.ts', startLine: 9, endLine: 9, quote: '', text: '名前を変える' },
    ];
    const onCommentsChange = vi.fn();
    const onShowComment = vi.fn();
    render(<ClaudePane {...props({ comments, onCommentsChange, onShowComment })} />);
    const chips = [...document.querySelectorAll<HTMLElement>('.comment-chip')];
    fireEvent.click(chips[0]);
    expect(onShowComment).toHaveBeenCalledWith(comments[0]);
    fireEvent.click(within(chips[0]).getByRole('button', { name: '外す' }));
    expect(onCommentsChange).toHaveBeenCalledWith([comments[1]]);
    expect(onShowComment).toHaveBeenCalledTimes(1);
  });

  it('時刻を指定して送信すると、開いているセッションに入力欄の文字を予約して、入力欄を空にする。描き直してセッションが変わったら、そのセッションに予約する', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const now = new Date(2026, 9, 7, 10, 20);
    vi.setSystemTime(now);
    const view = render(<ClaudePane {...props()} />);
    const schedule = () => screen.getByRole('button', { name: '時刻を指定して送信' }) as HTMLButtonElement;
    // 送る内容が無ければ押せない
    expect(schedule().disabled).toBe(true);
    fireEvent.change(box(), { target: { value: '朝になったらテストを流して' } });
    fireEvent.click(schedule());
    fireEvent.click(screen.getByText('1 時間後'));
    await settle();
    expect(api.argsOf('scheduled.add')).toEqual([['s1', '朝になったらテストを流して', [], now.getTime() + 60 * 60_000, []]]);
    expect(box().value).toBe('');

    view.rerender(<ClaudePane {...props({ session: S2 })} />);
    fireEvent.change(box(), { target: { value: '夜にまとめて' } });
    fireEvent.click(schedule());
    fireEvent.click(screen.getByText('30 分後'));
    await settle();
    expect(api.argsOf('scheduled.add').at(-1)).toEqual(['s2', '夜にまとめて', [], now.getTime() + 30 * 60_000, []]);
  });

  it('Claude が自分に入れた予約は「Claude の予約」の印を付けて出す。取り消しても入力欄には戻さない（取り消すだけ）', async () => {
    const wakeup = { id: 'w1', sessionId: 's1', text: '子の状態を確かめる', attachments: [], pastes: [], at: Date.now() + 5 * 60_000, createdAt: 0, state: 'scheduled' as const, error: null, by: 'claude' as const };
    const human = { ...wakeup, id: 'm1', text: '人の予約', by: undefined };
    install({ 'scheduled.cancel': (id: unknown) => Promise.resolve(id === 'w1' ? wakeup : human) });
    render(<ClaudePane {...props({ scheduled: [wakeup, human] })} />);
    const rows = [...document.querySelectorAll<HTMLElement>('.chat-user.scheduled')];
    expect(rows.map((r) => r.classList.contains('by-claude'))).toEqual([true, false]);
    expect(within(rows[0]!).getByText('Claude の予約').getAttribute('data-tip')).toContain('Claude が自分に入れた予約です');
    expect(within(rows[1]!).queryByText('Claude の予約')).toBeNull();
    const cancel = (row: HTMLElement) => within(row.querySelector('.chat-scheduled-actions') as HTMLElement).getByRole('button', { name: '取り消す' });
    // Claude の予約の取り消しのツールチップは「取り消す」だけ（入力欄には戻らない）
    expect(cancel(rows[0]!).getAttribute('data-tip')).toBe('取り消す');
    expect(cancel(rows[1]!).getAttribute('data-tip')).toBe('予約をやめて入力欄に戻す');
    fireEvent.change(box(), { target: { value: '書きかけ' } });
    fireEvent.click(cancel(rows[0]!));
    await settle();
    expect(api.argsOf('scheduled.cancel')).toEqual([['w1']]);
    expect(box().value).toBe('書きかけ');
    fireEvent.click(cancel(rows[1]!));
    await settle();
    expect(box().value).toBe('人の予約\n書きかけ');
  });

  it('保存できない予約（予約のファイルを読めなかった）には、アプリを終えると消えることを添える', () => {
    const at = Date.now() + 5 * 60_000;
    const saved = { id: 'm1', sessionId: 's1', text: '保存する予約', attachments: [], pastes: [], at, createdAt: 0, state: 'scheduled' as const, error: null };
    render(<ClaudePane {...props({ scheduled: [{ ...saved, unsaved: true }, { ...saved, id: 'm2', text: 'ふつうの予約' }] })} />);
    const rows = [...document.querySelectorAll<HTMLElement>('.chat-user.scheduled')];
    const mark = within(rows[0]!).getByText('保存できません');
    expect(mark.getAttribute('data-tip')).toContain('アプリを終えると消えます');
    expect(within(rows[1]!).queryByText('保存できません')).toBeNull();
  });

  it('予約できなかったら、わけを出して入力欄の文字は残す', async () => {
    install({ 'scheduled.add': () => Promise.reject(new Error("Error invoking remote method 'scheduled:add': Error: 過去の時刻には予約できません")) });
    render(<ClaudePane {...props()} />);
    fireEvent.change(box(), { target: { value: 'あとで流して' } });
    fireEvent.click(screen.getByRole('button', { name: '時刻を指定して送信' }));
    fireEvent.click(screen.getByText('30 分後'));
    await waitFor(() => expect(alerts).toEqual(['予約できませんでした: 過去の時刻には予約できません']));
    expect(box().value).toBe('あとで流して');
  });
});

describe('予約の文の書き直し', () => {
  const at = () => Date.now() + 30 * 60_000;
  const human = () => ({ id: 'm1', sessionId: 's1', text: '朝にテストを流して', attachments: [], pastes: [], at: at(), createdAt: 0, state: 'scheduled' as const, error: null });
  const rowOf = (text: string) => screen.getByText(text, { exact: false }).closest('.chat-user.scheduled') as HTMLElement;
  const editButton = (row: HTMLElement) => within(row).queryByRole('button', { name: '文を編集' });
  const editor = (row: HTMLElement) => within(row).getByRole('textbox', { name: '予約の文' }) as HTMLTextAreaElement;

  it('人の予約と Claude の予約は、枠の中で文を書き直して保存できる。利用枠の再開の予約・送っている途中の予約は書き直せない', async () => {
    const wakeup = { ...human(), id: 'w1', text: '子の状態を確かめる', by: 'claude' as const };
    const limit = { ...human(), id: 'u1', text: '続きをお願いします', by: 'usage-limit' as const };
    const sending = { ...human(), id: 's1x', text: '送っている予約', state: 'sending' as const };
    render(<ClaudePane {...props({ scheduled: [human(), wakeup, limit, sending] })} />);
    expect(editButton(rowOf('続きをお願いします'))).toBeNull();
    expect(editButton(rowOf('送っている予約'))).toBeNull();

    const row = rowOf('朝にテストを流して');
    fireEvent.click(editButton(row)!);
    // 書き直している間は、今すぐ送る・時刻を変える・取り消すを出さない（書き直す前の文が送られないように）
    expect(row.querySelector('.chat-scheduled-actions')).toBeNull();
    expect(editor(row).value).toBe('朝にテストを流して');
    fireEvent.change(editor(row), { target: { value: '朝にテストを流して、落ちたら直して' } });
    // 入力欄の書きかけには触らない
    fireEvent.change(box(), { target: { value: '書きかけ' } });
    fireEvent.keyDown(editor(row), { key: 'Enter', metaKey: true });
    await settle();
    expect(api.argsOf('scheduled.edit')).toEqual([['m1', '朝にテストを流して、落ちたら直して']]);
    expect(within(row).queryByRole('textbox')).toBeNull();
    expect(box().value).toBe('書きかけ');

    const claudeRow = rowOf('子の状態を確かめる');
    fireEvent.click(editButton(claudeRow)!);
    fireEvent.change(editor(claudeRow), { target: { value: '子の状態と CI を確かめる' } });
    fireEvent.click(within(claudeRow).getByRole('button', { name: '保存' }));
    await settle();
    expect(api.argsOf('scheduled.edit').at(-1)).toEqual(['w1', '子の状態と CI を確かめる']);
  });

  it('Esc・キャンセルでやめると、保存しない。文だけの予約は、空にすると保存できない（画像や札があれば空にできる）', () => {
    const withImage = { ...human(), id: 'm2', text: '画像を見て', attachments: ['/tmp/a.png'] };
    render(<ClaudePane {...props({ scheduled: [human(), withImage] })} />);
    const row = rowOf('朝にテストを流して');
    fireEvent.click(editButton(row)!);
    fireEvent.change(editor(row), { target: { value: '   ' } });
    expect((within(row).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(editor(row), { key: 'Escape' });
    expect(within(row).queryByRole('textbox')).toBeNull();
    expect(row.textContent).toContain('朝にテストを流して');

    const imageRow = rowOf('画像を見て');
    fireEvent.click(editButton(imageRow)!);
    fireEvent.change(editor(imageRow), { target: { value: '' } });
    expect((within(imageRow).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(within(imageRow).getByRole('button', { name: 'キャンセル' }));
    expect(api.argsOf('scheduled.edit')).toEqual([]);
  });

  it('保存を断られたら、わけを出して、書いた文は残す', async () => {
    install({ 'scheduled.edit': () => Promise.reject(new Error("Error invoking remote method 'scheduled:edit': Error: 送っている途中のため、文を変えられません")) });
    render(<ClaudePane {...props({ scheduled: [human()] })} />);
    const row = rowOf('朝にテストを流して');
    fireEvent.click(editButton(row)!);
    fireEvent.change(editor(row), { target: { value: '直した文' } });
    fireEvent.click(within(row).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(alerts).toEqual(['文を変えられませんでした: 送っている途中のため、文を変えられません']));
    expect(editor(row).value).toBe('直した文');
  });

  it('書き直している間に予約が送られたら、書いた文を入力欄に戻して知らせる。変えていなければ戻さない。セッションを移って戻っても、書きかけは残る', async () => {
    const other = { ...human(), id: 'm2', text: '夜にまとめて' };
    const view = render(<ClaudePane {...props({ scheduled: [human(), other] })} />);
    fireEvent.click(editButton(rowOf('朝にテストを流して'))!);
    fireEvent.change(editor(rowOf('朝にテストを流して')), { target: { value: '朝にテストを流して、直して' } });
    fireEvent.click(editButton(rowOf('夜にまとめて'))!);

    // ほかのセッションへ移って戻る（予約はそのセッションの一覧に無いが、消えたことにはしない）
    view.rerender(<ClaudePane {...props({ session: S2, scheduled: [] })} />);
    view.rerender(<ClaudePane {...props({ scheduled: [human(), other] })} />);
    expect(editor(rowOf('朝にテストを流して')).value).toBe('朝にテストを流して、直して');

    fireEvent.change(box(), { target: { value: '書きかけ' } });
    // 時刻になって 2 つとも送った（一覧から消えた）
    view.rerender(<ClaudePane {...props({ scheduled: [] })} />);
    await settle();
    expect(box().value).toBe('朝にテストを流して、直して\n書きかけ');
    expect(alerts).toEqual(['書き直していた予約は、送られたか取り消されたため、書き直した文を入力欄に戻しました']);
  });

  it('保存の返事の前に予約が送られていたら、断られたわけは重ねて出さない（書いた文は入力欄に戻す）', async () => {
    let reject: (error: Error) => void = noop;
    install({ 'scheduled.edit': () => new Promise((_resolve, r) => (reject = r)) });
    const view = render(<ClaudePane {...props({ scheduled: [human()] })} />);
    const row = rowOf('朝にテストを流して');
    fireEvent.click(editButton(row)!);
    fireEvent.change(editor(row), { target: { value: '直した文' } });
    fireEvent.click(within(row).getByRole('button', { name: '保存' }));
    view.rerender(<ClaudePane {...props({ scheduled: [] })} />);
    await settle();
    reject(new Error('もう送ったか、取り消された予約のため、文を変えられません'));
    await settle();
    expect(box().value).toBe('直した文');
    expect(alerts).toEqual(['書き直していた予約は、送られたか取り消されたため、書き直した文を入力欄に戻しました']);
  });
});

describe('貼り付けた長い文の札', () => {
  const LOG = Array.from({ length: 30 }, (_, i) => `ログの ${i + 1} 行目`).join('\n');
  const paste = (text: string) => fireEvent.paste(box(), { clipboardData: { files: [], getData: () => text } });
  const chips = (root: string) => [...document.querySelectorAll(`${root} .paste-chip-head`)].map((e) => e.textContent);
  const sendButton = () => screen.getByRole('button', { name: '送信' }) as HTMLButtonElement;

  it('入力欄に貼り付けた長い文は札になり、送ると、打った文とは別に（札として）渡して、入力欄を空にする', () => {
    const onSend = vi.fn();
    render(<ClaudePane {...props({ onSend })} />);
    fireEvent.change(box(), { target: { value: 'このログを見てください' } });
    paste(LOG);
    expect(box().value).toBe('このログを見てください');
    expect(chips('.chat-input')).toEqual(['ログの 1 行目']);
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledWith('このログを見てください', [], [LOG]);
    expect(box().value).toBe('');
    expect(chips('.chat-input')).toEqual([]);
  });

  it('打った文が無く、札だけでも送れる・予約できる', async () => {
    const onSend = vi.fn();
    render(<ClaudePane {...props({ onSend })} />);
    paste(LOG);
    fireEvent.click(sendButton());
    expect(onSend).toHaveBeenCalledWith('', [], [LOG]);
    paste(LOG);
    fireEvent.click(screen.getByRole('button', { name: '時刻を指定して送信' }));
    fireEvent.click(screen.getByText('30 分後'));
    await settle();
    expect(api.argsOf('scheduled.add').at(-1)?.slice(0, 3)).toEqual(['s1', '', []]);
    expect(api.argsOf('scheduled.add').at(-1)?.[4]).toEqual([LOG]);
    expect(chips('.chat-input')).toEqual([]);
  });

  it('ほかのパネルから差し込んだ文（ターミナルの出力・アプリ内ブラウザで選んだ要素）も、長ければ札に、短ければ文字にする', () => {
    render(<ClaudePane {...props()} />);
    act(() => insertIntoChat('s1', '短い出力'));
    act(() => insertIntoChat('s1', LOG));
    // ほかのセッションへの差し込みは、入れない
    act(() => insertIntoChat('s2', LOG));
    expect(box().value).toBe('短い出力');
    expect(chips('.chat-input')).toEqual(['ログの 1 行目']);
  });

  it('札は、セッションを切り替えても、そのセッションの書きかけとして残る', () => {
    const view = render(<ClaudePane {...props()} />);
    paste(LOG);
    view.rerender(<ClaudePane {...props({ session: S2 })} />);
    expect(chips('.chat-input')).toEqual([]);
    view.rerender(<ClaudePane {...props()} />);
    expect(chips('.chat-input')).toEqual(['ログの 1 行目']);
  });

  it('送った発言・送信中・順番待ち・起動待ち・予約の行に、札を畳んで出す。起動待ち・予約を取り消すと、札も入力欄に戻る', async () => {
    const pending = { text: '起動したら見て', attachments: [], pastes: [LOG] };
    const scheduled = [{ id: 'm1', sessionId: 's1', text: 'あとで見て', attachments: [], pastes: [LOG], at: Date.now() + 60_000, createdAt: 0, state: 'scheduled' as const, error: null }];
    install({ 'scheduled.cancel': () => Promise.resolve(scheduled[0]) });
    render(
      <ClaudePane
        {...props({
          chat: chatOf({
            items: [{ kind: 'user', id: 'u1', text: 'このログを見て', pastes: [LOG] }],
            unsent: [
              { id: 'q1', text: '順番待ちの文', pastes: [LOG], images: 0, state: 'queued' },
              { id: 'q2', text: '送信中の文', pastes: [LOG], images: 0, state: 'sending' },
            ],
          }),
          pending,
          onTakePending: () => pending,
          scheduled,
        })}
      />,
    );
    // 発言・順番待ち・送信中・起動待ち・予約
    expect(chips('.chat-list')).toEqual(Array(5).fill('ログの 1 行目'));
    expect(screen.getByText('順番待ちの文', { exact: false }).closest('.chat-user')?.textContent).toContain('順番待ち');
    expect(screen.getByText('送信中の文', { exact: false }).closest('.chat-user')?.textContent).toContain('送信中');
    // チャットの札には × が無く、押すと中身が出る
    expect(document.querySelector('.chat-list .paste-chip .icon-button')).toBeNull();
    fireEvent.click(document.querySelector('.chat-list .paste-chip-open')!);
    expect(screen.getByRole('dialog', { name: '貼り付けた文' }).querySelector('pre')?.textContent).toBe(LOG);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '閉じる' }));
    fireEvent.click(document.querySelector('.chat-user.pending:not(.scheduled) .chat-rewind')!);
    expect(box().value).toBe('起動したら見て');
    expect(chips('.chat-input')).toEqual(['ログの 1 行目']);
    fireEvent.click(within(document.querySelector('.chat-scheduled-actions') as HTMLElement).getByRole('button', { name: '取り消す' }));
    await settle();
    expect(box().value).toBe('あとで見て\n起動したら見て');
    expect(chips('.chat-input')).toEqual(['ログの 1 行目', 'ログの 1 行目']);
  });
});

describe('本文のファイルのパス', () => {
  it('本文に出た実在するファイルのパスは、押すとエディタで開く。確かめるのは今のセッションで、描き直してセッションが変わったら、そのセッションで確かめる', async () => {
    const onOpenFile = vi.fn();
    install({
      'workspace.resolveFiles': (id: string, paths: string[]) => Promise.resolve(paths.map((p) => (p === 'src/a.ts' ? `/work/${id}/src/a.ts` : null))),
    });
    const text = '直したのは `src/a.ts:12` です（/api/users は URL の一部）';
    const view = render(<ClaudePane {...props({ onOpenFile, chat: chatOf({ items: [USER, { kind: 'text', id: 't1', text }] }) })} />);
    await settle();
    fireEvent.click(document.querySelector('.chat-response a.file-link')!);
    expect(onOpenFile.mock.calls).toEqual([['/work/s1/src/a.ts', 12]]);
    expect(api.argsOf('workspace.resolveFiles').map(([id]) => id)).toEqual(['s1']);
    // 別のセッションの同じ本文は、そのセッションで確かめる（相対パスはセッションのフォルダで決まる）
    view.rerender(<ClaudePane {...props({ session: S2, onOpenFile, chat: chatOf({ items: [USER, { kind: 'text', id: 't2', text }] }) })} />);
    await settle();
    fireEvent.click(document.querySelector('.chat-response a.file-link')!);
    expect(onOpenFile.mock.calls.at(-1)).toEqual(['/work/s2/src/a.ts', 12]);
  });
});
