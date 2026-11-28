// 読み直した値が、手元の値と中身で同じか（JSON にして比べる）。同じなら手元の値を残し、state を入れ替えない
// （新しいオブジェクトで入れ替えると、中身が同じでも、それを使う部品がすべて描き直される）
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

// prev と next が中身で同じなら prev、違えば next
export function keepIfSame<T>(prev: T, next: T): T {
  return sameJson(prev, next) ? prev : next;
}

// id を持つものの一覧。届くたびに全部が新しいオブジェクトになるので、中身が変わっていないものは前のオブジェクトを使い回し、
// 並びも中身も変わっていなければ前の配列をそのまま返す（変わっていない行・それを使う memo した部品を描き直さない）
export function stableList<T extends { id: string }>(prev: readonly T[] | null | undefined, next: T[]): T[] {
  if (!prev) return next;
  const byId = new Map(prev.map((item) => [item.id, item]));
  let changed = prev.length !== next.length;
  const out = next.map((item, i) => {
    const old = byId.get(item.id);
    const kept = old !== undefined && sameJson(old, item) ? old : item;
    if (kept !== prev[i]) changed = true;
    return kept;
  });
  return changed ? out : (prev as T[]);
}
