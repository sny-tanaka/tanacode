import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { threadId } from 'node:worker_threads';
import { afterAll, afterEach, beforeEach, expect, inject } from 'vitest';

// テストの worker（vitest の pool のプロセス）ごとに、いま流しているテストファイルとテストを、印のファイルに書いておく（npm test 用）。
// 正常に終われば消すので、worker が SIGSEGV などで落ちると印が残る。全体の終わりに test/worker-crash-setup.ts が、残った印から
// 「どのファイルの、どのテストの最中（または直後）に落ちたか」と、落ちたプロセスのネイティブのスタックを出す。
// 2026-12-07 に、test/main-profiles.test.ts の worker が SIGSEGV で落ちた（V8 の GC の中。再現せず原因は分からない）ための手がかり

const dir = inject('workerTraceDir');
const mark = join(dir, `${process.pid}-${threadId}.json`);

// 書いた時刻（見るためだけ）。テストが vi.useFakeTimers・vi.setSystemTime で Date を作り物にしていても、本当の時刻を書く
// （performance は既定では作り物にされない）
const wallClock = () => new Date(performance.timeOrigin + performance.now()).toISOString();

function write(test: string | null, state: 'loading' | 'running' | 'done'): void {
  const record = { pid: process.pid, threadId, file: expect.getState().testPath ?? null, test, state, at: wallClock() };
  writeFileSync(mark, JSON.stringify(record));
}

const clear = () => rmSync(mark, { force: true });

write(null, 'loading');
beforeEach((context) => write(context.task.fullName, 'running'));
afterEach((context) => write(context.task.fullName, 'done'));
afterAll(clear);
// afterAll まで進まずに終わったとき（読み込みで落ちたファイルなど）も、プロセスが普通に終われば消す
process.on('exit', clear);
