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
import { fileURLToPath } from 'node:url';

const TABLE_FILE = 'compat.json';
const RANGE = /^>=(\d+\.\d+\.\d+)(?: <(\d+\.\d+\.\d+))?$/;
const FIXTURES_DIR = 'test/fixtures/claude-code';
// 目録の部分（test/transcript-inventory.ts）
const PARTS = ['transcript', 'stream'];

// 動作確認済のバージョンを version に上げたときの、表の書き換え。
// - 次にリリースするアプリ（package.json のバージョンの patch を 1 つ上げたもの以上）の行は、いつも version にする（組み込んだバージョンと揃える）
// - いまのアプリ（package.json のバージョン。公開済み）の行は、その行のバージョンと version で、行の目録（inventory.json）に差が無いか、
//   フィールドが増えただけ・公開済みのアプリが知っている種類が増えただけのときに上げる（リリースせずに、公開済みのアプリの印が変わる）。
//   知らないフィールドは読み飛ばすので、アプリを直さなくても読める。知らない種類の行は、チャットに「未知のイベント」として出るので、
//   公開済みのアプリが知らない種類が増えたときは据え置く（knownKinds）。消えたものがあるときも据え置く（直したアプリをリリースで届ける）
// - 2 つが同じ行で、いまのアプリの行を上げられないときは、次にリリースするバージョンで行を分ける
// 古いアプリの行は書き換えない
export function updateCompatTable(version) {
  const rows = readRows();
  const app = appVersion();
  const next = nextPatch(app);
  const iApp = rows.findIndex((r) => contains(r, app));
  const iNext = rows.findIndex((r) => contains(r, next));
  if (iNext < 0) throw new Error(`${TABLE_FILE} に ${next} 以上の行がありません（最後の行は上限を付けません）`);
  const bumpApp = iApp >= 0 && compareVersions(version, rows[iApp].claudeCode) > 0 && readableInventory(rows[iApp].claudeCode, version) && newKinds(rows[iApp].claudeCode, version).length === 0;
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

// 2 つのバージョンの控えの行の目録が、差が無いか、増えただけか（scripts/inventory-diff.mjs。前の目録が無いときは、消えたものがあるとみなす）
function readableInventory(prev, next) {
  const dir = mkdtempSync(join(tmpdir(), 'compat-'));
  try {
    const script = fileURLToPath(new URL('inventory-diff.mjs', import.meta.url));
    const out = execFileSync(process.execPath, [script, inventoryFile(prev), inventoryFile(next), join(dir, 'diff.md')], { encoding: 'utf8' });
    return ['same', 'added'].includes(out.trim());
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
