import { mkdtempSync, readFileSync, rmSync, writeFileSync, lstatSync, readlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentPrompt, callKey, journalResults, workflowRunOf, WorkflowRunner, type AgentOutcome, type AgentRequest, type RunOptions } from '../src/main/workflow-runner/runner';
import { parseScript, ScriptError } from '../src/main/workflow-runner/script';
import { parseDefinition, structuredAgentOverride } from '../src/main/workflow-runner/agent-definition';
import { mkdirSync } from 'node:fs';

// tanacode のワークフロー（run_workflow）の実行。スクリプトの読み込み・agent() ごとのセッションの起動（偽物）・記録・再開

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tanacode-workflow-runner-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const META = "export const meta = { name: 'demo', description: 'Demo run', phases: [{ title: 'Find' }, { title: 'Check', detail: 'verify' }] }\n";

type Fake = { requests: AgentRequest[]; cancelled: string[]; live: number; peak: number };

// answer: リクエストへの結果。delay: 終わるまでの時間（並列数の上限を見る）
function spawner(fake: Fake, answer: (r: AgentRequest) => AgentOutcome, delay = 5): RunOptions['spawn'] {
  return async (request) => {
    fake.requests.push(request);
    const sessionId = `session-${fake.requests.length}`;
    const transcript = join(root, `${sessionId}.jsonl`);
    writeFileSync(transcript, '{"type":"user"}\n');
    fake.live++;
    fake.peak = Math.max(fake.peak, fake.live);
    let cancel = () => {};
    const done = new Promise<AgentOutcome>((resolve) => {
      const timer = setTimeout(() => {
        fake.live--;
        resolve(answer(request));
      }, delay);
      cancel = () => {
        clearTimeout(timer);
        fake.live--;
        fake.cancelled.push(sessionId);
        resolve({ failed: true, reason: 'stopped' });
      };
    });
    return { sessionId, transcript, done, cancel };
  };
}

function runner(source: string, answer: (r: AgentRequest) => AgentOutcome, extra: Partial<RunOptions> = {}): { run: WorkflowRunner; fake: Fake; dir: string } {
  const fake: Fake = { requests: [], cancelled: [], live: 0, peak: 0 };
  const dir = join(root, 'subagents', 'workflows', 'wf_1');
  const run = new WorkflowRunner({
    runId: 'wf_1',
    source,
    scriptPath: join(root, 'script.js'),
    args: undefined,
    transcriptDir: dir,
    recordFile: join(root, 'workflows', 'wf_1.json'),
    userRequest: '/plan-issue 42',
    concurrency: 2,
    spawn: spawner(fake, answer),
    resolveWorkflow: () => null,
    readScript: (path) => readFileSync(path, 'utf8'),
    resumeJournal: null,
    onChange: () => {},
    ...extra,
  });
  return { run, fake, dir };
}

const lines = (file: string) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);

describe('スクリプトの読み込み', () => {
  it('meta を取り出し、本体から外す。値だけでない meta・無い meta は断る', () => {
    const parsed = parseScript(`${META}const x = await agent('hi')\nreturn x`);
    expect(parsed.meta).toEqual({ name: 'demo', description: 'Demo run', phases: [{ title: 'Find' }, { title: 'Check', detail: 'verify' }] });
    expect(parsed.body).not.toContain('export const meta');
    expect(parsed.body).toContain("await agent('hi')");
    // 文字列の中の } で終わりを見誤らない
    expect(parseScript("export const meta = { name: 'a}b', description: '{x' }\nreturn 1").meta.name).toBe('a}b');
    expect(() => parseScript("const n = 'x'\nexport const meta = { name: n, description: 'd' }")).toThrow(ScriptError);
    expect(() => parseScript('return 1')).toThrow('export const meta');
    expect(() => parseScript("export const meta = { name: 'a' }")).toThrow('name` and `description');
  });
});

