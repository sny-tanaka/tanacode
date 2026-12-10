import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseCompatTable } from '@shared/claude-compat';

// 毎日の互換性の確認が、動作確認済のバージョンを上げるときの、対応表（compat.json）の書き換え（scripts/compat-table.mjs）
describe('scripts/compat-table.mjs', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tanacode-compat-table-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const SCRIPT = join(__dirname, '..', 'scripts', 'compat-table.mjs');
  const setup = (app: string, rows: { app: string; claudeCode: string }[]) => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: app }));
    writeFileSync(join(dir, 'compat.json'), JSON.stringify({ rows }));
  };
  // そのバージョンの控えの行の目録（中身は、比べて同じか違うかが分かればよい）。kinds: 会話ログの種類（フィールドは type だけ）か、
  // 種類ごとのフィールドの一覧。stream: stream-json の種類
  const inventory = (version: string, kinds: string[] | Record<string, string[]>, stream: string[] = []) => {
    const d = join(dir, 'test', 'fixtures', 'claude-code', version);
    mkdirSync(d, { recursive: true });
    const transcript = Array.isArray(kinds) ? Object.fromEntries(kinds.map((k) => [k, ['type']])) : kinds;
    writeFileSync(join(d, 'inventory.json'), JSON.stringify({ transcript, stream: Object.fromEntries(stream.map((k) => [k, ['type']])) }));
  };
  // 公開済みのアプリ（タグ v<app>）のソース: 読む会話ログのフィールド（test/transcript-used-fields.ts の USED_FIELDS）だけを持つ git のリポジトリにする
  const publish = (app: string, used: Record<string, string[]>) => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' });
    mkdirSync(join(dir, 'test'), { recursive: true });
    // 実物と同じく、型だけの import と型の注釈がある（Node の型の除去で読む）
    writeFileSync(join(dir, 'test', 'transcript-used-fields.ts'), `import type { Inventory } from './transcript-inventory';\nexport const USED_FIELDS: Record<string, string[]> = ${JSON.stringify(used)};\nexport function missing(inventory: Inventory): string[] { return Object.keys(inventory); }\n`);
    git('init', '-q');
    git('add', 'test/transcript-used-fields.ts');
    git('commit', '-q', '-m', 'published');
    git('tag', `v${app}`);
  };
  const update = (version: string) =>
    execFileSync(process.execPath, ['--input-type=module', '-e', `import { updateCompatTable } from ${JSON.stringify(pathToFileURL(SCRIPT).href)}; updateCompatTable(${JSON.stringify(version)});`], { cwd: dir, stdio: 'pipe' });
  const table = () => readFileSync(join(dir, 'compat.json'), 'utf8');
  const rows = () => (JSON.parse(table()) as { rows: unknown[] }).rows;
  const current = () => execFileSync(process.execPath, [SCRIPT, 'current'], { cwd: dir, encoding: 'utf8' }).trim();

  it('目録に差が無ければ、いまのアプリの行を上げる（リリースしなくても、公開済みのアプリの印が変わる）', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    inventory('2.1.305', ['user']);
    inventory('2.1.306', ['user']);
    update('2.1.306');
    expect(rows()).toEqual([{ app: '>=2.2.0', claudeCode: '2.1.306' }]);
    expect(current()).toBe('2.1.306');
    // 1 行に 1 つの範囲で書き、アプリが読める形のまま
    expect(table()).toBe('{\n  "rows": [\n    { "app": ">=2.2.0", "claudeCode": "2.1.306" }\n  ]\n}\n');
    expect(parseCompatTable(JSON.parse(table()))).not.toBeNull();
  });

  it('目録から消えたものがあり、公開済みのアプリのタグが読めなければ（何を読むか分からない）、いまのアプリの行は据え置き、次にリリースするバージョンから上げる。そのあと差の無いバージョンは、次の行だけを上げる', () => {
    setup('2.2.3', [
      { app: '>=2.1.0 <2.2.0', claudeCode: '2.1.290' },
      { app: '>=2.2.0', claudeCode: '2.1.305' },
    ]);
    inventory('2.1.305', ['user', 'system/old']);
    inventory('2.1.306', ['user']);
    inventory('2.1.307', ['user']);
    update('2.1.306');
    expect(rows()).toEqual([
      { app: '>=2.1.0 <2.2.0', claudeCode: '2.1.290' },
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.306' },
    ]);
    expect(current()).toBe('2.1.305');
    // 公開済みの 2.2.3 は 2.1.305 と比べるので、消えたものがあるまま
    update('2.1.307');
    expect(rows()).toEqual([
      { app: '>=2.1.0 <2.2.0', claudeCode: '2.1.290' },
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.307' },
    ]);
    expect(parseCompatTable(JSON.parse(table()))).not.toBeNull();
  });

  it('目録のフィールドが増えただけなら、いまのアプリの行も上げる（知らないフィールドは読み飛ばすので、直さなくても読める）', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    inventory('2.1.305', { user: ['type'] });
    inventory('2.1.306', { user: ['type', 'toolLimits'] });
    update('2.1.306');
    expect(rows()).toEqual([{ app: '>=2.2.0', claudeCode: '2.1.306' }]);
    expect(current()).toBe('2.1.306');
  });

  it('目録から消えたものを、公開済みのアプリが読んでいなければ、いまのアプリの行も上げる（壊れないので、リリースを待たない）', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    publish('2.2.3', { user: ['type', 'uuid'] });
    inventory('2.1.305', { user: ['type', 'uuid'], 'system/old': ['type'], 'attachment/hook_non_blocking_error': ['attachment.type', 'slug'] });
    inventory('2.1.306', { user: ['type', 'uuid'], 'attachment/hook_non_blocking_error': ['attachment.type'] });
    update('2.1.306');
    expect(rows()).toEqual([{ app: '>=2.2.0', claudeCode: '2.1.306' }]);
    expect(current()).toBe('2.1.306');
  });

  it('公開済みのアプリが読むフィールドが消えたら、いまのアプリの行は据え置き、次にリリースするバージョンで行を分ける', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    publish('2.2.3', { user: ['type', 'uuid'] });
    inventory('2.1.305', { user: ['type', 'uuid'] });
    inventory('2.1.306', { user: ['type'] });
    update('2.1.306');
    expect(rows()).toEqual([
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.306' },
    ]);
    expect(current()).toBe('2.1.305');
  });

  it('公開済みのアプリが読む種類が、目録から消えたときも据え置く', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    publish('2.2.3', { 'system/api_error': ['subtype'] });
    inventory('2.1.305', ['user', 'system/api_error']);
    inventory('2.1.306', ['user']);
    update('2.1.306');
    expect(rows()).toEqual([
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.306' },
    ]);
  });

  it('stream-json から消えたものは、読むフィールドの一覧が無いので、読んでいるか分からず据え置く', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    publish('2.2.3', { user: ['type'] });
    inventory('2.1.305', ['user'], ['system/init', 'system/old']);
    inventory('2.1.306', ['user'], ['system/init']);
    update('2.1.306');
    expect(rows()).toEqual([
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.306' },
    ]);
  });

  it('目録から消えたものがあっても、公開済みのアプリが知らない種類が増えていれば、いまのアプリの行は据え置く', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    publish('2.2.3', { user: ['type'] });
    inventory('2.1.305', { user: ['type'], 'system/old': ['type'] });
    inventory('2.1.306', { user: ['type'], 'api-request-route': ['type'] });
    update('2.1.306');
    expect(rows()).toEqual([
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.306' },
    ]);
  });

  it('増えた種類が、その行のバージョン以下のどれかの目録に出ていれば（公開済みのアプリが知っている）、いまのアプリの行も上げる', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    // 2.1.304 では出て、2.1.305 では出なかった種類（台本で出るかが揺れたもの）。2.1.306 より新しい目録は見ない
    inventory('2.1.304', ['user', 'attachment/hook_non_blocking_error']);
    inventory('2.1.305', ['user']);
    inventory('2.1.306', ['user', 'attachment/hook_non_blocking_error']);
    update('2.1.306');
    expect(rows()).toEqual([{ app: '>=2.2.0', claudeCode: '2.1.306' }]);
  });

  it('公開済みのアプリが知らない種類が増えたら（チャットに未知のイベントとして出る）、いまのアプリの行は据え置き、次にリリースするバージョンで行を分ける', () => {
    setup('3.2.0', [{ app: '>=3.0.9', claudeCode: '2.1.336' }]);
    inventory('2.1.336', ['user']);
    inventory('2.1.337', ['user', 'api-request-route']);
    update('2.1.337');
    expect(rows()).toEqual([
      { app: '>=3.0.9 <3.2.1', claudeCode: '2.1.336' },
      { app: '>=3.2.1', claudeCode: '2.1.337' },
    ]);
    expect(current()).toBe('2.1.336');
    // 3.2.1 を出す前に次のバージョンが通っても、公開済みの 3.2.0 の行は、2.1.336 の目録と比べて据え置く（増えたのがフィールドだけでも、
    // 2.1.337 で増えた種類は 2.1.336 以下の目録に無いので、知らないまま）
    inventory('2.1.338', { user: ['type'], 'api-request-route': ['type', 'provider'] });
    update('2.1.338');
    expect(rows()).toEqual([
      { app: '>=3.0.9 <3.2.1', claudeCode: '2.1.336' },
      { app: '>=3.2.1', claudeCode: '2.1.338' },
    ]);
    expect(current()).toBe('2.1.336');
    expect(parseCompatTable(JSON.parse(table()))).not.toBeNull();
  });

  it('未知のイベントにならない鍵（ツールの名前ごとの結果の形・result の subtype・stream_event のイベント・制御の返事）が増えただけなら、いまのアプリの行も上げる', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    inventory('2.1.305', ['user'], ['result/success']);
    inventory('2.1.306', ['user', 'toolUseResult/ToolSearch', 'toolUseResult/Monitor'], ['result/success', 'result/error_max_turns', 'stream_event/new_delta', 'control_response/success']);
    update('2.1.306');
    expect(rows()).toEqual([{ app: '>=2.2.0', claudeCode: '2.1.306' }]);
  });

  // 絞りすぎていないか: 未知のイベントになりうる鍵は、どれも 1 つ増えただけで据え置く
  it.each([
    ['会話ログの行の type', ['user', 'api-request-route'], []],
    ['会話ログの system の subtype', ['user', 'system/new_subtype'], []],
    ['会話ログの attachment の type', ['user', 'attachment/new_attachment'], []],
    ['応答の content のブロック', ['user', 'assistant.content/new_block'], []],
    ['発言の content のブロック', ['user', 'user.content/new_block'], []],
    ['stream-json の行の type', ['user'], ['new_message']],
    ['stream-json の system の subtype', ['user'], ['system/new_event']],
    ['stream-json の制御の要求の subtype', ['user'], ['control_request/new_request']],
  ])('公開済みのアプリが知らない種類が増えたら据え置く: %s', (_, transcript, stream) => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    inventory('2.1.305', ['user']);
    inventory('2.1.306', transcript, stream);
    update('2.1.306');
    expect(rows()).toEqual([
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.306' },
    ]);
  });

  it('stream-json の種類が増えたときも、公開済みのアプリが知らなければ据え置く', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    inventory('2.1.305', ['user'], ['system/init']);
    inventory('2.1.306', ['user'], ['system/init', 'system/new_event']);
    update('2.1.306');
    expect(rows()).toEqual([
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.306' },
    ]);
  });

  it('リリースしたあと（次の行がいまのアプリの行になった）は、その行を差が無ければ上げる', () => {
    setup('2.3.0', [
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.306' },
    ]);
    inventory('2.1.305', ['user', 'system/old']);
    inventory('2.1.306', ['user']);
    inventory('2.1.307', ['user']);
    update('2.1.307');
    expect(rows()).toEqual([
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.307' },
    ]);
  });

  it('前の目録が無ければ、消えたものがあるとみなす', () => {
    setup('2.2.3', [{ app: '>=2.2.0', claudeCode: '2.1.305' }]);
    inventory('2.1.306', ['user']);
    update('2.1.306');
    expect(rows()).toEqual([
      { app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' },
      { app: '>=2.2.4', claudeCode: '2.1.306' },
    ]);
  });

  it('次にリリースするバージョンの行が無ければ、失敗にする', () => {
    setup('2.2.3', [{ app: '>=2.2.0 <2.2.4', claudeCode: '2.1.305' }]);
    inventory('2.1.306', ['user']);
    expect(() => update('2.1.306')).toThrow();
  });
});
