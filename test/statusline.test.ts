import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASK_FILE_ENV } from '@shared/chat';
import { VERIFIED_CLAUDE_CODE_VERSION } from '@shared/claude-code';
import type { StatusLineInfo } from '@shared/statusline';
import { INSTRUCTIONS_HOOK_COMMAND } from '../src/main/instructions-launch';
import { mergeSettings } from '../src/main/settings-files';
import { TERMINAL_GATE_COMMAND, TERMINAL_GATED_TOOL } from '../src/main/terminal-bridge';
import {
  STATUS_FILE_ENV,
  StatusLineWatcher,
  ownSettings,
  parseStatusLine,
  sessionSettings,
  statusLineCommand,
  userStatusLineCommand,
  AUTO_COMPACT_STOP_COMMAND,
  IDLE_FILE_COMMAND,
  NOTIFICATION_FILE_COMMAND,
  PERMISSION_FILE_COMMAND,
} from '../src/main/statusline';
import { toolPermissionHooks } from '../src/main/tool-permissions';

// statusLine の JSON の読み取り・アプリが Claude Code に渡す設定・セッションごとのファイルの見張り（statusline.ts）。
// JSON の形は、動作確認済の Claude Code の控え（test/fixtures/claude-code/<バージョン>/statusline.json。test/cli/terminal-mode.test.ts が TUI で取る）を使う。
// 利用枠（rate_limits）は、控えを取るときの API キーでのログインでは出ないので、src の読み取り（five_hour・seven_day）に合わせて組み立てた

const FIXTURE = join('test', 'fixtures', 'claude-code', VERIFIED_CLAUDE_CODE_VERSION);
const statusJson = readFileSync(join(FIXTURE, 'statusline.json'), 'utf8');
// 許可の確認の直前のフック（PermissionRequest）が書く入力
const permissionJson = JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } });

describe('parseStatusLine', () => {
  it('控えの statusLine から、モデル・エフォート・バージョン・コンテキスト・料金・会話ログを読む', () => {
    // 料金は控えを取った実行ごとに、モデルは Claude Code の既定（2.1.354 で Opus 5.6 に変わった）で違うので、控えの値を読む
    const raw = JSON.parse(statusJson);
    const cost = raw.cost.total_cost_usd;
    expect(cost).toBeGreaterThan(0);
    expect(raw.model).toEqual({ id: expect.stringMatching(/^claude-/), display_name: expect.stringMatching(/\d/) });
    expect(parseStatusLine(statusJson, 123)).toEqual({
      model: { id: raw.model.id, name: raw.model.display_name },
      effort: 'medium',
      version: VERIFIED_CLAUDE_CODE_VERSION,
      context: { size: 1_000_000, usedPercent: 0, tokens: 100 },
      rateLimits: null,
      costUsd: cost,
      transcriptPath: raw.transcript_path,
      updatedAt: 123,
    });
  });

  it('利用枠は、5 時間と 7 日の使った割合と、戻る時刻（秒からミリ秒に）を読む。分からないものは null', () => {
    const raw = JSON.parse(statusJson);
    const info = parseStatusLine(
      JSON.stringify({ ...raw, rate_limits: { five_hour: { used_percentage: 42, resets_at: 1_791_400_000 }, seven_day: { used_percentage: 7 } } }),
      1,
    );
    expect(info?.rateLimits).toEqual({ fiveHour: { percent: 42, resetsAt: 1_791_400_000_000 }, sevenDay: { percent: 7, resetsAt: null } });
    expect(parseStatusLine(JSON.stringify({ rate_limits: { five_hour: {} } }), 1)?.rateLimits).toEqual({ fiveHour: null, sevenDay: null });
  });

  it('項目が欠けていれば null・0 にする。JSON でなければ null', () => {
    expect(parseStatusLine('{}', 5)).toEqual({ model: null, effort: null, version: null, context: null, rateLimits: null, costUsd: null, transcriptPath: null, updatedAt: 5 });
    // モデルの表示名が無ければ ID。使った量の内訳が無ければ 0
    const partial = parseStatusLine(JSON.stringify({ model: { id: 'claude-x' }, context_window: { context_window_size: 200_000, used_percentage: 12 } }), 5);
    expect(partial).toMatchObject({ model: { id: 'claude-x', name: 'claude-x' }, context: { size: 200_000, usedPercent: 12, tokens: 0 } });
    // 内訳の一部だけ
    const cache = parseStatusLine(JSON.stringify({ context_window: { context_window_size: 10, used_percentage: 1, current_usage: { cache_read_input_tokens: 7 } } }), 5);
    expect(cache?.context?.tokens).toBe(7);
    // 割合の無いコンテキスト・ID の無いモデルは読まない
    expect(parseStatusLine(JSON.stringify({ model: { display_name: 'X' }, context_window: { context_window_size: 10 } }), 5)).toMatchObject({ model: null, context: null });
    // レベルの無いエフォートは読まない
    expect(parseStatusLine(JSON.stringify({ effort: {} }), 5)?.effort).toBeNull();
    expect(parseStatusLine('{"model":', 5)).toBeNull();
  });
});

