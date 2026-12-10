// tanacode のバージョンと、動作確認済の Claude Code のバージョンの対応表（compat.json）を書き換える。
// アプリは develop の compat.json を読んで、ステータスバーの印に使う（src/main/claude-compat.ts）。表の形は src/shared/claude-compat.ts。
// - update-verified-version.mjs が、動作確認済のバージョンを上げるときに updateCompatTable を呼ぶ
// - GitHub Actions（claude-code-check.yml）が、PR の本文を書くのに使う
//     node scripts/compat-table.mjs current
//   標準出力に、いまのアプリ（package.json のバージョン）の行の Claude Code のバージョンを書く（行が無ければ空）
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TABLE_FILE = 'compat.json';
const RANGE = /^>=(\d+\.\d+\.\d+)(?: <(\d+\.\d+\.\d+))?$/;
const FIXTURES_DIR = 'test/fixtures/claude-code';
// 目録の部分（test/transcript-inventory.ts）
const PARTS = ['transcript', 'stream'];

// 動作確認済のバージョンを version に上げたときの、表の書き換え。
// - 次にリリースするアプリ（package.json のバージョンの patch を 1 つ上げたもの以上）の行は、いつも version にする（組み込んだバージョンと揃える）
// - いまのアプリ（package.json のバージョン。公開済み）の行は、公開済みのアプリで壊れないと言えるときに上げる（リリースせずに、公開済みのアプリの印が変わる）。
//   壊れるのは次の 2 つで、どちらもなければ上げる
//   - 公開済みのアプリが知らない種類が増えた（チャットに「未知のイベント」として出る。knownKinds）。知らないフィールドは読み飛ばすので、増えただけなら問題ない
//   - 公開済みのアプリ（git のタグ v<バージョン>）が読むフィールドが、目録から消えた（readsRemoved）。読んでいないフィールドが消えても問題ない。
//     読むフィールドの一覧（test/transcript-used-fields.ts）が無い stream-json は、消えたものがあれば据え置く。タグが読めないときも据え置く
//   毎日の確認が、いまのソース（develop）が読むフィールドの消えたことを見て Issue を立てるので、ここは、公開済みのアプリだけが読むものを見る
// - 2 つが同じ行で、いまのアプリの行を上げられないときは、次にリリースするバージョンで行を分ける
// 古いアプリの行は書き換えない
export function updateCompatTable(version) {
  const rows = readRows();
  const app = appVersion();
  const next = nextPatch(app);
  const iApp = rows.findIndex((r) => contains(r, app));
  const iNext = rows.findIndex((r) => contains(r, next));
  if (iNext < 0) throw new Error(`${TABLE_FILE} に ${next} 以上の行がありません（最後の行は上限を付けません）`);
  const bumpApp = iApp >= 0 && compareVersions(version, rows[iApp].claudeCode) > 0 && !readsRemoved(rows[iApp].claudeCode, version, app) && newKinds(rows[iApp].claudeCode, version).length === 0;
  if (iApp === iNext) {
    if (bumpApp) rows[iApp].claudeCode = version;
    else rows.splice(iApp, 1, { ...rows[iApp], below: next }, { from: next, below: rows[iApp].below, claudeCode: version });
  } else {
    rows[iNext].claudeCode = version;
    if (bumpApp) rows[iApp].claudeCode = version;
  }
  writeRows(rows);
}

// いまのアプリの行の、Claude Code のバージョン（無ければ null）
export function currentVerified() {
  const app = appVersion();
  return readRows().find((r) => contains(r, app))?.claudeCode ?? null;
}

function readRows() {
  const table = JSON.parse(readFileSync(TABLE_FILE, 'utf8'));
  return table.rows.map(({ app, claudeCode }) => {
    const m = RANGE.exec(app);
    if (!m) throw new Error(`${TABLE_FILE} の範囲の形が違います: ${app}`);
    return { from: m[1], below: m[2] ?? null, claudeCode };
  });
}