describe('実行', () => {
  it('agent() ごとにセッションを起動し、結果を返す。schema があれば検証済みの値、なければ文。依頼と仕事はハーネスの前置きで包む', async () => {
    const { run, fake } = runner(
      `${META}phase('Find')\nconst a = await agent('find bugs', { label: 'finder', schema: { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] }, agentType: 'implementer', effort: 'low' })\nconst b = await agent('summarize')\nreturn { a, b }`,
      (r) => ({ failed: false, value: r.schema ? { n: 3 } : 'done' }),
    );
    run.start();
    const view = await run.finished();
    expect(view.status).toBe('completed');
    expect(view.result).toEqual({ a: { n: 3 }, b: 'done' });
    expect(fake.requests[0]).toMatchObject({ task: 'find bugs', label: 'finder', phase: 'Find', agentType: 'implementer', effort: 'low', worktree: false });
    expect(fake.requests[0].prompt).toContain('[Workflow harness — user request]');
    expect(fake.requests[0].prompt).toContain('  /plan-issue 42');
    expect(fake.requests[0].prompt).toContain('[Workflow harness — computed task]');
    expect(fake.requests[0].prompt).toContain('  find bugs');
    expect(fake.requests[0].prompt).toContain('StructuredOutput');
    expect(fake.requests[1].prompt).not.toContain('StructuredOutput');
    expect(view.agents.map((a) => [a.label, a.phase, a.state])).toEqual([
      ['finder', 'Find', 'done'],
      ['summarize', 'Find', 'done'],
    ]);
  });

  it('失敗したエージェントは null。parallel・pipeline は失敗した要素を null にする。同時に動かすのは上限まで', async () => {
    const { run, fake } = runner(
      `${META}const r = await parallel([1,2,3,4,5].map(i => () => agent('job ' + i)))\nconst p = await pipeline([1,2], (x) => agent('stage ' + x), (y) => { if (y === 'stage 2') throw new Error('x'); return y + '!' })\nreturn { r, p }`,
      (r) => (r.task === 'job 3' ? { failed: true, reason: 'api error' } : { failed: false, value: r.task }),
    );
    run.start();
    const view = await run.finished();
    expect(view.result).toEqual({ r: ['job 1', 'job 2', null, 'job 4', 'job 5'], p: ['stage 1!', null] });
    expect(fake.peak).toBe(2);
    expect(view.agents.find((a) => a.label === 'job 3')?.state).toBe('failed');
  });

  it('Date.now()・Math.random()・new Date() は使えない。ふつうの組み込みは使える', async () => {
    for (const expr of ['Date.now()', 'Math.random()', 'new Date()']) {
      const { run } = runner(`${META}return ${expr}`, () => ({ failed: false, value: null }));
      run.start();
      const view = await run.finished();
      expect(view.status).toBe('failed');
      expect(view.error).toContain('not available in workflow scripts');
    }
    const { run } = runner(`${META}return [JSON.stringify({a:1}), Math.max(1,2), new Date(0).toISOString()]`, () => ({ failed: false, value: null }));
    run.start();
    expect((await run.finished()).result).toEqual(['{"a":1}', 2, '1970-01-01T00:00:00.000Z']);
  });

  it('記録: journal に started・result を、エージェントごとに meta とセッションの会話ログへのリンクを、終わったら完了の記録を書く', async () => {
    const { run, dir } = runner(`${META}log('hello')\nreturn await agent('one', { label: 'L', phase: 'Check' })`, () => ({ failed: false, value: 'ok' }));
    run.start();
    await run.finished();
    const journal = lines(join(dir, 'journal.jsonl'));
    expect(journal.map((e) => e.type)).toEqual(['launched', 'started', 'result']);
    expect(journal[1]).toMatchObject({ label: 'L', phase: 'Check', key: callKey('one', { label: 'L', phase: 'Check' }) });
    expect(journal[2]).toMatchObject({ result: 'ok', agentId: journal[1].agentId });
    const agentId = String(journal[1].agentId);
    expect(JSON.parse(readFileSync(join(dir, `agent-${agentId}.meta.json`), 'utf8'))).toMatchObject({ description: 'L', workflowPhase: 'Check', inWorkflowRun: true });
    expect(lstatSync(join(dir, `agent-${agentId}.jsonl`)).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(dir, `agent-${agentId}.jsonl`))).toBe(join(root, 'session-1.jsonl'));
    const record = JSON.parse(readFileSync(join(root, 'workflows', 'wf_1.json'), 'utf8')) as Record<string, unknown>;
    expect(record).toMatchObject({ runId: 'wf_1', status: 'completed', result: 'ok', workflowName: 'demo', logs: ['hello'], agentCount: 1 });
  });

  it('再開: 変わっていない呼び出しの先頭は前の結果を返し、最初に違った呼び出しからあとは動かす。前に失敗した呼び出しも動かす', async () => {
    const first = runner(`${META}const a = await agent('a')\nconst b = await agent('b')\nconst c = await agent('c')\nreturn [a, b, c]`, (r) =>
      r.task === 'b' ? { failed: true, reason: 'x' } : { failed: false, value: `${r.task}1` },
    );
    first.run.start();
    expect((await first.run.finished()).result).toEqual(['a1', null, 'c1']);
    const journal = readFileSync(join(first.dir, 'journal.jsonl'), 'utf8');
    expect(journalResults(journal).get(callKey('a', {}))).toEqual(['a1']);
    // 2 回目: a は前の結果、b は前に失敗したので動かす。b から食い違ったので、c も動かす
    const second = runner(`${META}const a = await agent('a')\nconst b = await agent('b')\nconst c = await agent('c')\nreturn [a, b, c]`, (r) => ({ failed: false, value: `${r.task}2` }), { resumeJournal: journal });
    second.run.start();
    const view = await second.run.finished();
    expect(view.result).toEqual(['a1', 'b2', 'c2']);
    expect(second.fake.requests.map((r) => r.task)).toEqual(['b', 'c']);
    expect(view.agents.map((a) => a.state)).toEqual(['cached', 'done', 'done']);
  });

  it('止める: 動いているエージェントを止め、実行は killed になる', async () => {
    const { run, fake } = runner(`${META}return await parallel([() => agent('slow 1'), () => agent('slow 2')])`, () => ({ failed: false, value: 1 }), {
      spawn: undefined,
    });
    // 終わらないエージェント
    const never: RunOptions['spawn'] = async (request) => {
      fake.requests.push(request);
      let cancel = () => {};
      const done = new Promise<AgentOutcome>((resolve) => {
        cancel = () => resolve({ failed: true, reason: 'stopped' });
      });
      return { sessionId: `s${fake.requests.length}`, transcript: null, done, cancel };
    };
    (run as unknown as { options: RunOptions }).options.spawn = never;
    run.start();
    await new Promise((r) => setTimeout(r, 10));
    run.stop();
    const view = await run.finished();
    // parallel は失敗を null にするので本体は終わるが、止めた実行は killed
    expect(view.status).toBe('killed');
    expect(view.agents.every((a) => a.state === 'stopped')).toBe(true);
    expect(fake.requests).toHaveLength(2);
  });

  it('workflow(): 名前でスクリプトを探して中で動かす。中のエージェントの phase は「▸ 名前」。入れ子は 1 段まで', async () => {
    const child = join(root, 'child.js');
    writeFileSync(child, "export const meta = { name: 'child-flow', description: 'c' }\nreturn await agent('inner ' + args.x)");
    const { run } = runner(`${META}return await workflow('child-flow', { x: 7 })`, (r) => ({ failed: false, value: r.task }), {
      resolveWorkflow: (name) => (name === 'child-flow' ? child : null),
    });
    run.start();
    const view = await run.finished();
    expect(view.result).toBe('inner 7');
    expect(view.agents[0].phase).toBe('▸ child-flow');
    const bad = runner(`${META}return await workflow('nope')`, () => ({ failed: false, value: 1 }));
    bad.run.start();
    expect((await bad.run.finished()).error).toContain('Unknown workflow: nope');
  });

  it('schema の根が object でなければ、その agent() で失敗する', async () => {
    const { run } = runner(`${META}return await agent('x', { schema: { type: 'string' } })`, () => ({ failed: false, value: 1 }));
    run.start();
    expect((await run.finished()).error).toContain("{type: 'object'");
  });

  it('ユーザーの依頼が無ければ、依頼の前置きを付けない', () => {
    expect(agentPrompt('t', null, false)).not.toContain('user request');
    expect(agentPrompt('line1\nline2', 'req', true)).toContain('  line1\n  line2');
  });
});

