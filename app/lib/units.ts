/**
 * Measurement units, conversion, display and validation for ingredient quantities.
 * Pure module: no React or AWS imports.
 *
 * A quantity is `{ quantity, unit }`. Every unit belongs to a measurement type. Math only
 * happens inside one type, after converting to a common unit. Crossing types (or using
 * "case") needs an explicit per-ingredient `QuantityConversion`; nothing is ever guessed.
 */

export type MeasurementType = "weight" | "volume" | "count";
export type Quantity = { quantity: number; unit: string };
/** "quantity unit equals equals.quantity equals.unit", e.g. 1 case = 12 units, or 1 units = 200 g. */
export type QuantityConversion = { quantity: number; unit: string; equals: Quantity };

/** `factor` is how many base units one unit holds. A null factor (case) has no intrinsic size. */
const UNIT_REGISTRY: Record<string, { type: MeasurementType; factor: number | null }> = {
  g: { type: "weight", factor: 1 },
  kg: { type: "weight", factor: 1000 },
  ml: { type: "volume", factor: 1 },
  lt: { type: "volume", factor: 1000 },
  units: { type: "count", factor: 1 },
  case: { type: "count", factor: null },
};

export const ALL_UNITS = Object.keys(UNIT_REGISTRY);
/** Tolerance for comparisons after conversion. */
export const EPS = 1e-9;

export function unitType(unit: string): MeasurementType | null {
  return UNIT_REGISTRY[unit]?.type ?? null;
}

export function unitsForType(type: MeasurementType): string[] {
  return ALL_UNITS.filter((u) => UNIT_REGISTRY[u].type === type);
}

/** Rounds to 3 decimals, the entry precision used across the app. */
export const roundInput = (n: number) => Math.round(n * 1000) / 1000;

/** Converts inside one measurement type with no conversion table. Null when impossible. */
function convertDirect(quantity: number, from: string, to: string): number | null {
  if (from === to) return quantity;
  const a = UNIT_REGISTRY[from];
  const b = UNIT_REGISTRY[to];
  if (!a || !b || a.type !== b.type || a.factor == null || b.factor == null) return null;
  return (quantity * a.factor) / b.factor;
}

/**
 * Converts a quantity to another unit. Uses the optional ingredient conversion for one hop
 * between the two sides it names. Returns null when the units are incompatible.
 */
export function convertQuantity(q: Quantity, toUnit: string, conversion?: QuantityConversion | null): number | null {
  const direct = convertDirect(q.quantity, q.unit, toUnit);
  if (direct != null) return direct;
  if (!conversion || !(conversion.quantity > 0) || !(conversion.equals.quantity > 0)) return null;
  const sides: [Quantity, Quantity][] = [
    [{ quantity: conversion.quantity, unit: conversion.unit }, conversion.equals],
    [conversion.equals, { quantity: conversion.quantity, unit: conversion.unit }],
  ];
  for (const [src, dst] of sides) {
    const inSrc = convertDirect(q.quantity, q.unit, src.unit);
    if (inSrc == null) continue;
    const inDst = (inSrc * dst.quantity) / src.quantity;
    const result = convertDirect(inDst, dst.unit, toUnit);
    if (result != null) return result;
  }
  return null;
}

/** Quantity in the type's base unit (g, ml, units). Null for case or unknown units. */
export function toBase(q: Quantity): number | null {
  const type = unitType(q.unit);
  if (!type) return null;
  return convertDirect(q.quantity, q.unit, unitsForType(type)[0]);
}

/** Compares a with b (in b's unit) using EPS. Null when they cannot be converted. */
export function compareQuantities(a: Quantity, b: Quantity, conversion?: QuantityConversion | null): -1 | 0 | 1 | null {
  const converted = convertQuantity(a, b.unit, conversion);
  if (converted == null) return null;
  const diff = converted - b.quantity;
  if (Math.abs(diff) <= EPS) return 0;
  return diff < 0 ? -1 : 1;
}

/** Parses typed text ("1,5", "0.25"): up to 3 decimals, rounded once. Null for empty or invalid. */
export function parseQuantityInput(text: string): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (!/^\d*\.?\d*$/.test(trimmed) || trimmed === "" || trimmed === ".") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? roundInput(n) : null;
}

/** Number text with trailing zeros trimmed, localized separators. */
function formatNumber(n: number, decimals: number, locale?: string): string {
  return Number(n.toFixed(decimals)).toLocaleString(locale ?? "en-US", { maximumFractionDigits: decimals });
}

/**
 * Display text in the most readable unit of the same type: >= 1000 g shows kg, < 1 kg shows g
 * (same for ml/lt). g/ml show at most 1 decimal, other units at most 3. Stored data is untouched.
 */
export function formatQuantity(q: Quantity, locale?: string): string {
  const type = unitType(q.unit);
  if (!type || type === "count") return `${formatNumber(q.quantity, 3, locale)} ${q.unit}`;
  const [small, large] = unitsForType(type);
  const base = convertDirect(q.quantity, q.unit, small) as number;
  if (Math.abs(base) >= 1000) return `${formatNumber(base / 1000, 3, locale)} ${large}`;
  return `${formatNumber(base, 1, locale)} ${small}`;
}

export type InventoryInput = {
  /** Ingredient purchase unit type (kg | lt | units) or "" when unknown. */
  unitType: string;
  unitSize: number | null;
  price: number | null;
  stock: Quantity | null;
  minimum: Quantity | null;
  conversion: QuantityConversion | null;
};
export type InventoryErrors = Partial<Record<"unitSize" | "price" | "stock" | "minimum" | "conversion", string>>;

const bad = (n: number | null | undefined) => n != null && !Number.isFinite(n);

/** Validates optional inventory fields. Values are i18n keys; empty object means valid. */
export function validateInventoryInput(input: InventoryInput): InventoryErrors {
  const errors: InventoryErrors = {};
  if (input.unitSize != null && (bad(input.unitSize) || !(input.unitSize > 0))) errors.unitSize = "menuIngredients.errors.unitSizePositive";
  if (input.price != null && (bad(input.price) || input.price < 0)) errors.price = "menuIngredients.errors.priceNegative";

  const c = input.conversion;
  if (c) {
    const known = unitType(c.unit) && unitType(c.equals.unit);
    if (!(c.quantity > 0) || !(c.equals.quantity > 0) || !known) errors.conversion = "menuIngredients.errors.conversionInvalid";
    else if (c.unit === c.equals.unit) errors.conversion = "menuIngredients.errors.conversionInvalid";
  }

  const purchaseUnit = input.unitType;
  for (const field of ["stock", "minimum"] as const) {
    const q = input[field];
    if (!q) continue;
    if (bad(q.quantity) || q.quantity < 0) errors[field] = "menuIngredients.errors.negative";
    else if (!unitType(q.unit)) errors[field] = "menuIngredients.errors.unitIncompatible";
    else if (!purchaseUnit) errors[field] = "menuIngredients.errors.purchaseUnitRequired";
    else if (convertQuantity(q, purchaseUnit, errors.conversion ? null : c) == null) errors[field] = "menuIngredients.errors.unitIncompatible";
  }
  return errors;
}
