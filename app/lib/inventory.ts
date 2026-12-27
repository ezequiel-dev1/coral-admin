/** Stock status and unit cost for ingredients. Pure module: no React or AWS imports. */
import { compareQuantities, convertQuantity, type Quantity, type QuantityConversion } from "./units";

export type IngredientLike = {
  unitSize?: number | null;
  /** Purchase unit: kg | lt | units, or "" when unknown. */
  unitType?: string | null;
  /** Total price for `unitSize` of `unitType`. 0 is a valid price. */
  price?: number | null;
  stock?: Quantity | null;
  minimum?: Quantity | null;
  conversion?: QuantityConversion | null;
};

export type StockStatus = "ok" | "low" | "unconfigured" | "none";

/** Cost of one kg, lt or unit (the purchase unit). Null when price or purchase size is missing. */
export function unitCost(i: IngredientLike): { cost: number; unit: string } | null {
  if (i.price == null || i.unitSize == null || !i.unitType) return null;
  if (!(i.unitSize > 0) || !Number.isFinite(i.price)) return null;
  return { cost: i.price / i.unitSize, unit: i.unitType };
}

/** Cost of an arbitrary amount, e.g. 150 g. Unrounded. Null when no cost or incompatible units. */
export function costOfAmount(i: IngredientLike, amount: Quantity): number | null {
  const uc = unitCost(i);
  if (!uc) return null;
  const inPurchaseUnit = convertQuantity(amount, uc.unit, i.conversion);
  return inPurchaseUnit == null ? null : inPurchaseUnit * uc.cost;
}

/**
 * none: no minimum. unconfigured: minimum set but stock missing or units incompatible.
 * low: stock <= minimum (equality included). ok: stock above minimum.
 */
export function stockStatus(i: IngredientLike): StockStatus {
  if (i.minimum == null) return "none";
  if (i.stock == null) return "unconfigured";
  const cmp = compareQuantities(i.stock, i.minimum, i.conversion);
  if (cmp == null) return "unconfigured";
  return cmp <= 0 ? "low" : "ok";
}

/** Currency text with cents; per-unit costs below 1 keep up to 4 decimals. */
export function formatMoney(value: number, lang: string, { precise = false }: { precise?: boolean } = {}): string {
  const max = precise && Math.abs(value) < 1 ? 4 : 2;
  return value.toLocaleString(lang === "es-MX" ? "es-MX" : "en-US", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
    maximumFractionDigits: max,
  });
}