// 1 行に 1 つの範囲で書く（差分が読みやすいように）
function writeRows(rows) {
  const lines = rows.map((r) => `    { "app": ${JSON.stringify(r.below ? `>=${r.from} <${r.below}` : `>=${r.from}`)}, "claudeCode": ${JSON.stringify(r.claudeCode)} }`);
  writeFileSync(TABLE_FILE, `{\n  "rows": [\n${lines.join(',\n')}\n  ]\n}\n`);
}

function appVersion() {
  return JSON.parse(readFileSync('package.json', 'utf8')).version;
}

function contains(row, version) {
  return compareVersions(version, row.from) >= 0 && (row.below === null || compareVersions(version, row.below) < 0);
}

function nextPatch(version) {
  return version.replace(/\d+$/, (n) => String(Number(n) + 1));
}

// 公開済みのアプリ（タグ v<app>）が読むものが、前のバージョン（prev）の目録にあって、新しいバージョン（version）の目録から消えたか。
// 据え置くときは、わけを標準エラーに書く。次のときも、消えたとみなす（据え置く）
// - どちらかの目録が無い・タグが読めない（公開済みのアプリが何を読むか分からない）
// - stream-json で、種類かフィールドが消えた（読むフィールドの一覧が無いので、読んでいるか分からない）
function readsRemoved(prev, version, app) {
  const before = readInventory(prev);
  const after = readInventory(version);
  if (!before || !after) {
    console.error(`${inventoryFile(before ? version : prev)} が無いので、いまのアプリの行は ${prev} に据え置きます`);
    return true;
  }
  const streamGone = removedItems(before.stream, after.stream);
  if (streamGone.length > 0) {
    console.error(`stream-json から消えたものがあり、公開済みのアプリが読むか分からないので、いまのアプリの行は ${prev} に据え置きます: ${streamGone.join('・')}`);
    return true;
  }
  const transcriptGone = removedItems(before.transcript, after.transcript);
  if (transcriptGone.length === 0) return false;
  const used = usedFieldsOf(app);
  if (!used) {
    console.error(`v${app} の読むフィールドの一覧が読めないので、いまのアプリの行は ${prev} に据え置きます（消えたもの: ${transcriptGone.join('・')}）`);
    return true;
  }
  const read = removedItems(before.transcript, after.transcript, used);
  if (read.length > 0) console.error(`公開済みのアプリ（v${app}）が読むものが消えたので、いまのアプリの行は ${prev} に据え置きます: ${read.join('・')}`);
  return read.length > 0;
}

// 前の目録（種類 → フィールドの一覧）から消えた「種類」と「種類: フィールド」。used を渡すと、その中（種類 → 読むフィールド）にあるものだけ
function removedItems(before, after, used = null) {
  return Object.entries(before).flatMap(([kind, fields]) => {
    if (used && !(kind in used)) return [];
    if (!(kind in after)) return [kind];
    return fields.filter((name) => !after[kind].includes(name) && (!used || used[kind].includes(name))).map((name) => `${kind}: ${name}`);
  });
}

