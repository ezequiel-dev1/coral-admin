import { PURCHASE_CATEGORIES, toNumber } from "./purchases";
/** One item in the JSON view of the Add Purchase dialog. Numbers or numeric strings are accepted when parsing. */
export type PurchaseJsonItem = {
  description: string;
  category: string;
  quantity: string;
  unitPrice: string;
  total: string;
  notes: string;
};
export type PurchaseJson = { date: string; store: string; items: PurchaseJsonItem[] };
/** `date` and `store` are undefined when the JSON did not contain them, so the form keeps its current value. */
export type ParsedPurchaseJson = { date?: string; store?: string; items: PurchaseJsonItem[] };
export type ParseResult = { ok: true; data: ParsedPurchaseJson } | { ok: false; error: string };
const round2 = (n: number) => Math.round(n * 100) / 100;
/** Pretty-printed JSON for the dialog; amounts are written as numbers. */
export function purchaseToJsonText(value: PurchaseJson): string {
  return JSON.stringify(
    {
      date: value.date,
      store: value.store,
      items: value.items.map((i) => ({
        description: i.description,
        category: i.category,
        quantity: toNumber(i.quantity) || 1,
        unitPrice: toNumber(i.unitPrice),
        total: toNumber(i.total),
        notes: i.notes,
      })),
    },
    null,
    2,
  );
}
/**
 * Reads the JSON the user typed or pasted. Accepts an object {date, store, items} or a bare array of items.
 * Items without a description or a positive amount are skipped; a missing total or unit price is derived
 * from quantity x price; unknown categories become "other".
 */
export function parsePurchaseJson(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" };
  }
  const root = Array.isArray(raw) ? { items: raw } : raw;
  if (!root || typeof root !== "object") return { ok: false, error: "Expected an object with date, store and items" };
  const r = root as Record<string, unknown>;
  let date: string | undefined;
  if (r.date !== undefined && r.date !== null && r.date !== "") {
    const d = String(r.date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) {
      return { ok: false, error: "date must be YYYY-MM-DD" };
    }
    date = d;
  }
  const store = typeof r.store === "string" ? r.store.trim() : undefined;
  if (r.items !== undefined && !Array.isArray(r.items)) return { ok: false, error: "items must be a list" };
  const items: PurchaseJsonItem[] = [];
  for (const entry of (r.items as unknown[] | undefined) ?? []) {
    if (!entry || typeof entry !== "object") continue;
    const i = entry as Record<string, unknown>;
    const description = typeof i.description === "string" ? i.description.trim() : "";
    const quantity = toNumber(i.quantity as string | number) > 0 ? toNumber(i.quantity as string | number) : 1;
    let unitPrice = toNumber(i.unitPrice as string | number);
    let total = toNumber(i.total as string | number);
    if (total <= 0 && unitPrice > 0) total = round2(quantity * unitPrice);
    if (unitPrice <= 0 && total > 0) unitPrice = round2(total / quantity);
    if (!description || total <= 0) continue;
    const category = (PURCHASE_CATEGORIES as readonly string[]).includes(String(i.category)) ? String(i.category) : "other";
    items.push({
      description,
      category,
      quantity: String(quantity),
      unitPrice: unitPrice.toFixed(2),
      total: total.toFixed(2),
      notes: typeof i.notes === "string" ? i.notes.trim() : "",
    });
  }
  return { ok: true, data: { date, store, items } };
}

/** Prompt to paste into any AI chat together with the raw purchase data (receipt text, spreadsheet rows, an invoice). */
export function purchaseAiPrompt(): string {
  const example = purchaseToJsonText({
    date: "2026-12-26",
    store: "Desechables Don Timo",
    items: [
      { description: "PT TAPA 2 OZ", category: "disposables", quantity: "6", unitPrice: "18.00", total: "108.00", notes: "" },
      { description: "Tomate saladet", category: "ingredients", quantity: "2.5", unitPrice: "22.00", total: "55.00", notes: "per kg" },
    ],
  });
  return [
    "Convert the purchase data I give you into JSON for my restaurant expense tracker.",
    "",
    "Rules:",
    "- Reply with ONLY the JSON, no explanation and no code fences.",
    "- Use exactly this structure and these key names:",
    example,
    "- date: the purchase date as YYYY-MM-DD (use \"\" if unknown).",
    "- store: the merchant name.",
    "- items: one entry per purchased product line. Leave out subtotal, tax, tip, change and payment lines.",
    "- quantity: a number (decimals allowed, use 1 if not stated). unitPrice: price per unit as a number. total: the amount charged for that line as a number. Plain numbers only, no currency symbols or thousands separators.",
    `- category: one of ${PURCHASE_CATEGORIES.join(", ")}. ingredients = kitchen food, beverages = drinks, disposables = packaging and single-use items, cleaning = cleaning supplies, stationery = office and paper supplies, employees = staff groceries, other = anything else.`,
    "- notes: short extra detail, or \"\".",
    "- Do not invent items or amounts.",
    "",
    "Data:",
    "",
  ].join("\n");
}
