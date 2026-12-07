// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChatRow, PartialRow } from '../../src/renderer/src/chat/ChatRow';
import { LONG_URL_ITEMS, LONG_URL_PARTIAL } from '../../src/renderer/src/chat/longUrlRows';
import './dom';
import { mockApi } from './mock-api';

// チャットの一覧の中の行が、切れ目の無い長い文字列（URL など）を折り返すか。折り返さないと行が一覧の幅を超え、一覧ごと横にスクロールする
// （スマホの画面で、チェックリストの返信に入った長い URL の知らせの帯が、左右の両端で切れていた）。
// 折り返しは一覧（.chat-list）から受け継ぐので、一覧の中のどの要素でも効いているか（途中で打ち消していないか）を見る。
// jsdom は幅を測れないので、global.css を読み込んで、効いている指定を見る。幅で確かめるのは Storybook の「長いURLの知らせ」

beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(__dirname, '../../src/renderer/src/global.css'), 'utf8');
  document.head.appendChild(style);
});
beforeEach(() => mockApi().install());
afterEach(cleanup);

// 一覧（.chat-list）の中に、長い URL を含む行を並べる
function list(): HTMLElement {
  const { container } = render(
    <div className="chat-list">
      {LONG_URL_ITEMS.map((item) => (
        <ChatRow key={item.id} item={item} workflows={new Map()} subagents={new Map()} bashTasks={new Map()} onRewind={null} onOpenFile={() => {}} onOpenTask={null} />
      ))}
      {LONG_URL_PARTIAL.map((block) => (
        <PartialRow key={block.id} block={block} />
      ))}
    </div>,
  );
  return container.querySelector('.chat-list')!;
}

// 要素を、クラスの並び（無ければタグの名前）で示す
const label = (e: Element) => (e.classList.length ? `.${[...e.classList].join('.')}` : e.tagName.toLowerCase());

describe('一覧の中の行の、長い URL の折り返し', () => {
  it('どの行の、どの要素でも、切れ目の無い列を折り返す（折り返さない書き方の所は除く）', () => {
    const root = list();
    // 作り物の行がどれも描かれている（知らせの帯・開ける知らせ・お知らせ・エラー・質問の答え・思考）
    for (const selector of ['.chat-notice', '.chat-notice.expandable', '.chat-info', '.chat-error', '.chat-answers', '.chat-thinking-text']) {
      expect(root.querySelector(selector), selector).not.toBeNull();
    }
    const notWrapping = [...root.querySelectorAll('*')].filter((e) => {
      const style = getComputedStyle(e);
      // white-space: pre・nowrap の所（コードのブロック・…で縮める名前など）は、もともと折り返さない
      if (style.whiteSpace === 'pre' || style.whiteSpace === 'nowrap') return false;
      return style.overflowWrap !== 'anywhere' && style.wordBreak !== 'break-all';
    });
    expect(notWrapping.map(label)).toEqual([]);
  });

  it('中央揃えの知らせの帯は、一覧の幅を超えない', () => {
    const notice = [...list().querySelectorAll('.chat-notice')].find((e) => !e.classList.contains('expandable'))!;
    expect(getComputedStyle(notice).maxWidth).toBe('100%');
  });
});
