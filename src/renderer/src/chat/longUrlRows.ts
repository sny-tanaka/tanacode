import type { PartialBlock } from '@shared/chat';
import type { ChatItem } from './chatState';

// 切れ目の無い長い URL を含むチャットの行（ストーリーの「長いURLの知らせ」と、test/renderer/chat-wrap.test.tsx で使う作り物）。
// どれも一覧の幅で折り返す（折り返さないと一覧ごと横にスクロールする。スマホの画面で、チェックリストの返信の知らせで起きた）

export const LONG_URL = 'https://example.com/apps/1234567890/distribution/ios/version/inflight/abcdefghijklmnop/builds';

export const LONG_URL_ITEMS: ChatItem[] = [
  // チェックリストの返信の知らせ（中央揃えの帯）
  {
    kind: 'notice',
    id: 'lu-notice',
    text: `「人のやること」#83「アプリを作る」に人が返信しました: 「${LONG_URL} 作りました」。 card_get で確かめて対応し、返事は card_reply で書いてください。`,
    cards: [{ listId: 'l1', cardId: 'c1' }],
  },
  // 開ける知らせ
  { kind: 'notice', id: 'lu-detail', text: `子セッション「アプリを作る」からの知らせ ${LONG_URL}`, detail: LONG_URL },
  { kind: 'info', id: 'lu-info', text: `お知らせ ${LONG_URL}` },
  { kind: 'error', id: 'lu-error', text: `API Error: 500 ${LONG_URL}`, retrying: false },
  // AskUserQuestion の質問と答え
  {
    kind: 'tool',
    id: 'lu-ask',
    name: 'AskUserQuestion',
    target: '',
    status: 'done',
    input: '{}',
    answers: [{ header: '公開', question: `${LONG_URL} で公開しますか？`, answer: `${LONG_URL} で公開する`, notes: LONG_URL }],
  },
  // 本文の表とコードのブロック（折り返しを受け継いでも、表は中で横にスクロールし、コードのブロックは折り返さないまま）
  {
    kind: 'text',
    id: 'lu-text',
    text: `| 場所 | URL | 状態 |\n| --- | --- | --- |\n| 公開 | ${LONG_URL} | 作成済み |\n\n\`\`\`bash\nnpx deploy --url=${LONG_URL} --output=/Users/me/work/app/builds/release\n\`\`\``,
  },
];

// 書いている途中の思考（開いて出る）
export const LONG_URL_PARTIAL: PartialBlock[] = [{ id: 'lu-thinking', kind: 'thinking', text: `返信の URL（${LONG_URL}）を開いて確かめる。` }];
