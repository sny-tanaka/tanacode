import { describe, expect, it } from 'vitest';
import type { ChatEvent, HookRun } from '@shared/chat';
import { tailEvents, tailReplace } from '@shared/chat-tail';
import { chatFromEvents } from '../../src/renderer/src/chat/chatState';

// スマホの画面に送る会話の切り詰め。行は最後のところだけ、行ではない状態は全部を送ったときと同じになること

const texts = (n: number, from = 0): ChatEvent[] => Array.from({ length: n }, (_, i) => ({ type: 'assistant-text', id: `t${from + i}`, text: `${from + i}` }));
const use = (id: string, more: Partial<Extract<ChatEvent, { type: 'tool-use' }>> = {}): ChatEvent => ({ type: 'tool-use', id, name: 'Bash', target: 'ls', input: '長い入力', ...more });
const hook = (id: string, toolUseId: string): ChatEvent => ({
  type: 'hook',
  id,
  run: { event: 'PostToolUse', command: 'x', toolUseId, outcome: 'success', durationMs: 1, stdout: '', stderr: '' } as unknown as HookRun,
});

describe('tailEvents', () => {
  it('limit が無い・少ししか超えない会話は、そのまま返す', () => {
    const events = texts(12);
    expect(tailEvents(events, undefined)).toBe(events);
    expect(tailEvents(events, 10)).toBe(events);
  });

  it('行は最後の limit 個だけになり、状態は全部を当てたときと同じになる', () => {
    const events: ChatEvent[] = [
      { type: 'process-start' },
      { type: 'user', id: 'u1', text: '一' },
      { type: 'ready' },
      { type: 'pr-link', pr: { number: 1, url: 'https://example.com/1', repository: 'a/b' } },
      { type: 'pr-link', pr: { number: 2, url: 'https://example.com/2', repository: 'a/b' } },
      { type: 'remote-control', url: 'https://example.com/rc' },
      use('c1', { name: 'TaskCreate', taskChange: { kind: 'create', subject: '直す' } }),
      { type: 'tool-result', id: 'c1', isError: false, output: '長い結果', createdTaskId: '1' },
      use('c2', { name: 'TaskCreate', taskChange: { kind: 'create', subject: '失敗' } }),
      { type: 'tool-result', id: 'c2', isError: true },
      use('c3', { name: 'TaskUpdate', taskChange: { kind: 'update', taskId: '1', status: 'in_progress' } }),
      use('a1', { name: 'Agent', target: '調べる' }),
      { type: 'queue', prompts: [] },
      ...texts(40),
    ];
    const cut = tailEvents(events, 10);
    const { items, earlier, ...state } = chatFromEvents(cut);
    const { items: all, ...full } = chatFromEvents(events);
    expect(items).toEqual(all.slice(-10));
    expect(state).toEqual(full);
    expect(state.status).toBe('running');
    expect(state.todos).toEqual([expect.objectContaining({ id: '1', status: 'in_progress' })]);
    expect(earlier).toEqual({ targets: { a1: '調べる' } });
    expect(JSON.stringify(cut)).not.toContain('長い');
  });

  it('/clear より前の ToDo は残さず、最後のターンの終わりを保つ', () => {
    const events: ChatEvent[] = [
      { type: 'process-start' },
      { type: 'ready' },
      { type: 'user', id: 'u', text: '一' },
      use('w', { name: 'TodoWrite', todos: [{ content: '古い', status: 'pending' }] }),
      { type: 'turn-end' },
      { type: 'reset', compact: true },
      ...texts(20),
    ];
    expect(chatFromEvents(tailEvents(events, 5))).toMatchObject({ todos: null, status: 'idle', inTurn: false });
  });

  it('切り落としたツールの結果と hooks は行にせず、! のコマンドと出力は分けない', () => {
    const head = [...texts(20), use('b1')];
    const tail: ChatEvent[] = [{ type: 'tool-result', id: 'b1', isError: false }, hook('h1', 'b1'), ...texts(3, 100)];
    expect(chatFromEvents(tailEvents([...head, ...tail], 5)).items.map((i) => i.id)).toEqual(['t100', 't101', 't102']);
    const shell: ChatEvent[] = [...texts(20), { type: 'shell', id: 's', command: 'ls', output: '' }, { type: 'shell-output', id: 'o', output: 'a' }, ...texts(3, 100)];
    expect(chatFromEvents(tailEvents(shell, 4)).items[0]).toMatchObject({ kind: 'shell', command: 'ls', output: 'a' });
  });

  it('巻き戻しの組み立て直しの中身も切り詰める', () => {
    const [replace] = tailReplace([{ type: 'replace', events: texts(40) }], 10);
    const chat = chatFromEvents([...texts(3, 500), replace]);
    expect(chat.items).toHaveLength(10);
    expect(chat.earlier).toBeDefined();
  });
});
