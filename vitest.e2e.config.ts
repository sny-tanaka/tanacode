import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import durations from './test/e2e/durations.json';
import { durationSequencer } from './test/helpers/duration-sequencer';

// npm run test:e2e: アプリ本体を Playwright で起動して、画面の操作から Claude Code・MCP・ターミナルまでを通しで確かめる（test/e2e）。
// 先に npm run build でビルドしておく（パッケージした .app を確かめるときは TANACODE_E2E_APP にその実行ファイルを渡す）。
// npm run coverage:e2e は、カバレッジも集めて coverage/e2e に書く（先に TANACODE_SOURCEMAP=1 でビルドしておく）。
// アプリはひとつずつ起動する（同時に起動すると、画面のフォーカスや pty ホストの起動が取り合いになる。
// CI の macOS（3 コア）で 2 つずつ並べると、ファイルごとの時間がほぼ倍になり、全体は 1〜2 割しか縮まなかった）。
// CI では、テストのファイルを --shard で何台かに分けて流す。分け方は、ファイルごとの時間（test/e2e/durations.json）で台の合計がそろうようにする（test/helpers/duration-sequencer.ts）
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    include: ['test/e2e/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // expect.poll の待ちの上限を、Playwright の待ち（test/e2e/app.ts の TIMEOUT_MS）とそろえる。既定の 1 秒では、画面がすぐ変わる操作でも、
    // CI の遅い台で描き直しが間に合わずに落ちた。条件を満たせばすぐ先へ進むので、通るときの時間は変わらない
    expect: { poll: { timeout: 30_000 } },
    fileParallelism: false,
    globalSetup: ['test/e2e/global-setup.ts'],
    sequence: { sequencer: durationSequencer(durations) },
  },
});