describe('エージェント定義の上書き（schema のときの StructuredOutput）', () => {
  it('tools の一覧がある定義は、StructuredOutput を足した同じ名前の定義にする。一覧が無い・もう入っている・見つからない定義は上書きしない', () => {
    const project = join(root, 'project-agents');
    const profile = join(root, 'profile-agents');
    mkdirSync(project, { recursive: true });
    mkdirSync(profile, { recursive: true });
    writeFileSync(join(project, 'impl.md'), '---\nname: implementer\ndescription: "writes code"\nmodel: sonnet\neffort: medium\ntools: Read, Edit, Bash\n---\n\nYou implement.\n');
    writeFileSync(join(profile, 'implementer.md'), '---\nname: implementer\ndescription: other\ntools: Read\n---\nOther.');
    writeFileSync(join(profile, 'free.md'), '---\nname: free\ndescription: no list\n---\nAnything.');
    writeFileSync(join(profile, 'has.md'), '---\nname: has\ndescription: d\ntools: [Read, StructuredOutput]\n---\nx');
    // プロジェクトの定義が先
    expect(structuredAgentOverride('implementer', [project, profile])).toEqual({
      implementer: { description: 'writes code', prompt: 'You implement.', model: 'sonnet', effort: 'medium', tools: ['Read', 'Edit', 'Bash', 'StructuredOutput'] },
    });
    expect(structuredAgentOverride('free', [project, profile])).toBeNull();
    expect(structuredAgentOverride('has', [project, profile])).toBeNull();
    expect(structuredAgentOverride('Explore', [project, profile])).toBeNull();
    expect(parseDefinition('no frontmatter')).toBeNull();
  });
});

