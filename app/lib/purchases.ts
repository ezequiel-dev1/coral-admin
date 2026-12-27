/** Purchase line helpers. One DynamoDB item per purchased line (renglón). */
export const PURCHASE_CATEGORIES = [
  "ingredients",
  "beverages",
  "disposables",
  "cleaning",
  "stationery",
  "employees",
  "other",
] as const;
export type PurchaseCategory = (typeof PURCHASE_CATEGORIES)[number];

/** Parse a user-entered number; empty or invalid input is 0. */
export function toNumber(value: string | number | undefined | null): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const n = parseFloat(String(value ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** Line total = quantity x unit price, rounded to cents. */
export function computeLineTotal(quantity: string | number, unitPrice: string | number): number {
  return Math.round(toNumber(quantity) * toNumber(unitPrice) * 100) / 100;
}

/** Unit price implied by a paid total and a quantity (quantity 0 is treated as 1). */
export function impliedUnitPrice(total: string | number, quantity: string | number): number {
  const q = toNumber(quantity) || 1;
  return Math.round((toNumber(total) / q) * 100) / 100;
}

export function sumTotals(rows: { total: string }[]): number {
  return Math.round(rows.reduce((s, r) => s + toNumber(r.total), 0) * 100) / 100;
}
