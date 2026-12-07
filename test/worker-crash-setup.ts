import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

// npm test の始めと終わり。テストの worker が落ちたとき（SIGSEGV など）に、原因を読む手がかりを出す。
// - 始め: worker が印を書くフォルダを決める（test/worker-trace.ts が、いま流しているファイルとテストを書き、正常に終われば消す）
// - 終わり: 残った印（＝途中で落ちた worker）ごとに、ファイル・テスト・その時点の様子を出す。macOS では、その pid のクラッシュレポート
//   （~/Library/Logs/DiagnosticReports/node-*.ips）から、落ちたスレッドのネイティブのスタックも出し、レポートを印のフォルダに写す
// TANACODE_TEST_CRASH_DIR を決めると、そのフォルダに書いて消さない（CI。コアダンプも同じフォルダに出し、gdb でスタックを出して残す。ci.yml）。
// 決めていなければ使い捨てのフォルダにし、落ちた worker があったときだけ残す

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
// クラッシュレポートは、落ちてから数秒あとに書かれる。落ちた worker があるときだけ、現れるまで待つ（上限）
const REPORT_WAIT_MS = 15_000;

export default function setup(project: TestProject): () => Promise<void> {
  const fixed = process.env.TANACODE_TEST_CRASH_DIR;
  const dir = fixed ?? mkdtempSync(join(tmpdir(), 'tanacode-vitest-workers-'));
  mkdirSync(dir, { recursive: true });
  project.provide('workerTraceDir', dir);
  const startedAt = Date.now();
  return async () => {
    const marks = readMarks(dir).filter((mark) => !alive(mark.pid));
    if (marks.length === 0) {
      if (!fixed) rmSync(dir, { recursive: true, force: true });
      return;
    }
    const lines = [`テストの worker が途中で終わりました（${marks.length} 個）。印とクラッシュレポートは ${dir} に残しています`];
    for (const mark of marks) {
      lines.push(`- pid ${mark.pid}（thread ${mark.threadId}）: ${mark.file ?? '（ファイル不明）'}`);
      lines.push(`  テスト: ${mark.test ?? '（テストの前。読み込みの最中）'}・様子: ${mark.state}（${mark.at}）`);
      lines.push(...(await crashReport(mark.pid, startedAt, dir)).map((line) => `  ${line}`));
    }
    console.warn(lines.join('\n'));
  };
}

function readMarks(dir: string): Mark[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      try {
        return [JSON.parse(readFileSync(join(dir, name), 'utf8')) as Mark];
      } catch {
        return [];
      }
    });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// macOS のクラッシュレポートから、落ちた理由と、落ちたスレッドのネイティブのスタックを読む（無ければ、その旨だけ）
async function crashReport(pid: number, since: number, dir: string): Promise<string[]> {
  if (process.platform !== 'darwin') return ['ネイティブのスタック: macOS 以外では、コアダンプから読みます（CI は ci.yml の手順）'];
  const until = Date.now() + REPORT_WAIT_MS;
  for (;;) {
    const found = findReport(pid, since, dir);
    if (found || Date.now() >= until) return found ?? ['ネイティブのスタック: この pid のクラッシュレポートが見つかりません'];
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

function findReport(pid: number, since: number, dir: string): string[] | null {
  let names: string[];
  try {
    names = readdirSync(REPORTS).filter((name) => name.startsWith('node') && name.endsWith('.ips'));
  } catch {
    return ['ネイティブのスタック: クラッシュレポートのフォルダを読めません'];
  }
  for (const name of names) {
    const path = join(REPORTS, name);
    if (statSync(path).mtimeMs < since) continue;
    try {
      const text = readFileSync(path, 'utf8');
      const report = JSON.parse(text.slice(text.indexOf('\n') + 1)) as IpsReport;
      if (report.pid !== pid) continue;
      copyFileSync(path, join(dir, name));
      return [`クラッシュレポート: ${path}`, `理由: ${report.exception?.type ?? '?'} ${report.exception?.signal ?? ''} ${report.exception?.subtype ?? ''}`, ...nativeStack(report)];
    } catch {
      // 書きかけ・別の形のレポートは飛ばす
    }
  }
  return null;
}

type IpsReport = {
  pid: number;
  exception?: { type?: string; signal?: string; subtype?: string };
  faultingThread?: number;
  threads?: { frames: { imageIndex: number; imageOffset: number; symbol?: string }[] }[];
  usedImages?: { name?: string }[];
};

function nativeStack(report: IpsReport): string[] {
  const frames = report.threads?.[report.faultingThread ?? 0]?.frames ?? [];
  return [
    `落ちたスレッド（${report.faultingThread ?? '?'}）のスタック:`,
    ...frames.slice(0, FRAMES).map((frame) => `  ${report.usedImages?.[frame.imageIndex]?.name ?? '?'} ${frame.symbol ?? `+0x${frame.imageOffset.toString(16)}`}`),
  ];
}