describe('実行の細かいところ', () => {
  it('args は値のまま。JSON の文字列は読んで渡し、読めない文字列はそのまま。budget は目安なし', async () => {
    for (const [args, expected] of [
      ['{"x":1}', { x: 1 }],
      ['not json', 'not json'],
      [{ y: 2 }, { y: 2 }],
    ] as const) {
      const { run } = runner(`${META}return [args, budget.total, budget.spent(), budget.remaining()]`, () => ({ failed: false, value: null }), { args });
      run.start();
      expect((await run.finished()).result).toEqual([expected, null, 0, Infinity]);
    }
  });

  it('セッションを起動できなかった agent() は null。止めたあとの agent() は失敗する', async () => {
    const { run } = runner(`${META}return await agent('x')`, () => ({ failed: false, value: 1 }), {
      spawn: async () => {
        throw new Error('no room');
      },
    });
    run.start();
    const view = await run.finished();
    expect(view.result).toBeNull();
    expect(view.agents[0].state).toBe('failed');
    // 並列数の上限で待っている間に止めた agent() は、起動せずに stopped
    const waiting = runner(`${META}return await parallel([() => agent('a'), () => agent('b'), () => agent('c')])`, () => ({ failed: false, value: 1 }), { concurrency: 1 });
    waiting.run.start();
    await new Promise((r) => setTimeout(r, 1));
    waiting.run.stop();
    const stopped = await waiting.run.finished();
    expect(stopped.status).toBe('killed');
    expect(stopped.agents.filter((a) => a.state === 'stopped').length).toBeGreaterThan(0);
    expect(waiting.fake.requests.length).toBeLessThan(3);
  });

  it('meta の中のコメント・エスケープした引用符は読み飛ばす。閉じていない meta・文字列、本体の構文の誤りは断る', async () => {
    expect(parseScript("export const meta = { // a } b\n name: 'x', /* } */ description: 'it\\'s' }\nreturn 1").meta).toMatchObject({ name: 'x', description: "it's" });
    expect(() => parseScript("export const meta = { name: 'x', description: 'd'")).toThrow('not closed');
    expect(() => parseScript("export const meta = { name: 'x, description: 'd' }")).toThrow(ScriptError);
    expect(() => parseScript('export const meta = { name: 1, // x')).toThrow('not closed');
    expect(() => parseScript('export const meta = { name: 1, /* x')).toThrow('not closed');
    const { run } = runner(`${META}return (`, () => ({ failed: false, value: 1 }));
    run.start();
    expect((await run.finished()).error).toContain('syntax error');
  });

  it('記録を書けなくても、実行は続ける', async () => {
    const blocker = join(root, 'blocker');
    writeFileSync(blocker, 'x');
    const { run } = runner(`${META}return await agent('x')`, () => ({ failed: false, value: 1 }), { transcriptDir: join(blocker, 'dir'), recordFile: join(blocker, 'r.json') });
    expect(() => run.start()).toThrow();
    const ok = runner(`${META}return await agent('x')`, () => ({ failed: false, value: 1 }), { recordFile: join(blocker, 'r.json') });
    ok.run.start();
    expect((await ok.run.finished()).result).toBe(1);
  });

  it('画面に出す形: killed は stopped、前の結果を使ったエージェントは done', () => {
    const view = {
      runId: 'wf_1', name: 'n', description: 'd', status: 'killed' as const, phases: [{ title: 'A', detail: 'x' }, { title: 'B' }],
      agents: [{ agentId: 'a', sessionId: null, label: 'L', phase: 'A', state: 'cached' as const, startSeq: 0, endSeq: 1 }],
      logs: [], startedAt: 10, endedAt: 25, result: null, error: null, transcriptDir: '/t', scriptPath: '/s',
    };
    expect(workflowRunOf(view)).toMatchObject({ status: 'stopped', durationMs: 15, phases: [{ title: 'A', detail: 'x' }, { title: 'B', detail: null }], agents: [{ label: 'L', state: 'done' }] });
    expect(workflowRunOf({ ...view, status: 'running', endedAt: null }).durationMs).toBeNull();
  });

  it('定義を探すとき、名前の違う・頭書きの無いファイルは飛ばす', () => {
    const dir = join(root, 'agents-mixed');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'a.md'), 'plain text');
    writeFileSync(join(dir, 'b.md'), '---\nname: other\ntools: Read\n---\nx');
    writeFileSync(join(dir, 'c.md'), '---\nname: target\ntools: Read\ndisallowedTools: Write\n---\nbody');
    expect(structuredAgentOverride('target', [join(root, 'missing'), dir])).toEqual({ target: { description: 'target', prompt: 'body', tools: ['Read', 'StructuredOutput'], disallowedTools: ['Write'] } });
  });
});

