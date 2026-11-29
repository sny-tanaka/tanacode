// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useChecklists } from '../../src/renderer/src/checklist/useChecklists';
import { mockApi } from './mock-api';
import { card, list, NOW } from './press-checklist-fixtures';

// チェックリストの知らせ（useChecklists）。スマホの画面には、開いていないセッションの分は中身の代わりに未読の数だけが届く（remote-host.ts）

describe('チェックリストの知らせ', () => {
  it('中身の知らせでは、中身と未読の数を覚える。未読の数だけの知らせでは、数を変えて、持っている中身は捨てる', async () => {
    const api = mockApi({ 'checklist.unread': () => Promise.resolve({}) });
    api.install();
    const listed = new Set(['s1', 's2']);
    const { result } = renderHook(() => useChecklists('s1', listed));
    await act(async () => {});
    const replied = card('c1', 1, 'やること', { thread: [{ kind: 'reply', author: 'claude', text: '済み', at: NOW + 1 }] as never });
    const lists = [list('l1', 'やること', [replied])];
    act(() => api.emit('checklist.onChanged', { sessionId: 's2', lists }));
    expect(result.current.listsOf('s2')).toEqual(lists);
    expect(result.current.unread).toEqual({ s2: 1 });
    act(() => api.emit('checklist.onChanged', { sessionId: 's2', unread: 3 }));
    expect(result.current.unread).toEqual({ s2: 3 });
    expect(result.current.listsOf('s2')).toEqual([]);
    act(() => api.emit('checklist.onChanged', { sessionId: 's2', unread: 0 }));
    expect(result.current.unread).toEqual({});
  });
});
