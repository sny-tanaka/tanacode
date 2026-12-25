import type { SnapshotSince } from '@shared/ipc';

// 画面から届いた limit の形を確かめる（違えば undefined。全部を返す）
export function chatLimit(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

// 画面から届いた since の形を確かめる（違えば undefined。全部を返す）
export function snapshotSince(value: unknown): SnapshotSince | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { seq, epoch } = value as Record<string, unknown>;
  return typeof seq === 'number' && Number.isSafeInteger(seq) && seq >= 0 && typeof epoch === 'string' && epoch.length <= 64 ? { seq, epoch } : undefined;
}