describe('スクリプトの書き間違い', () => {
  const errorOf = async (body: string, extra: Partial<RunOptions> = {}) => {
    const { run } = runner(`${META}${body}`, (r) => ({ failed: false, value: r.task, toolsUsed: ['Bash'] }), extra);
    run.start();
    return (await run.finished()).error;
  };

  it('parallel・pipeline・agent・schema の渡し方の誤りは、実行の失敗として返す', async () => {
    expect(await errorOf('return await parallel(1)')).toContain('parallel() takes an array');
    expect(await errorOf('return await pipeline(1)')).toContain('pipeline() takes an array');
    expect(await errorOf('return await parallel(new Array(5000).fill(1))')).toContain('at most 4096');
    expect(await errorOf('return await pipeline(new Array(5000).fill(1))')).toContain('at most 4096');
    expect(await errorOf("return await agent('  ')")).toContain('needs a prompt');
    expect(await errorOf('return await agent(3)')).toContain('needs a prompt');
    expect(await errorOf("return await agent('x', { schema: { type: 'object', properties: {}, required: 'a' } })")).toContain('required must be an array');
    expect(await errorOf("return await agent('x', { schema: { type: 'object', properties: { a: {} }, required: ['a', 'b'] } })")).toContain('do not exist: b');
    expect(await errorOf('throw new Error("boom")')).toBe('boom');
  });

  it('parallel の関数でない要素はそのまま返す。pipeline の関数でない段は、その要素を null にする', async () => {
    const { run } = runner(`${META}return [await parallel([1, () => agent('a')]), await pipeline([1], 2)]`, (r) => ({ failed: false, value: r.task, toolsUsed: ['Bash'] }));
    run.start();
    expect((await run.finished()).result).toEqual([[1, 'a'], [null]]);
  });

  it('workflow() は scriptPath でも選べる。中の phase() は外の phase を変えず、中からの workflow() は断る', async () => {
    const child = join(root, 'child2.js');
    writeFileSync(child, "export const meta = { name: 'c2', description: 'c' }\nphase('inner')\nconst r = await agent('in')\ntry { await workflow('x') } catch (e) { return r + ':' + e.message }");
    const { run, dir } = runner(`${META}phase('Outer')\nconst r = await workflow({ scriptPath: ${JSON.stringify(child)} })\nconst after = await agent('after')\nreturn [r, after]`, (r) => ({ failed: false, value: r.task, toolsUsed: ['Bash'] }));
    run.start();
    const view = await run.finished();
    expect(view.result).toEqual(['in:workflow() can be nested only one level deep.', 'after']);
    expect(view.agents.map((a) => a.phase)).toEqual(['▸ c2', 'Outer']);
    // 使ったツールも記録に書く
    expect(lines(join(dir, 'journal.jsonl')).find((e) => e.type === 'result')).toMatchObject({ toolsUsed: ['Bash'] });
    expect(await errorOf('return await workflow(42)')).toContain('Unknown workflow: 42');
  });

  it('始める前の finished() は投げる。終わったあとの stop() は何もしない。止めたあとの agent() は失敗する', async () => {
    const { run } = runner(`${META}return 1`, () => ({ failed: false, value: 1 }));
    expect(() => run.finished()).toThrow('not started');
    run.start();
    await run.finished();
    run.stop();
    expect(run.snapshot().status).toBe('completed');
    const late = runner(`${META}await parallel([() => agent('a')])\nreturn await agent('b')`, () => ({ failed: false, value: 1 }));
    const never: RunOptions['spawn'] = async () => {
      let cancel = () => {};
      const done = new Promise<AgentOutcome>((resolve) => {
        cancel = () => resolve({ failed: true, reason: 'stopped' });
      });
      return { sessionId: 's', transcript: null, done, cancel };
    };
    (late.run as unknown as { options: RunOptions }).options.spawn = never;
    late.run.start();
    await new Promise((r) => setTimeout(r, 5));
    late.run.stop();
    const view = await late.run.finished();
    expect(view.status).toBe('killed');
    expect(view.error).toBe('Workflow aborted');
  });
});

