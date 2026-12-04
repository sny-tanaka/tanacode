import { createContext, Script } from 'node:vm';

// tanacode のワークフロー（run_workflow）のスクリプトを読む・動かす。スクリプトの書き方は Claude Code の Workflow ツールと同じ
// （export const meta = {...} と、agent()・parallel() などを使う本体）。Claude Code の Workflow のスクリプトを、書き換えずに動かすため。
// Node の vm で動かすのは、スクリプトの書き方（グローバルの agent など）に合わせるためで、守りのためではない
// （動かすのは、人が置いたスクリプトと、人のセッションの Claude が書いたスクリプトだけ。Claude Code の Workflow と同じ前提）

export type WorkflowMeta = {
  name: string;
  description: string;
  whenToUse?: string;
  phases: { title: string; detail?: string; model?: string }[];
};

// meta を外した本体（async 関数の中身として動かす）と、meta
export type ParsedScript = { meta: WorkflowMeta; body: string };

export class ScriptError extends Error {}

// スクリプトから meta を取り出す。meta は値だけ（変数・関数の呼び出し・展開・テンプレートの埋め込みを使わない）の決まりなので、
// 何も持たない vm の文脈で式として評価する（呼び出しがあれば、そこで失敗する）
export function parseScript(source: string): ParsedScript {
  const start = source.search(/export\s+const\s+meta\s*=/);
  if (start < 0) throw new ScriptError('The script must begin with `export const meta = {...}`.');
  const open = source.indexOf('{', start);
  if (open < 0) throw new ScriptError('`meta` must be an object literal.');
  const close = matchingBrace(source, open);
  const literal = source.slice(open, close + 1);
  let meta: unknown;
  try {
    meta = new Script(`(${literal})`).runInContext(createContext(Object.create(null)), { timeout: 1000 });
  } catch (error) {
    throw new ScriptError(`\`meta\` must be a pure literal (no variables, calls or interpolation): ${messageOf(error)}`);
  }
  const m = meta as Partial<WorkflowMeta> | null;
  if (!m || typeof m !== 'object' || typeof m.name !== 'string' || !m.name || typeof m.description !== 'string') {
    throw new ScriptError('`meta` needs `name` and `description` (strings).');
  }
  const phases = Array.isArray(m.phases)
    ? m.phases.flatMap((p) => (p && typeof p === 'object' && typeof p.title === 'string' ? [{ title: p.title, ...(typeof p.detail === 'string' ? { detail: p.detail } : {}), ...(typeof p.model === 'string' ? { model: p.model } : {}) }] : []))
    : [];
  // meta の文のあとの ; も外す
  let end = close + 1;
  while (end < source.length && /[\s;]/.test(source[end]) && source[end] !== '\n') end++;
  const body = source.slice(0, start) + source.slice(end);
  return { meta: { name: m.name, description: m.description, ...(typeof m.whenToUse === 'string' ? { whenToUse: m.whenToUse } : {}), phases }, body };
}

// 文字列・コメント・テンプレートの中の括弧を数えずに、対応する } の位置
function matchingBrace(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') {
      i = skipString(source, i, c);
      continue;
    }
    if (c === '/' && source[i + 1] === '/') {
      i = source.indexOf('\n', i);
      if (i < 0) break;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      i = source.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
      continue;
    }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) return i;
  }
  throw new ScriptError('`meta` is not closed.');
}

function skipString(source: string, start: number, quote: string): number {
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === '\\') {
      i++;
      continue;
    }
    if (source[i] === quote) return i;
  }
  throw new ScriptError('A string in `meta` is not closed.');
}

// スクリプトの本体に渡すもの（Claude Code の Workflow と同じ名前）
export type ScriptGlobals = {
  agent: (prompt: unknown, opts?: unknown) => Promise<unknown>;
  parallel: (thunks: unknown) => Promise<unknown[]>;
  pipeline: (items: unknown, ...stages: unknown[]) => Promise<unknown[]>;
  phase: (title: unknown) => void;
  log: (message: unknown) => void;
  workflow: (ref: unknown, args?: unknown) => Promise<unknown>;
  args: unknown;
  budget: { total: number | null; spent: () => number; remaining: () => number };
};

// 本体を動かし、戻り値（本体の return の値）を返す。Date.now()・Math.random()・引数なしの new Date() は、再開で同じ流れに
// ならなくなるので使わせない（Claude Code の Workflow と同じ）。ほかの標準の組み込み（JSON・Math・Array など）は使える。
// ファイル・Node の API には触らせない（require・process は渡さない）
export function runScript(body: string, globals: ScriptGlobals): Promise<unknown> {
  const context = createContext({ ...globals, console: { log: (...xs: unknown[]) => globals.log(xs.map(String).join(' ')) } });
  // 決めごとを破る組み込みを、その文脈の中で塞ぐ（文脈ごとに Date・Math は別のもの）
  new Script(DETERMINISM_GUARD).runInContext(context);
  let fn: () => Promise<unknown>;
  try {
    fn = new Script(`(async () => {\n${body}\n})`, { filename: 'workflow.js', lineOffset: -1 }).runInContext(context) as () => Promise<unknown>;
  } catch (error) {
    return Promise.reject(new ScriptError(`The script has a syntax error: ${messageOf(error)}`));
  }
  return fn();
}

const DETERMINISM_GUARD = `
(() => {
  const RealDate = Date;
  const refuse = (what) => { throw new Error(what + ' is not available in workflow scripts (it would break resume). Pass timestamps in via args.'); };
  function GuardedDate(...a) {
    if (!new.target) refuse('Date()');
    if (a.length === 0) refuse('new Date()');
    return new RealDate(...a);
  }
  GuardedDate.prototype = RealDate.prototype;
  GuardedDate.now = () => refuse('Date.now()');
  GuardedDate.parse = RealDate.parse;
  GuardedDate.UTC = RealDate.UTC;
  globalThis.Date = GuardedDate;
  Math.random = () => refuse('Math.random()');
})();
`;

// スクリプトが投げたものの文。vm の文脈の Error は別の Error なので、instanceof では見分けず、message を読む
export function messageOf(error: unknown): string {
  const message = error && typeof error === 'object' ? (error as { message?: unknown }).message : undefined;
  return typeof message === 'string' ? message : String(error);
}
