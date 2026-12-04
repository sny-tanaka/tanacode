import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { NewSessionOptions, SessionSummary } from '@shared/ipc';
import type { SessionState } from '@shared/session-tools';
import type { TurnResult } from '../session-manager';
import { structuredAgentOverride } from './agent-definition';
import { parseScript } from './script';
import { readJournal, WorkflowRunner, type AgentHandle, type AgentOutcome, type AgentRequest, type RunView } from './runner';

// run_workflow などのツールの裏。呼び出し元のセッションごとに、ワークフローの実行（WorkflowRunner）を持ち、agent() ごとの
// セッションを、呼び出し元の子として起動する（ワークフローの印 workflowRun を付ける。子を作れず、親に知らせない）。
// エージェントのセッションは、結果を受け取ったらアーカイブする（会話は残る。一覧から人が開いて読める）

// SessionsHost のうち、ここが使うもの
export type WorkflowHost = {
  list(): SessionSummary[];
  stateOf(id: string): SessionState | null;
  create(cwd: string, options: NewSessionOptions, parentId: string | null): string;
  createInWorktree(cwd: string, options: NewSessionOptions, parentId: string | null): Promise<string>;
  rename(id: string, title: string): void;
  submitWhenReady(id: string, text: string, timeoutMs: number, options?: { keep?: boolean }): Promise<void>;
  interrupt(id: string): boolean;
  transcriptOf(id: string): string | null;
  lastResult(id: string): TurnResult | null;
  currentModel(id: string): string | null;
  currentEffort(id: string): string | null;
  modeOf(id: string): import('@shared/screen').PermissionMode | null;
  conversation(id: string): Promise<import('@shared/chat').ChatEvent[]>;
};

export type WorkflowDeps = {
  host: WorkflowHost;
  archive: (id: string) => Promise<unknown>;
  // 実行が終わった（completed・failed・killed）。呼び出し元に知らせる
  finished: (caller: string, view: RunView) => void;
  // 進み具合が変わった（画面に出す）
  changed?: (caller: string, view: RunView) => void;
  // 同時に動かすエージェントの上限
  concurrency: () => number;
  // 最初の発言を送るまで待つ上限
  firstPromptTimeoutMs: number;
  // プロファイルの Claude Code の設定のフォルダ（エージェント定義を探す）
  claudeDir: string;
};

type Pending = { resolve: (outcome: AgentOutcome) => void; sawWork: boolean; schema: boolean };