// アプリは設定をファイルに JSON で書いて --settings に渡す（launch-files.ts）。書いたものを読み直した形で見る
const written = (settings: Record<string, unknown>) => JSON.parse(JSON.stringify(settings));

describe('アプリが Claude Code に渡す設定', () => {
  const home = mkdtempSync(join(tmpdir(), 'tanacode-statusline-home-'));
  const oldHome = process.env.HOME;
  beforeEach(() => {
    process.env.HOME = home;
  });
  afterEach(() => {
    process.env.HOME = oldHome;
    rmSync(join(home, '.claude'), { recursive: true, force: true });
  });
  const writeSettings = (settings: unknown) => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(join(home, '.claude', 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings));
  };

  it('ユーザーの statusLine が無ければ、JSON をファイルに書くだけ。あれば同じ JSON をそのコマンドにも渡す', () => {
    expect(userStatusLineCommand()).toBeNull();
    const plain = written(sessionSettings()) as { statusLine: { type: string; command: string } };
    expect(plain.statusLine).toEqual({ type: 'command', command: statusLineCommand(null) });
    writeSettings({ statusLine: { type: 'command', command: 'runcat-statusline' } });
    expect(userStatusLineCommand()).toBe('runcat-statusline');
    const withUser = written(sessionSettings()) as { statusLine: { command: string } };
    expect(withUser.statusLine.command).toBe(statusLineCommand('runcat-statusline'));
  });

  describe('statusLine のコマンドを動かす', () => {
    let dir: string;
    let file: string;
    let env: NodeJS.ProcessEnv;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'tanacode-statusline-run-'));
      file = join(dir, 's1.json');
      env = { ...process.env, [STATUS_FILE_ENV]: file };
    });
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    const run = (inner: string | null, input: string) => execFileSync('/bin/sh', ['-c', statusLineCommand(inner)], { env, input, encoding: 'utf8' });

    it('JSON をファイルに書き、一時のファイルは残さない', () => {
      run(null, statusJson);
      expect(readFileSync(file, 'utf8')).toBe(statusJson);
      expect(readdirSync(dir)).toEqual(['s1.json']);
    });

    it('ユーザー自身の statusLine には、同じ JSON を標準入力で渡し、その出力を返す。並べたコマンドの全体に渡る', () => {
      expect(run('wc -c | tr -d " "', statusJson).trim()).toBe(String(Buffer.byteLength(statusJson)));
      expect(run('read -r first; printf "%s" "$first"; wc -l | tr -d " " # コメント', '{\n}\n\n')).toBe('{2\n');
      expect(readFileSync(file, 'utf8')).toBe('{\n}\n\n');
    });

    it('ユーザー自身の statusLine が標準入力を読まずに終わっても、ファイルは書き終える', () => {
      expect(run('echo line', statusJson)).toBe('line\n');
      expect(readFileSync(file, 'utf8')).toBe(statusJson);
    });

    // TUI を止めると statusLine のコマンドも一緒に止まる。直に書いていたときは、空のファイルが残った（2.1.327 の互換性の確認で、控えが書けずに落ちた）
    it('書き終える前に止められても、前の中身が残る', async () => {
      writeFileSync(file, statusJson);
      // TUI の pty が閉じたときと同じく、プロセスのグループごと止める（シェルだけを止めると、cat が残って書き続ける）
      const child = spawn('/bin/sh', ['-c', statusLineCommand(null)], { env, stdio: ['pipe', 'ignore', 'ignore'], detached: true });
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.stdin.write('{"model":');
      // 一時のファイルが作られて（書き始めて）から止める
      await vi.waitFor(() => expect(readdirSync(dir)).toContain(`s1.json.${child.pid}`));
      process.kill(-child.pid!, 'SIGHUP');
      await exited;
      expect(readFileSync(file, 'utf8')).toBe(statusJson);
    });
  });

  it('コマンドでない statusLine・コマンドが空のもの・読めない設定は使わない', () => {
    writeSettings({ statusLine: { type: 'static', command: 'x' } });
    expect(userStatusLineCommand()).toBeNull();
    writeSettings({ statusLine: { type: 'command', command: '' } });
    expect(userStatusLineCommand()).toBeNull();
    writeSettings({});
    expect(userStatusLineCommand()).toBeNull();
    writeSettings('{壊れた');
    expect(userStatusLineCommand()).toBeNull();
  });

  it('Bash の前のフックとツールごとの許可のフックはいつも、ブラウザの確認のフックは使うときだけ足す。質問の入力を書くフックは足さない', () => {
    const matchers = (s: Record<string, unknown>) => (s as { hooks: { PreToolUse: { matcher: string }[] } }).hooks.PreToolUse.map((h) => h.matcher);
    const tools = toolPermissionHooks().map((h) => h.matcher);
    expect(matchers(ownSettings(null))).toEqual(['Bash', ...tools]);
    expect(matchers(ownSettings(null, true))).toEqual(['Bash', '^(mcp__tanacode-browser__navigate|mcp__tanacode-browser__handle_dialog|mcp__tanacode-browser__evaluate|mcp__tanacode-browser__upload_file)$', ...tools]);
    expect(written(sessionSettings(true)).hooks.PreToolUse).toHaveLength(2 + tools.length);
  });

  it('書くだけのフック（許可の確認の入力・Claude Code の知らせ・ターンの終わり）は、いつも足す。どれも、セッションごとのファイルに書くだけ', () => {
    type Entry = { matcher?: string; hooks: { type: string; command: string; timeout: number }[] };
    const hooks = ownSettings(null).hooks as Record<string, Entry[]>;
    expect(Object.keys(hooks)).toEqual(['PreToolUse', 'PermissionRequest', 'Notification', 'Stop']);
    expect(hooks.PermissionRequest).toEqual([{ matcher: '*', hooks: [{ type: 'command', command: PERMISSION_FILE_COMMAND, timeout: 10 }] }]);
    expect(hooks.Notification).toEqual([{ hooks: [{ type: 'command', command: NOTIFICATION_FILE_COMMAND, timeout: 10 }] }]);
    expect(hooks.Stop).toEqual([{ hooks: [{ type: 'command', command: IDLE_FILE_COMMAND, timeout: 10 }] }]);
    // ASK_FILE_ENV を含むので、チャットのフックの一覧に出ない
    for (const command of [PERMISSION_FILE_COMMAND, NOTIFICATION_FILE_COMMAND, IDLE_FILE_COMMAND]) expect(command).toContain(ASK_FILE_ENV);
    // MCP を足しても、許可の確認の入力を書くフックは 1 つだけ
    expect(written(sessionSettings(true)).hooks.PermissionRequest).toHaveLength(1);
  });

  it('書くだけのフックは、質問のファイル（<id>.ask.json）の名前から作った種類ごとのファイルに入力を書き、アプリのフックの印（suppressOutput）だけを出す', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tanacode-hook-run-'));
    try {
      const env = { ...process.env, [ASK_FILE_ENV]: join(dir, 's1.ask.json') };
      const cases = [
        [PERMISSION_FILE_COMMAND, 's1.permission.json'],
        [NOTIFICATION_FILE_COMMAND, 's1.notification.json'],
        [IDLE_FILE_COMMAND, 's1.idle.json'],
      ] as const;
      for (const [command, name] of cases) {
        const input = JSON.stringify({ hook: name });
        expect(execFileSync('/bin/sh', ['-c', command], { env, input, encoding: 'utf8' })).toBe('{"suppressOutput":true}\n');
        expect(readFileSync(join(dir, name), 'utf8')).toBe(input);
      }
      // 一時のファイルは残さない
      expect(readdirSync(dir).sort()).toEqual(cases.map(([, name]) => name).sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // statusLine と同じく、書きかけで止められても空のファイルを残さない
  it('書くだけのフックが、書き終える前に止められても、前の中身が残る', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tanacode-hook-kill-'));
    try {
      const file = join(dir, 's1.permission.json');
      writeFileSync(file, '{"tool_name":"Bash"}');
      const env = { ...process.env, [ASK_FILE_ENV]: join(dir, 's1.ask.json') };
      const child = spawn('/bin/sh', ['-c', PERMISSION_FILE_COMMAND], { env, stdio: ['pipe', 'ignore', 'ignore'], detached: true });
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.stdin.write('{"tool_name":');
      await vi.waitFor(() => expect(readdirSync(dir)).toContain(`s1.permission.json.${child.pid}`));
      process.kill(-child.pid!, 'SIGHUP');
      await exited;
      expect(readFileSync(file, 'utf8')).toBe('{"tool_name":"Bash"}');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('人のターミナルに打つ前の確認のフックは、ターミナルを打つツールごと足すときだけ足す', () => {
    const gate = (s: Record<string, unknown>) =>
      (s as { hooks: { PreToolUse: { matcher: string; hooks: { command: string; timeout: number }[] }[] } }).hooks.PreToolUse.filter((h) => h.matcher === `^${TERMINAL_GATED_TOOL}$`);
    expect(gate(ownSettings(null))).toEqual([]);
    expect(gate(ownSettings(null, false, null, false, true))).toEqual([{ matcher: `^${TERMINAL_GATED_TOOL}$`, hooks: [{ type: 'command', command: TERMINAL_GATE_COMMAND, timeout: 10 }] }]);
    expect(gate(written(sessionSettings(false, null, false, true)))).toHaveLength(1);
  });

  it('TANACODE.md を渡すフック（会話の始まり・再開・/clear・圧縮のあと）は、instructions のときだけ足す。チェックリストの圧縮のあとのフックより前', () => {
    expect(Object.keys(ownSettings(null).hooks as object)).not.toContain('SessionStart');
    const only = ownSettings(null, false, null, false, false, true).hooks as Record<string, { matcher?: string; hooks: { command: string; timeout?: number }[] }[]>;
    expect(only.SessionStart).toEqual([{ matcher: 'startup|resume|clear|compact', hooks: [{ type: 'command', command: INSTRUCTIONS_HOOK_COMMAND, timeout: 10 }] }]);
    // チャットのフックの一覧に出さない目印と、起動する Claude Code の環境変数で渡す実行ファイル・スクリプト
    expect(INSTRUCTIONS_HOOK_COMMAND).toBe('TANACODE_INSTRUCTIONS_HOOK=1 ELECTRON_RUN_AS_NODE=1 "$TANACODE_INSTRUCTIONS_COMMAND" "$TANACODE_INSTRUCTIONS_SCRIPT"');
    const both = ownSettings(null, false, null, true, false, true).hooks as Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
    expect(both.SessionStart.map((h) => h.matcher)).toEqual(['startup|resume|clear|compact', 'compact']);
    expect(both.SessionStart[1].hooks[0].command).toContain('--hook');
    expect(written(sessionSettings(false, null, false, false, true)).hooks.SessionStart).toHaveLength(1);
  });

  it('チェックリストを使い続けさせるフック（人の発言・ターンの終わり・圧縮のあと）は、チェックリストを使うときだけ足す', () => {
    expect(Object.keys(ownSettings(null).hooks as object)).not.toContain('UserPromptSubmit');
    const hooks = ownSettings(null, false, null, true).hooks as Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
    expect(Object.keys(hooks)).toEqual(['PreToolUse', 'PermissionRequest', 'Notification', 'UserPromptSubmit', 'Stop', 'SessionStart', 'PreCompact', 'PostToolUse']);
    expect(hooks.SessionStart[0].matcher).toBe('compact');
    // 自動の最適化圧縮: Claude Code の自動の圧縮の前に、アプリに聞く。ツールのあとは、止めるファイルを見るだけ（アプリには聞かない）
    expect(hooks.PreCompact[0].matcher).toBe('auto');
    expect(hooks.PreCompact[0].hooks[0].command).toContain('--hook');
    expect(hooks.PostToolUse[0].matcher).toBe('*');
    expect(hooks.PostToolUse[0].hooks[0].command).toBe(AUTO_COMPACT_STOP_COMMAND);
    expect(AUTO_COMPACT_STOP_COMMAND).not.toContain('--hook');
    expect(AUTO_COMPACT_STOP_COMMAND).toContain('TANACODE_ASK_FILE');
    // ターンの終わりは、書くだけのフックのあとに、チェックリストのフック
    expect(hooks.Stop.map((h) => h.hooks[0].command)).toEqual([IDLE_FILE_COMMAND, expect.stringContaining('--hook')]);
    expect(written(sessionSettings(false, null, true)).hooks.Stop).toHaveLength(2);
  });

  it('プロファイルの設定のフォルダで起動するときだけ、~/.claude の指示ファイルを読ませない設定を足す', () => {
    expect(ownSettings(null)).not.toHaveProperty('claudeMdExcludes');
    expect(written(sessionSettings())).not.toHaveProperty('claudeMdExcludes');
    const excludes = [join(home, '.claude', 'CLAUDE.md'), join(home, '.claude', 'rules', '**')];
    const dir = join(home, '.claude-work');
    expect(ownSettings(null, false, dir).claudeMdExcludes).toEqual(excludes);
    expect(written(sessionSettings(false, dir)).claudeMdExcludes).toEqual(excludes);
  });

  it('描き方（tui）は決めない（画面を読まないので、ユーザーの設定のままにする）。登録した設定ファイルの tui はそのまま', () => {
    expect(ownSettings(null)).not.toHaveProperty('tui');
    expect(written(sessionSettings(true, join(home, '.claude-work'), true, true))).not.toHaveProperty('tui');
    expect(mergeSettings({ tui: 'default' }, ownSettings(null)).tui).toBe('default');
  });
});

describe('StatusLineWatcher', () => {
  let dir: string;
  let watcher: StatusLineWatcher | null = null;
  let infos: { sessionId: string; info: StatusLineInfo }[];
  let permissions: { sessionId: string; request: unknown; at: number }[];

  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), 'tanacode-statusline-')), 'statusline');
    infos = [];
    watcher = new StatusLineWatcher(
      dir,
      (sessionId, info) => infos.push({ sessionId, info }),
      (sessionId, request, at) => permissions.push({ sessionId, request, at }),
    );
    permissions = [];
  });

  afterEach(() => {
    watcher?.close();
    rmSync(join(dir, '..'), { recursive: true, force: true });
  });

  // 見張りを始め、変更が届くようになるまで待つ。macOS の fs.watch（FSEvents）は、始めた直後の変更を取りこぼすことがあるので、
  // 関係の無いセッションのファイル（probe.json。読んでも壊れていて知らせない）を書き直しながら、見張りが気づくのを待つ
  async function live(w: StatusLineWatcher) {
    await w.start();
    const timers = (w as unknown as { timers: Map<string, unknown> }).timers;
    for (let wrote = 0, end = Date.now() + 10_000; !timers.has('probe') && Date.now() < end; ) {
      if (Date.now() - wrote >= 50) {
        writeFileSync(join(dir, 'probe.json'), '{');
        wrote = Date.now();
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(timers.has('probe')).toBe(true);
  }

  it('セッションごとのファイルの場所', () => {
    expect(watcher!.fileFor('s1')).toBe(join(dir, 's1.json'));
    expect(watcher!.askFileFor('s1')).toBe(join(dir, 's1.ask.json'));
  });

  it('statusLine のファイルが書かれたら、少し待ってから読んで知らせる。続けて書かれたら最後の 1 回だけ読む', async () => {
    await live(watcher!);
    writeFileSync(watcher!.fileFor('s1'), '{"version":"0.0.1"}');
    writeFileSync(watcher!.fileFor('s1'), statusJson);
    await expect.poll(() => infos.length).toBe(1);
    expect(infos[0]).toMatchObject({ sessionId: 's1', info: { version: VERIFIED_CLAUDE_CODE_VERSION, model: { id: JSON.parse(statusJson).model.id } } });
    expect(infos[0].info.updatedAt).toBeGreaterThan(Date.now() - 5000);
    // 関係の無いファイル（.json でないもの）は読まない
    writeFileSync(join(dir, 'notes.txt'), 'x');
    writeFileSync(join(dir, 's1'), 'x');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(infos).toHaveLength(1);
  });

  // 本物の statusLine と書くだけのフックのコマンドは、一時のファイルに書いてから mv で置き換える。置き換えに気づき、一時のファイルは読まない
  it('statusLine と許可の確認のフックのコマンドが書いたファイルを読む（一時のファイルから mv で置き換える）', async () => {
    await live(watcher!);
    const request = { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'mkdir out' } };
    const env = { ...process.env, [STATUS_FILE_ENV]: watcher!.fileFor('s1'), [ASK_FILE_ENV]: watcher!.askFileFor('s1') };
    execFileSync('/bin/sh', ['-c', statusLineCommand(null)], { env, input: statusJson });
    execFileSync('/bin/sh', ['-c', PERMISSION_FILE_COMMAND], { env, input: JSON.stringify(request) });
    await expect.poll(() => infos.length).toBe(1);
    await expect.poll(() => permissions.length).toBe(1);
    expect(infos[0]).toMatchObject({ sessionId: 's1', info: { version: VERIFIED_CLAUDE_CODE_VERSION } });
    expect(permissions[0]).toMatchObject({ sessionId: 's1', request });
  });

  it('前のバージョンのフックが書いた AskUserQuestion の入力のファイル（<id>.ask.json）は、statusLine として読まない', async () => {
    await live(watcher!);
    writeFileSync(watcher!.askFileFor('s1'), JSON.stringify({ tool_input: { questions: [] } }));
    writeFileSync(watcher!.fileFor('s1'), statusJson);
    await expect.poll(() => infos.length).toBe(1);
    expect(infos.map((i) => i.sessionId)).toEqual(['s1']);
  });

  it('許可の確認のフックが書いた入力を読み、書かれた時刻と一緒に渡す。書きかけ（壊れた JSON）は渡さない', async () => {
    await live(watcher!);
    expect(watcher!.permissionFileFor('s1')).toBe(join(dir, 's1.permission.json'));
    writeFileSync(watcher!.permissionFileFor('s1'), '{"tool_name":');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(permissions).toEqual([]);
    const request = { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'mkdir out' } };
    const before = Date.now();
    writeFileSync(watcher!.permissionFileFor('s1'), JSON.stringify(request));
    await expect.poll(() => permissions.length).toBe(1);
    expect(permissions[0]).toMatchObject({ sessionId: 's1', request });
    // 時刻は、読んだ時刻ではなく、ファイルが書かれた時刻
    expect(permissions[0].at).toBeGreaterThan(before - 2000);
    expect(permissions[0].at).toBeLessThanOrEqual(Date.now());
    // statusLine のファイルとしては読まない
    expect(infos).toEqual([]);
  });

  it('ターンの終わりのフック（Stop）が書いた入力を読み、ターンの終わりと一緒に渡す', async () => {
    const idles: { sessionId: string; input: unknown }[] = [];
    watcher!.close();
    watcher = new StatusLineWatcher(
      dir,
      () => {},
      () => {},
      (sessionId, input) => idles.push({ sessionId, input }),
    );
    await live(watcher);
    writeFileSync(join(dir, 's1.idle.json'), JSON.stringify({ hook_event_name: 'Stop', permission_mode: 'acceptEdits' }));
    await expect.poll(() => idles.length).toBe(1);
    expect(idles[0]).toEqual({ sessionId: 's1', input: { hook_event_name: 'Stop', permission_mode: 'acceptEdits' } });
  });

  it('書くだけのフックのファイルが続けて書かれたら、読むのは最後の 1 回だけ', async () => {
    // 見張りの知らせは本物のまま、待ち時間（setTimeout）だけを進める
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await live(watcher!);
      const timers = (watcher as unknown as { timers: Map<string, unknown> }).timers;
      const until = async (done: () => boolean) => {
        for (const end = Date.now() + 3000; !done() && Date.now() < end; ) await new Promise((resolve) => setImmediate(resolve));
      };
      writeFileSync(watcher!.permissionFileFor('s1'), permissionJson);
      await until(() => timers.has('s1.permission.json'));
      const first = timers.get('s1.permission.json');
      writeFileSync(watcher!.permissionFileFor('s1'), permissionJson);
      await until(() => timers.get('s1.permission.json') !== first);
      expect(timers.get('s1.permission.json')).not.toBe(first);
      vi.advanceTimersByTime(50);
      await until(() => permissions.length > 0);
      await new Promise((resolve) => setImmediate(resolve));
      await until(() => permissions.length > 1);
      expect(permissions).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('見張りの知らせのあとにファイルが消えていたら、何も渡さない', async () => {
    await live(watcher!);
    writeFileSync(watcher!.permissionFileFor('gone'), permissionJson);
    writeFileSync(watcher!.fileFor('gone'), statusJson);
    rmSync(watcher!.permissionFileFor('gone'));
    rmSync(watcher!.fileFor('gone'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(permissions).toEqual([]);
    expect(infos).toEqual([]);
  });

  it('peek は知らせずに今のファイルを読み、時刻はファイルが書かれた時刻。read は読んで知らせる。無ければどちらも null', async () => {
    mkdirSync(dir, { recursive: true });
    expect(await watcher!.peek('s1')).toBeNull();
    expect(await watcher!.read('s1')).toBeNull();
    writeFileSync(watcher!.fileFor('s1'), statusJson);
    const written = new Date('2026-10-01T00:00:00Z');
    utimesSync(watcher!.fileFor('s1'), written, written);
    const peeked = await watcher!.peek('s1');
    expect(peeked?.version).toBe(VERIFIED_CLAUDE_CODE_VERSION);
    expect(peeked?.updatedAt).toBe(written.getTime());
    expect(infos).toEqual([]);
    const read = await watcher!.read('s1');
    expect(read?.version).toBe(VERIFIED_CLAUDE_CODE_VERSION);
    expect(infos).toHaveLength(1);
    // 壊れたものは null で、知らせない
    writeFileSync(watcher!.fileFor('s2'), '{');
    expect(await watcher!.read('s2')).toBeNull();
    expect(await watcher!.peek('s2')).toBeNull();
    expect(infos).toHaveLength(1);
  });

  it('閉じたら、待っている読み込みもやめる', async () => {
    await live(watcher!);
    writeFileSync(watcher!.fileFor('s1'), statusJson);
    await expect.poll(() => (watcher as unknown as { timers: Map<string, unknown> }).timers.has('s1')).toBe(true);
    watcher!.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(infos).toEqual([]);
    // 始める前に閉じても落ちない
    new StatusLineWatcher(dir, () => {}).close();
  });

  it('書くだけのフックの受け手を渡さなくても、そのファイルを読んで落ちない', async () => {
    const plain = new StatusLineWatcher(dir, (sessionId, info) => infos.push({ sessionId, info }));
    await live(plain);
    writeFileSync(plain.permissionFileFor('s1'), permissionJson);
    writeFileSync(join(dir, 's1.idle.json'), '{}');
    writeFileSync(plain.fileFor('s1'), statusJson);
    await expect.poll(() => infos.length).toBe(1);
    plain.close();
  });
});
