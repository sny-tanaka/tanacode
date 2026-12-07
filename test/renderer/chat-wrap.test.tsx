// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChatRow, PartialRow } from '../../src/renderer/src/chat/ChatRow';
import type { ChatItem } from '../../src/renderer/src/chat/chatState';
import './dom';
import { mockApi } from './mock-api';

// チャットの一覧の中で、切れ目の無い長い文字列（URL など）を折り返す行。折り返さないと一覧の幅を超え、一覧ごと横にスクロールする
// （スマホの画面で、チェックリストの返信に入った長い URL の知らせの帯が、左右の両端で切れていた）。
// jsdom は幅を測れないので、global.css を読み込み、行に折り返しの指定が効いているかを見る。幅で確かめるのは Storybook の「長いURLの知らせ」

const URL = 'https://example.com/apps/1234567890/distribution/ios/version/inflight/abcdefghijklmnop/builds';

beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(__dirname, '../../src/renderer/src/global.css'), 'utf8');
  document.head.appendChild(style);
});
beforeEach(() => mockApi().install());
afterEach(cleanup);

type RowProps = ComponentProps<typeof ChatRow>;
function row(item: ChatItem): HTMLElement {
  const props: RowProps = { item, workflows: new Map(), subagents: new Map(), bashTasks: new Map(), onRewind: null, onOpenFile: () => {}, onOpenTask: null };
  return render(<ChatRow {...props} />).container.firstElementChild as HTMLElement;
}

describe('長い URL を折り返す行', () => {
  it('知らせの帯（チェックリストの返信）は、一覧の幅を超えず、長い URL を折り返す', () => {
    const notice = row({ kind: 'notice', id: 'n1', text: `「人のやること」#83 に人が返信しました: 「${URL}」`, cards: [{ listId: 'l1', cardId: 'c1' }] });
    expect(notice.className).toBe('chat-notice');
    expect(getComputedStyle(notice).overflowWrap).toBe('anywhere');
    expect(getComputedStyle(notice).maxWidth).toBe('100%');
  });

  it('開ける知らせの帯も、長い URL を折り返す', () => {
    const notice = row({ kind: 'notice', id: 'n2', text: `子セッションからの知らせ ${URL}`, detail: URL });
    expect(notice.className).toBe('chat-notice expandable');
    expect(getComputedStyle(notice).overflowWrap).toBe('anywhere');
  });

  it('お知らせの行は、長い URL を折り返す', () => {
    const info = row({ kind: 'info', id: 'i1', text: `お知らせ ${URL}` });
    expect(info.classList.contains('chat-info')).toBe(true);
    expect(getComputedStyle(info).overflowWrap).toBe('anywhere');
  });

  it('思考の本文は、長い URL を折り返す', () => {
    const thinking = render(<PartialRow block={{ id: 'm:0', kind: 'thinking', text: `${URL} を開く` }} />).container.querySelector('.chat-thinking-text')!;
    expect(getComputedStyle(thinking).overflowWrap).toBe('anywhere');
  });
});