export class WorkflowControl {
  // 実行の ID → 実行と、呼び出し元
  private readonly runs = new Map<string, { runner: WorkflowRunner; caller: string; view: RunView }>();
  // エージェントのセッション → 終わりを待っているもの
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly deps: WorkflowDeps) {}

  // 実行を始める。scriptPath か name（呼び出し元のフォルダの .claude/workflows と ~/.claude/workflows の meta.name）でスクリプトを選ぶ
  start(
    caller: SessionSummary,
    input: { script?: string; scriptPath?: string; name?: string; args?: unknown; resumeFromRunId?: string; userRequest: string | null; claudeDir: string },
  ): RunView {
    const sessionDir = this.sessionDir(caller);
    if (!sessionDir) throw new Error('The transcript of this session is not known yet. Try again after its first turn.');
    let runId: string;
    let source: string;
    let scriptPath: string;
    let resumeJournal: string | null = null;
    if (input.resumeFromRunId) {
      runId = input.resumeFromRunId;
      if (!/^wf_[a-z0-9-]{6,}$/.test(runId)) throw new Error(`Not a run ID: ${runId}`);
      if (this.runs.get(runId)?.view.status === 'running') throw new Error(`Run ${runId} is still running. Stop it with stop_workflow first.`);
      const record = readRecord(join(sessionDir, 'workflows', `${runId}.json`));
      if (!record) throw new Error(`No earlier run ${runId} of this session was found.`);
      resumeJournal = readJournal(join(sessionDir, 'subagents', 'workflows', runId));
      ({ source, scriptPath } = this.scriptOf(caller, input, sessionDir, record.scriptPath));
    } else {
      runId = `wf_${randomBytes(6).toString('hex').slice(0, 11)}`;
      ({ source, scriptPath } = this.scriptOf(caller, input, sessionDir, null));
    }
    const runner = new WorkflowRunner({
      runId,
      source,
      scriptPath,
      args: input.args,
      transcriptDir: join(sessionDir, 'subagents', 'workflows', runId),
      recordFile: join(sessionDir, 'workflows', `${runId}.json`),
      userRequest: input.userRequest,
      concurrency: Math.max(1, this.deps.concurrency()),
      spawn: (request) => this.spawn(caller, runId, request),
      resolveWorkflow: (name) => this.findByName(caller, name, input.claudeDir),
      readScript: (path) => readFileSync(path, 'utf8'),
      resumeJournal,
      onChange: (view) => {
        const entry = this.runs.get(runId);
        if (entry) entry.view = view;
        this.deps.changed?.(caller.id, view);
      },
    });
    runner.start();
    const entry = { runner, caller: caller.id, view: runner.snapshot() };
    this.runs.set(runId, entry);
    void runner.finished().then((view) => {
      entry.view = view;
      this.deps.finished(caller.id, view);
    });
    return entry.view;
  }

  get(callerId: string, runId: string): RunView | null {
    const entry = this.runs.get(runId);
    return entry && entry.caller === callerId ? entry.view : null;
  }

  list(callerId: string): RunView[] {
    return [...this.runs.values()].filter((e) => e.caller === callerId).map((e) => e.view);
  }

  stop(callerId: string, runId: string): boolean {
    const entry = this.runs.get(runId);
    if (!entry || entry.caller !== callerId) return false;
    entry.runner.stop();
    return true;
  }

  // 呼び出し元のセッションが終わった（アーカイブ・削除）。動いている実行を止める
  stopAllOf(callerId: string): void {
    for (const entry of this.runs.values()) if (entry.caller === callerId) entry.runner.stop();
  }

  // エージェントのセッションの状態が変わった。作業のあとに手が空いたら、ターンの結果を読んで返す
  stateChanged(id: string, state: SessionState | null): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    if (state === 'working') {
      pending.sawWork = true;
      return;
    }
    if (state === null || state === 'archived' || state === 'exited') {
      this.settle(id, { failed: true, reason: state === 'exited' ? 'The agent session exited before it finished.' : 'The agent session was removed.' });
      return;
    }
    // 質問・許可の確認・ブラウザでの操作待ちは、人が答えるまで待つ（エージェントのセッションを人が開いて答えられる）
    if (state !== 'idle' && state !== 'background') return;
    if (!pending.sawWork) return;
    const result = this.deps.host.lastResult(id);
    if (!result) return;
    if (result.interrupted) return this.settle(id, { failed: true, reason: 'The agent session was interrupted.' });
    if (result.error) return this.settle(id, { failed: true, reason: result.text ?? `The agent session failed (${result.subtype}).` });
    if (pending.schema) {
      if (result.structuredOutput === undefined || result.structuredOutput === null) return this.settle(id, { failed: true, reason: 'The agent session returned no structured output.' });
      return this.settle(id, { failed: false, value: result.structuredOutput });
    }
    this.settle(id, { failed: false, value: result.text ?? '' });
  }

  private settle(id: string, outcome: AgentOutcome): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    pending.resolve(outcome);
    // 結果を受け取ったら、エージェントのセッションを片付ける（会話は残る）
    void this.deps.archive(id).catch((error: unknown) => console.error('ワークフローのエージェントのセッションを片付けられませんでした', id, error));
  }

  private async spawn(caller: SessionSummary, runId: string, request: AgentRequest): Promise<AgentHandle> {
    const { host } = this.deps;
    const limit = host.modeOf(caller.id) ?? 'manual';
    const options: NewSessionOptions = {
      // モデル・エフォートは、agent() の指定 → エージェント定義（--agent。モデルを渡さなければ定義のもの）→ 呼び出し元の今の値
      model: request.model ?? (request.agentType ? null : host.currentModel(caller.id)),
      effort: request.effort ?? (request.agentType ? null : host.currentEffort(caller.id)),
      settingsFile: caller.settingsFile,
      mode: limit === 'plan' ? 'manual' : limit,
      // 人が外から操作しないので、Remote Control はつながない
      remoteControl: false,
      worktree: request.worktree,
      capMode: true,
      agent: request.agentType,
      jsonSchema: request.schema,
      // 定義に tools の一覧があると、--json-schema の StructuredOutput が外されるので、足した定義で上書きする
      agentsOverride: request.agentType && request.schema ? structuredAgentOverride(request.agentType, this.agentDirs(caller)) : null,
      workflowRun: runId,
    };
    // 呼び出し元と同じフォルダ（worktree のセッションなら、その worktree）で動かす。isolation: 'worktree' なら、元のリポジトリから新しい worktree を作る
    const id = request.worktree ? await host.createInWorktree(caller.worktree?.root ?? caller.cwd, options, caller.id) : host.create(caller.cwd, options, caller.id);
    host.rename(id, request.label);
    let resolve: (outcome: AgentOutcome) => void = () => {};
    const done = new Promise<AgentOutcome>((r) => {
      resolve = r;
    });
    this.pending.set(id, { resolve, sawWork: false, schema: !!request.schema });
    void host.submitWhenReady(id, request.prompt, this.deps.firstPromptTimeoutMs, { keep: true }).catch((error: unknown) => {
      this.settle(id, { failed: true, reason: `Could not send the task to the agent session: ${error instanceof Error ? error.message : String(error)}` });
    });
    return {
      sessionId: id,
      transcript: host.transcriptOf(id),
      done,
      cancel: () => {
        host.interrupt(id);
        this.settle(id, { failed: true, reason: 'Workflow aborted' });
      },
    };
  }

  // エージェント定義を探すフォルダ（プロジェクト → worktree の元のリポジトリ → プロファイル）
  private agentDirs(caller: SessionSummary): string[] {
    return [join(caller.cwd, '.claude', 'agents'), ...(caller.worktree ? [join(caller.worktree.root, '.claude', 'agents')] : []), join(this.deps.claudeDir, 'agents')];
  }

  // 呼び出し元の会話ログのフォルダ（<プロジェクトのログのフォルダ>/<会話の ID>）。Claude Code の Workflow と同じ置き場所
  private sessionDir(caller: SessionSummary): string | null {
    const transcript = this.deps.host.transcriptOf(caller.id);
    return transcript ? join(dirname(transcript), basename(transcript, '.jsonl')) : null;
  }

  private scriptOf(
    caller: SessionSummary,
    input: { script?: string; scriptPath?: string; name?: string; claudeDir: string },
    sessionDir: string,
    previousPath: string | null,
  ): { source: string; scriptPath: string } {
    if (input.script !== undefined) {
      // そのまま渡されたスクリプトは、あとで直して scriptPath で動かし直せるよう、セッションのフォルダに書いておく
      parseScript(input.script);
      const dir = join(sessionDir, 'workflows', 'scripts');
      mkdirSync(dir, { recursive: true });
      const path = join(dir, `${parseScript(input.script).meta.name.replace(/[^A-Za-z0-9_-]/g, '_')}-${randomBytes(3).toString('hex')}.js`);
      writeFileSync(path, input.script);
      return { source: input.script, scriptPath: path };
    }
    const path = input.scriptPath ?? (input.name ? this.findByName(caller, input.name, input.claudeDir) : null) ?? previousPath;
    if (!path) throw new Error(input.name ? `No workflow named "${input.name}" was found in .claude/workflows/ of this folder or in the Claude Code profile.` : 'Pass script, script_path or name.');
    if (!isAbsolute(path)) throw new Error('Pass script_path as an absolute path.');
    if (!existsSync(path)) throw new Error(`Script not found: ${path}`);
    return { source: readFileSync(path, 'utf8'), scriptPath: realpathSync(path) };
  }

  // meta.name がその名前のスクリプト（呼び出し元のフォルダ → worktree の元のリポジトリ → プロファイルの順）
  private findByName(caller: SessionSummary, name: string, claudeDir: string): string | null {
    const dirs = [join(caller.cwd, '.claude', 'workflows'), ...(caller.worktree ? [join(caller.worktree.root, '.claude', 'workflows')] : []), join(claudeDir, 'workflows')];
    for (const dir of dirs) {
      let files: string[];
      try {
        files = readdirSync(dir).filter((f) => f.endsWith('.js'));
      } catch {
        continue;
      }
      for (const file of files) {
        const path = join(dir, file);
        try {
          if (parseScript(readFileSync(path, 'utf8')).meta.name === name) return path;
        } catch {
          // 読めないスクリプトは飛ばす
        }
      }
    }
    return null;
  }
}

function readRecord(path: string): { scriptPath: string | null } | null {
  try {
    const record = JSON.parse(readFileSync(path, 'utf8')) as { scriptPath?: unknown };
    return { scriptPath: typeof record.scriptPath === 'string' ? record.scriptPath : null };
  } catch {
    return null;
  }
}
