import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

// npm test の始めと終わり。テストの worker が落ちたとき（SIGSEGV など）に、原因を読む手がかりを出す。
// - 始め: worker が印を書くフォルダを決める（test/worker-trace.ts が、いま流しているファイルとテストを書き、afterAll とプロセスの普通の終わりで消す）
// - 終わり: 残った印（＝途中で落ちた worker）ごとに、ファイル・テスト・その時点の様子を出す。macOS では、その pid のクラッシュレポート
//   （~/Library/Logs/DiagnosticReports/node-*.ips）から、落ちたスレッドのネイティブのスタックも出し、レポートを印のフォルダに写す
// 印が残るのは、afterAll も普通の終わりも通らなかった worker だけ。終わりの時点で pid が生きているかは見ない（落ちた pid が別のプロセスに
// 使い回されていると、落ちたものを見逃すため）。どの実行の印かは、書いた時刻が始めより後かで見分ける
// TANACODE_TEST_CRASH_DIR を決めると、そのフォルダに書いて消さない（CI。コアダンプも同じフォルダに出し、gdb でスタックを出して残す。ci.yml）。
// 前の実行の印は、始めに消す。決めていなければ使い捨てのフォルダにし、落ちた worker があったときだけ残す

declare module 'vitest' {
  export interface ProvidedContext {
    // worker が印を書くフォルダ
    workerTraceDir: string;
  }
}

type Mark = { pid: number; threadId: number; file: string | null; test: string | null; state: string; at: string };

const REPORTS = join(homedir(), 'Library', 'Logs', 'DiagnosticReports');
// 出すネイティブのスタックの深さ（落ちた所から。下のほうはイベントループなどで、手がかりにならない）
const FRAMES = 40;
// クラッシュレポートは、落ちてから数秒あとに書かれる。落ちた worker があるときだけ、全部のレポートが現れるまで待つ（全体での上限）
const REPORT_WAIT_MS = 15_000;
const REPORT_POLL_MS = 500;

export default function setup(project: TestProject): () => Promise<void> {
  const fixed = process.env.TANACODE_TEST_CRASH_DIR;
  const dir = fixed ?? mkdtempSync(join(tmpdir(), 'tanacode-vitest-workers-'));
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir).filter(isMark)) rmSync(join(dir, name), { force: true });
  project.provide('workerTraceDir', dir);
  const startedAt = Date.now();
  return async () => {
    const marks = readMarks(dir).filter((mark) => Date.parse(mark.at) >= startedAt);
    if (marks.length === 0) {
      if (!fixed) rmSync(dir, { recursive: true, force: true });
      return;
    }
    const reports = await waitForReports(
      marks.map((mark) => mark.pid),
      startedAt,
      dir,
    );
    const lines = [`テストの worker が途中で終わりました（${marks.length} 個）。印とクラッシュレポートは ${dir} に残しています`];
    for (const mark of marks) {
      lines.push(`- pid ${mark.pid}（thread ${mark.threadId}）: ${mark.file ?? '（ファイル不明）'}`);
      lines.push(`  テスト: ${mark.test ?? '（テストの前。読み込みの最中）'}・様子: ${mark.state}（${mark.at}）`);
      lines.push(...describeReport(reports.get(mark.pid)).map((line) => `  ${line}`));
    }
    console.warn(lines.join('\n'));
  };
}

const isMark = (name: string) => name.endsWith('.json');

function readMarks(dir: string): Mark[] {
  return readdirSync(dir)
    .filter(isMark)
    .flatMap((name) => {
      try {
        return [JSON.parse(readFileSync(join(dir, name), 'utf8')) as Mark];
      } catch {
        return [];
      }
    });
}

type IpsReport = {
  pid: number;
  exception?: { type?: string; signal?: string; subtype?: string };
  faultingThread?: number;
  threads?: { frames: { imageIndex: number; imageOffset: number; symbol?: string }[] }[];
  usedImages?: { name?: string }[];
};
type Found = { path: string; report: IpsReport };

// macOS のクラッシュレポートを、落ちた pid の分が揃うか、全体の上限まで待って集める（macOS 以外では探さない）
async function waitForReports(pids: number[], since: number, dir: string): Promise<Map<number, Found>> {
  const found = new Map<number, Found>();
  if (process.platform !== 'darwin') return found;
  const until = Date.now() + REPORT_WAIT_MS;
  for (;;) {
    findReports(new Set(pids.filter((pid) => !found.has(pid))), since, dir, found);
    if (pids.every((pid) => found.has(pid)) || Date.now() >= until) return found;
    await new Promise((resolve) => setTimeout(resolve, REPORT_POLL_MS));
  }
}

function findReports(pids: Set<number>, since: number, dir: string, found: Map<number, Found>): void {
  let names: string[];
  try {
    names = readdirSync(REPORTS).filter((name) => name.startsWith('node') && name.endsWith('.ips'));
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(REPORTS, name);
    try {
      // 始めより前のレポートは、同じ pid でも別のプロセスのもの
      if (statSync(path).mtimeMs < since) continue;
      const text = readFileSync(path, 'utf8');
      const report = JSON.parse(text.slice(text.indexOf('\n') + 1)) as IpsReport;
      if (!pids.has(report.pid)) continue;
      copyFileSync(path, join(dir, name));
      found.set(report.pid, { path, report });
    } catch {
      // 書きかけ・別の形のレポート・間で消えたレポートは飛ばす
    }
  }
}

// 落ちた理由と、落ちたスレッドのネイティブのスタック
function describeReport(found: Found | undefined): string[] {
  if (process.platform !== 'darwin') return ['ネイティブのスタック: macOS 以外では、コアダンプから読みます（CI は ci.yml の手順）'];
  if (!found) return ['ネイティブのスタック: この pid のクラッシュレポートが見つかりません'];
  const { path, report } = found;
  const frames = report.threads?.[report.faultingThread ?? 0]?.frames ?? [];
  return [
    `クラッシュレポート: ${path}`,
    `理由: ${report.exception?.type ?? '?'} ${report.exception?.signal ?? ''} ${report.exception?.subtype ?? ''}`,
    `落ちたスレッド（${report.faultingThread ?? '?'}）のスタック:`,
    ...frames.slice(0, FRAMES).map((frame) => `  ${report.usedImages?.[frame.imageIndex]?.name ?? '?'} ${frame.symbol ?? `+0x${frame.imageOffset.toString(16)}`}`),
  ];
}