describe('読み取りの細かいところ', () => {
  it('meta: = のあとが {} でなければ断る。phases の形の違う要素は除き、whenToUse・model は残す', () => {
    expect(() => parseScript('export const meta = 1')).toThrow('object literal');
    expect(parseScript("export const meta = { name: 'a', description: 'b', whenToUse: 'w', phases: [{ title: 'P', model: 'haiku' }, 3, { detail: 'no title' }] }").meta).toEqual({
      name: 'a',
      description: 'b',
      whenToUse: 'w',
      phases: [{ title: 'P', model: 'haiku' }],
    });
  });

  it('エラーの文: message の無いもの・文字列は、そのまま文字にする', async () => {
    const { messageOf } = await import('../src/main/workflow-runner/script');
    expect(messageOf('plain')).toBe('plain');
    expect(messageOf({ code: 1 })).toBe('[object Object]');
    expect(messageOf(null)).toBe('null');
    expect(messageOf(new Error('e'))).toBe('e');
  });

  it('定義の頭書き: key: value でない行は読み飛ばし、空の tools の一覧は無いものとして扱う', () => {
    expect(parseDefinition('---\nname: a\n  indented\n# note\ntools:\n---\nbody')).toEqual({ front: { name: 'a', tools: '' }, body: 'body' });
    const dir = join(root, 'agents-empty');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'a.md'), '---\nname: a\ntools: ,\n---\nx');
    expect(structuredAgentOverride('a', [dir])).toBeNull();
  });

  it('1 回の実行で起動できるエージェントの数には上限がある', async () => {
    const { run } = runner(`${META}for (let i = 0; i < 1001; i++) await agent('job ' + i)\nreturn 1`, () => ({ failed: false, value: 1 }), {
      spawn: async () => ({ sessionId: 's', transcript: null, done: Promise.resolve({ failed: false, value: 1 }), cancel: () => {} }),
    });
    run.start();
    expect((await run.finished()).error).toContain('at most 1000 agents');
  });
});

