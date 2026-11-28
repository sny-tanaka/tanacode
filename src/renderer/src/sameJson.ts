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
