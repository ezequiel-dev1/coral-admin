/** Low-stock and incomplete-setup lists. Pure module: no React or AWS imports. */
import { stockStatus, type IngredientLike } from "./inventory";

export type LowStockLists<T> = { low: T[]; incomplete: T[] };

/**
 * low: stock <= minimum (equality included). incomplete: minimum set but stock missing or units incompatible.
 * Manual availability is ignored on purpose. Each list is sorted by name.
 */
export function buildLowStockLists<T extends IngredientLike & { name: string }>(items: T[]): LowStockLists<T> {
  const low: T[] = [];
  const incomplete: T[] = [];
  for (const item of items) {
    const status = stockStatus(item);
    if (status === "low") low.push(item);
    else if (status === "unconfigured") incomplete.push(item);
  }
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  return { low: low.sort(byName), incomplete: incomplete.sort(byName) };
}
