// アーカイブしたセッションを、自動で一覧から削除するまでの日数（最後に会話が動いた時刻 updatedAt から）。0 は削除しない。
// 既定は 30 日（Claude Code が会話ログを消す既定の日数 cleanupPeriodDays と同じ。それより古いアーカイブは、開いても中身が出ず、再開もできない）
export const ARCHIVE_RETENTION_DAYS = [7, 30, 90, 0] as const;
export const DEFAULT_ARCHIVE_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

// 自動で削除するアーカイブ（days 日より前に最後に動いたもの）
export function expiredArchives<T extends { id: string; archived: boolean; updatedAt: number }>(records: readonly T[], days: number, now: number): string[] {
  if (days <= 0) return [];
  return records.filter((r) => r.archived && now - r.updatedAt > days * DAY_MS).map((r) => r.id);
}