// 公開済みのアプリ（タグ v<app>）が読む、会話ログのフィールド（test/transcript-used-fields.ts の USED_FIELDS）。読めなければ null。
// タグが手元に無ければ（GitHub Actions は浅い clone）、そのタグだけを取りに行く
function usedFieldsOf(app) {
  const tag = `v${app}`;
  const file = `test/transcript-used-fields.ts`;
  const show = () => {
    try {
      return execFileSync('git', ['show', `${tag}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  let source = show();
  if (source === null) {
    try {
      execFileSync('git', ['fetch', '--quiet', '--depth=1', 'origin', 'tag', tag], { stdio: 'ignore' });
      source = show();
    } catch {
      return null;
    }
  }
  if (source === null) return null;
  const dir = mkdtempSync(join(tmpdir(), 'compat-'));
  try {
    const path = join(dir, 'used-fields.ts');
    writeFileSync(path, source);
    // TypeScript のまま読む（Node の型の除去）。型だけの import（./transcript-inventory）は消える
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(pathToFileURL(path).href)}).then((m) => console.log(JSON.stringify(m.USED_FIELDS)))`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(out);
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// version の目録の種類（会話ログ・stream-json）のうち、公開済みのアプリが知らないかもしれないもの。比べるのは、アプリで未知のイベントに
// なりうる鍵だけ（UNKNOWN_EVENT_KINDS）で、knownKinds に無いもの。据え置くときは、わけを標準エラーに書く
function newKinds(verified, version) {
  const known = knownKinds(verified);
  const next = readInventory(version);
  const kinds = next ? PARTS.flatMap((part) => Object.keys(next[part] ?? {}).filter((kind) => canBeUnknownEvent(part, kind) && !known[part].has(kind)).map((kind) => `${part}:${kind}`)) : [];
  if (kinds.length > 0) console.error(`公開済みのアプリが知らないかもしれない種類が増えたので、いまのアプリの行は ${verified} に据え置きます: ${kinds.join('・')}`);
  return kinds;
}

// 目録の鍵（test/transcript-inventory.ts）のうち、アプリが知らなければ、チャットに未知のイベントとして出る種類。目録の部分ごとに、
// 区切り（/）の無い鍵（行の type そのもの）と、次の頭で始まる鍵
// - 会話ログ: 行の type（@shared/transcript-line の classifyLine）・system の subtype と attachment の type（@shared/chat の
//   toChatEvents）・応答と発言の content のブロックの type（@shared/chat の unknownBlock）
// - stream-json: 行の type と system の subtype（main の stream/client.ts の messageOf）・制御の要求の subtype（同じく raise）
// 比べないもの: ツールの名前ごとの結果の形（toolUseResult/<ツール名>）・result の subtype・stream_event のイベントの type・制御の返事の
// subtype。どれも、アプリは知らなくても未知のイベントにしない（未知のイベントを作るのは、上の読み取りだけ）
const UNKNOWN_EVENT_KINDS = {
  transcript: ['system', 'attachment', 'assistant.content', 'user.content'],
  stream: ['system', 'control_request'],
};

function canBeUnknownEvent(part, kind) {
  const slash = kind.indexOf('/');
  return slash < 0 || UNKNOWN_EVENT_KINDS[part].includes(kind.slice(0, slash));
}

// 公開済みのアプリが知っている種類: その行の動作確認済のバージョン（verified）以下のバージョンの目録の、どれか 1 つにでも出た種類（和集合）。
// 目録は、全部の台本が通ったとき（アプリが知らない種類が 1 つも無いとき。ClaudeRun.stop）にだけ書くので、そこに出た種類は、
// その目録を取ったときのアプリが知っている。公開済みのアプリの行は、そのアプリかそれより前のソースで確かめたバージョンにしか上がらない
// （ここで据え置くので）ため、その行のバージョン以下の目録に出た種類は、公開済みのアプリも知っている。
// 台本でわざと出す知らない種類（ClaudeRun の unknown）も目録に入るが、前のバージョンの目録にもあるので、増えた種類にはならない。
// 限界: アプリが前から知っている種類でも、台本で初めて出たとき（ときどき出る種類が初めて出たときなど）は、知らない種類とみなして
// 据え置く（公開済みのアプリのソースは読まない。据え置いても、ステータスバーの印が前のバージョンのままになるだけ）
function knownKinds(verified) {
  const known = Object.fromEntries(PARTS.map((part) => [part, new Set()]));
  const versions = existsSync(FIXTURES_DIR) ? readdirSync(FIXTURES_DIR).filter((v) => /^\d+\.\d+\.\d+$/.test(v) && compareVersions(v, verified) <= 0) : [];
  for (const v of versions) {
    const inventory = readInventory(v);
    for (const part of PARTS) for (const kind of Object.keys(inventory?.[part] ?? {})) known[part].add(kind);
  }
  return known;
}

function readInventory(version) {
  const file = inventoryFile(version);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function inventoryFile(version) {
  return `${FIXTURES_DIR}/${version}/inventory.json`;
}

function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'current') console.log(currentVerified() ?? '');
  else {
    console.error('使い方: node scripts/compat-table.mjs current');
    process.exit(1);
  }
}
