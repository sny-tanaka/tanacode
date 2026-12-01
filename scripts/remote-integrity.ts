import { createHash } from 'node:crypto';

// スマホの画面の入口（remote.html。Issue #464）が読み込むスクリプトとスタイルに、完全性の検査（integrity）を付ける。
// 入口の HTML はキャッシュさせないので、キャッシュに残った古い・書き換えられたファイルを読まないようにする（設計の決まり）。
// ./assets/ の下で、ビルドの成果物にあるものだけに付ける（ほかのもの・もう付いているものは触らない）。
// 使うときに読み込むもの（Monaco など）は、HTML に名前が出ないので、ここでは付けない
export function addIntegrity(html: string, contentOf: (file: string) => string | Uint8Array | null): string {
  // タグと属性の名前は、大文字・小文字を区別しない（HTML の決まり）
  return html.replace(/<(script|link)\b([^>]*)>/gi, (tag, name: string, attrs: string) => {
    if (/\sintegrity=/i.test(attrs)) return tag;
    const ref = /\s(?:src|href)="\.\/(assets\/[^"]+)"/i.exec(attrs);
    if (!ref) return tag;
    const content = contentOf(ref[1]);
    if (content === null) return tag;
    const digest = createHash('sha384').update(content).digest('base64');
    const crossorigin = /\scrossorigin\b/i.test(attrs) ? '' : ' crossorigin';
    return `<${name}${attrs} integrity="sha384-${digest}"${crossorigin}>`;
  });
}

// 画面のファイル（assets/ の下。ソースマップは除く）の完全性の一覧（パス → sha384）。スマホの画面の Service Worker が、
// 一覧と中身が合うファイルだけを端末に取っておき、次からはそれを使う（tanacode を更新するまで、同じファイルを送り直さない）。
// 一覧は、中身の印を名前に付けた別のファイルにし、入口の HTML には、その名前とハッシュだけを入れる（全部を HTML に入れると、
// 開くたびに 20KB ほど増える）。使うときに読み込むもの（Monaco など）も入る
export function assetManifest(files: Record<string, string | Uint8Array>): { fileName: string; source: string; integrity: string } {
  const entries = Object.keys(files)
    .filter((file) => file.startsWith('assets/') && !file.endsWith('.map'))
    .sort()
    .map((file) => [file, `sha384-${createHash('sha384').update(files[file]).digest('base64')}`]);
  const source = JSON.stringify(Object.fromEntries(entries));
  const digest = createHash('sha384').update(source).digest();
  const fileName = `assets/integrity-${digest.toString('base64url').slice(0, 10)}.json`;
  return { fileName, source, integrity: `sha384-${digest.toString('base64')}` };
}

// 入口の HTML に、完全性の一覧のファイルの名前とハッシュを入れる（<meta name="tanacode-assets" content="./<名前> <ハッシュ>">）
export function addManifestMeta(html: string, fileName: string, integrity: string): string {
  const meta = `<meta name="tanacode-assets" content="./${fileName} ${integrity}" />`;
  return html.includes('</head>') ? html.replace('</head>', `  ${meta}\n  </head>`) : html;
}
