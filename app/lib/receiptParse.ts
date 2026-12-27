import { PURCHASE_CATEGORIES } from "./purchases";
export type ReceiptItem = {
  description: string;
  category: string;
  quantity: string;
  unitPrice: string;
  total: string;
};
export type ReceiptData = { date: string; store: string; items: ReceiptItem[] };
function num(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}
const round2 = (n: number) => Math.round(n * 100) / 100;
/**
 * Cleans what the model returned: a real YYYY-MM-DD date (or ""), known categories only,
 * plain money numbers, and no empty lines. A line without a total is derived from qty x price.
 */
export function sanitizeReceipt(raw: unknown): ReceiptData {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const dateText = typeof r.date === "string" ? r.date.trim() : "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateText) && !Number.isNaN(Date.parse(dateText)) ? dateText : "";
  const store = typeof r.store === "string" ? r.store.trim().slice(0, 80) : "";
  const list = Array.isArray(r.items) ? r.items : [];
  const items: ReceiptItem[] = [];
  for (const entry of list) {
    const i = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const description = typeof i.description === "string" ? i.description.trim().slice(0, 120) : "";
    if (!description) continue;
    const quantity = num(i.quantity) > 0 ? num(i.quantity) : 1;
    let unitPrice = num(i.unitPrice);
    let total = num(i.total);
    if (total <= 0 && unitPrice > 0) total = round2(quantity * unitPrice);
    if (unitPrice <= 0 && total > 0) unitPrice = round2(total / quantity);
    if (total <= 0) continue;
    const category = (PURCHASE_CATEGORIES as readonly string[]).includes(String(i.category)) ? String(i.category) : "other";
    items.push({
      description,
      category,
      quantity: String(quantity),
      unitPrice: unitPrice.toFixed(2),
      total: total.toFixed(2),
    });
  }
  return { date, store, items };
}
