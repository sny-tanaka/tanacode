import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import license from 'rollup-plugin-license';
import { backgroundElectron } from './scripts/background-electron';
import { isAllowedDependency, thirdPartyNotices } from './scripts/third-party-notices';
import { addIntegrity, addManifestMeta, assetManifest } from './scripts/remote-integrity';

// TANACODE_SOURCEMAP=1 でビルドすると、ソースマップ（.map）も書き出す。E2E のカバレッジを src の行に戻すのに使う
// （npm run coverage:e2e。.map はアプリには入れない）
const sourcemap = process.env.TANACODE_SOURCEMAP === '1';
// ソースマップには元のソースを埋め込まない（カバレッジは src のファイルを読んで戻すので要らない）。
// 埋め込むと、画面側のビルドの最大メモリが 0.7GB ほど増える（5.1GB → 5.8GB）
const output = { sourcemapExcludeSources: true };

// 束ねる道具の実行時の部品だけの塊（rolldown の中のモジュール \0rolldown/runtime.js だけの rolldown-runtime-*.js など）にも、ソースマップを書き出す。
// rolldown は、写す元のファイルが無い塊にはソースマップを作らない（作らせる設定も無い）。
// 塊のモジュールが全部、元のファイルの無いモジュール（ID が \0 で始まる）のときだけ、どのファイルにも写らないソースマップ（sources が空）を書く。
// E2E のカバレッジ（scripts/e2e-coverage.mjs）は、ソースマップの無いスクリプトを失敗にするので、これが無いと止まる
const virtualChunkSourcemap: Plugin = {
  name: 'tanacode:virtual-chunk-sourcemap',
  generateBundle(_options, bundle) {
    if (!sourcemap) return;
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk' || chunk.map || chunk.moduleIds.length === 0) continue;
      if (!chunk.moduleIds.every((id) => id.startsWith('\0'))) continue;
      const map = { version: 3, file: basename(chunk.fileName), sources: [], names: [], mappings: '' };
      this.emitFile({ type: 'asset', fileName: `${chunk.fileName}.map`, source: JSON.stringify(map) });
    }
  },
};

// スマホの画面の入口（remote.html）のスクリプトとスタイルに、完全性の検査（integrity）を付ける（scripts/remote-integrity.ts）。
// HTML を書き出すほかの部品のあとで動かす
const remoteIntegrity: Plugin = {
  name: 'tanacode:remote-integrity',
  enforce: 'post',
  generateBundle: {
    order: 'post',
    handler(_options, bundle) {
      const html = bundle['remote.html'];
      if (!html || html.type !== 'asset') return;
      const contentOf = (file: string) => {
        const item = bundle[file];
        if (!item) return null;
        return item.type === 'chunk' ? item.code : item.source;
      };
      // 画面のファイルの完全性の一覧を書き出し、入口の HTML にその名前とハッシュを入れる（スマホの Service Worker が、合うものだけを取っておく）
      const files: Record<string, string | Uint8Array> = {};
      for (const name of Object.keys(bundle)) {
        const content = contentOf(name);
        if (content !== null) files[name] = content;
      }
      const manifest = assetManifest(files);
      this.emitFile({ type: 'asset', fileName: manifest.fileName, source: manifest.source });
      html.source = addManifestMeta(addIntegrity(String(html.source), contentOf), manifest.fileName, manifest.integrity);
    },
  },
};

// 裏で起動する（TANACODE_BACKGROUND=1）npm run dev・npm start は、LSUIElement を足した Electron の写しで起動する（scripts/background-electron.ts）。
// 起動の直後も Dock に出さず、前面を奪わないため。electron-vite は ELECTRON_EXEC_PATH の Electron を起動する（自分で決めていれば、そのまま使う）
if (process.env.TANACODE_BACKGROUND === '1' && !process.env.ELECTRON_EXEC_PATH) {
  const bin = backgroundElectron(resolve('.'));
  if (bin) process.env.ELECTRON_EXEC_PATH = bin;
}

// 画面に出すアプリのバージョン（__APP_VERSION__ として埋め込む）
const { version } = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string };

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [virtualChunkSourcemap],
    // pty-host: Claude Code を持っておく常駐プロセス（アプリが切り離して起動する）。
    // remote-server: 遠隔操作（スマホから）の待ち受け。アプリが utilityProcess で起動する
    // browser-mcp・sessions-mcp・checklist-mcp・walkthrough-mcp・terminal-mcp: アプリ内ブラウザ・セッション・チェックリスト・ウォークスルー・ターミナルの MCP サーバー（Claude Code が起動し、アプリへ中継する）
    // instructions-hook: TANACODE.md を Claude に渡す SessionStart のフック（Claude Code が起動する）
    // worktree-guard-hook: worktree やブランチを消す操作で、失うものが無いかを確かめる（Bash の PreToolUse のフックが起動する）
    build: {
      sourcemap,
      rolldownOptions: {
        output,
        input: {
          index: resolve('src/main/index.ts'),
          'pty-host': resolve('src/main/pty-host.ts'),
          'remote-server': resolve('src/main/remote-server.ts'),
          'browser-mcp': resolve('src/main/browser-mcp.ts'),
          'sessions-mcp': resolve('src/main/sessions-mcp.ts'),
          'checklist-mcp': resolve('src/main/checklist-mcp.ts'),
          'walkthrough-mcp': resolve('src/main/walkthrough-mcp.ts'),
          'terminal-mcp': resolve('src/main/terminal-mcp.ts'),
          'instructions-hook': resolve('src/main/instructions-hook.ts'),
          'worktree-guard-hook': resolve('src/main/worktree-guard-hook.ts'),
        },
      },
    },
  },
  preload: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: { sourcemap, rolldownOptions: { output } },
    plugins: [virtualChunkSourcemap],
  },
  renderer: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    define: { __APP_VERSION__: JSON.stringify(version) },
    // 入口は 2 つ。Mac の画面（index.html）と、遠隔サーバーが /app/ で配るスマホの画面（remote.html。Issue #464）
    build: { sourcemap, rolldownOptions: { output, input: { index: resolve('src/renderer/index.html'), remote: resolve('src/renderer/remote.html') } } },
    plugins: [
      virtualChunkSourcemap,
      remoteIntegrity,
      react(),
      // アプリに入れて配る依存のライセンス表示を、アプリの中（out/renderer/THIRD_PARTY_NOTICES.txt）に書き出す。
      // GPL 系のライセンスや、ライセンスの分からない依存が混ざったらビルドを止める（例外は scripts/third-party-notices.ts の ALLOWED_EXCEPTIONS）
      license({
        thirdParty: {
          includePrivate: false,
          allow: {
            test: isAllowedDependency,
            failOnUnlicensed: true,
            failOnViolation: true,
          },
          output: { file: resolve('out/renderer/THIRD_PARTY_NOTICES.txt'), template: thirdPartyNotices },
        },
      }),
    ],
  },
});
