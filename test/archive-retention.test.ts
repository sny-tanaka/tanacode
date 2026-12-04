import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ARCHIVE_RETENTION_DAYS, expiredArchives } from '@shared/archive-retention';
import { INIT_RESPONSE, ScriptedApp } from './helpers/scripted-claude';

// 古いアーカイブの片付け（shared/archive-retention・SessionManager.pruneArchived）

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 4);

describe('expiredArchives', () => {
  const rows = [
    { id: 'old', archived: true, updatedAt: NOW - 31 * DAY },
    { id: 'recent', archived: true, updatedAt: NOW - 29 * DAY },
    { id: 'active', archived: false, updatedAt: NOW - 100 * DAY },
  ];

  it('最後に動いてから日数を過ぎたアーカイブだけ。アーカイブしていないものは古くても消さない。既定は 30 日', () => {
    expect(DEFAULT_ARCHIVE_RETENTION_DAYS).toBe(30);
    expect(expiredArchives(rows, 30, NOW)).toEqual(['old']);
    expect(expiredArchives(rows, 7, NOW)).toEqual(['old', 'recent']);
  });

  it('0 日は「削除しない」', () => {
    expect(expiredArchives(rows, 0, NOW)).toEqual([]);
  });
});

describe('SessionManager の古いアーカイブの片付け', () => {
  let app: ScriptedApp | null = null;
  afterEach(() => {
    app?.dispose();
    app = null;
  });

  const SAVED_INIT = { commands: INIT_RESPONSE.commands, models: INIT_RESPONSE.models, remote_control_available: true };
  const record = (id: string, extra: object) => ({ id, claudeSessionId: id, cwd: '', title: null, titlePriority: 0, archived: false, createdAt: 1, updatedAt: NOW, ...extra });
  // 保存された記録（保存は少し遅れて書く）
  const saved = (id: string): Record<string, unknown> | undefined => {
    const file = join(app!.userData, 'sessions.json');
    if (!existsSync(file)) return undefined;
    return (JSON.parse(readFileSync(file, 'utf8')) as { sessions: Record<string, unknown>[] }).sessions.find((r) => r.id === id);
  };
  const OLD = '11111111-0000-4000-8000-000000000001';
  const RECENT = '22222222-0000-4000-8000-000000000002';
  const ACTIVE = '33333333-0000-4000-8000-000000000003';

  it('日数を過ぎたアーカイブを一覧から削除し、送受信の控えも消す。新しいアーカイブ・アーカイブしていないものは残し、アーカイブのコマンドの一覧の控えは捨てる', async () => {
    app = new ScriptedApp({
      records: [
        record(OLD, { archived: true, updatedAt: NOW - 40 * DAY, claudeInit: SAVED_INIT }),
        record(RECENT, { archived: true, updatedAt: NOW - 3 * DAY, claudeInit: SAVED_INIT }),
        record(ACTIVE, { updatedAt: NOW - 40 * DAY, claudeInit: SAVED_INIT }),
      ],
    });
    const logs = join(app.userData, 'stream-logs');
    mkdirSync(logs, { recursive: true });
    for (const name of [`${OLD}.log`, `${OLD}.log.1`, `${RECENT}.log`]) writeFileSync(join(logs, name), 'x');
    expect(await app.manager.pruneArchived(30, NOW)).toEqual([OLD]);
    expect(app.manager.list().map((s) => s.id).sort()).toEqual([RECENT, ACTIVE].sort());
    expect(existsSync(join(logs, `${OLD}.log`))).toBe(false);
    expect(existsSync(join(logs, `${OLD}.log.1`))).toBe(false);
    expect(existsSync(join(logs, `${RECENT}.log`))).toBe(true);
    // アーカイブには、コマンド・モデルの一覧の控えを持たない（戻して起動すれば取り直す）。動かすセッションには残す
    await app.waitFor('保存', () => saved(RECENT)?.claudeInit === null);
    expect(saved(OLD)).toBeUndefined();
    expect(saved(ACTIVE)?.claudeInit).toEqual(SAVED_INIT);
  });

  it('「削除しない」（0 日）では、どれも消さない', async () => {
    app = new ScriptedApp({ records: [record(OLD, { archived: true, updatedAt: NOW - 400 * DAY })] });
    expect(await app.manager.pruneArchived(0, NOW)).toEqual([]);
    expect(app.manager.list().map((s) => s.id)).toEqual([OLD]);
  });

  it('アーカイブすると、コマンド・モデルの一覧の控えを捨てる', async () => {
    app = new ScriptedApp();
    const { id } = app.create();
    await app.ready(id);
    await app.waitFor('一覧の控え', () => !!saved(id)?.claudeInit);
    await app.manager.archive(id);
    await app.waitFor('控えを捨てる', () => saved(id)?.claudeInit === null);
  });
});
