// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PlainNoticesToggle } from '../../src/renderer/src/remote/PlainNoticesToggle';
import { mockApi } from './mock-api';

// スマホの画面の「報告の無い完了も通知する」（remote/PlainNoticesToggle.tsx）。Mac と同じ 1 つの設定を読み書きする

afterEach(cleanup);

describe('報告の無い完了も通知するボタン', () => {
  it('読み込むまでは出さない。押すと切り替えて保存し、保存できなければ元に戻す', async () => {
    let fail = false;
    const api = mockApi({
      'notifications.plain': () => Promise.resolve(true),
      'notifications.setPlain': () => (fail ? Promise.reject(new Error('x')) : Promise.resolve()),
    });
    api.install();
    const { container } = render(<PlainNoticesToggle />);
    expect(container.querySelector('button')).toBeNull();
    await act(async () => {});
    const button = screen.getByRole('button');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    await act(async () => fireEvent.click(button));
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(api.argsOf('notifications.setPlain')).toEqual([[false]]);
    fail = true;
    await act(async () => fireEvent.click(button));
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(api.argsOf('notifications.setPlain')).toEqual([[false], [true]]);
  });
});
