/**
 * Dish cost from a recipe: ingredient lines plus supplements (sauces etc.) used by the dish.
 * Pure module: no React or AWS imports. Nothing is rounded here; only `formatCost` rounds, for display.
 *
 * A line that cannot be priced has `cost: null` and an `issue`. It is never dropped from the
 * result: the total then covers only the priced lines and `complete` is false.
 */
import { costOfAmount, formatMoney, unitCost, type IngredientLike } from "./inventory";
import { convertQuantity, unitType } from "./units";

export type CostIssueCode =
  | "missingIngredientLink"
  | "ingredientNotFound"
  | "missingPrice"
  | "missingPurchaseQuantity"
  | "missingPortion"
  | "legacyQuantity"
  | "missingYield"
  | "legacyYield"
  | "incompatibleUnits"
  | "cyclicSupplement"
  | "supplementNotFound"
  | "supplementIncomplete";

export type CostRecipe = {
  id: string;
  name: string;
  supplementRecipeIds?: string[];
  supplementAmounts?: Record<string, { quantity: number | string; unit: string }>;
  yield?: string;
  yieldQuantity?: number;
  yieldUnit?: string;
  lines: { ingredientId?: string; ingredientName: string; quantity: number | string; unit: string }[];
};
export type CostIngredient = IngredientLike & { id: string };

export type CostLine = {
  kind: "ingredient" | "supplement";
  name: string;
  quantity: number | string | undefined;
  unit: string;
  /** Unrounded cost of this line, or null when it cannot be priced. */
  cost: number | null;
  issue?: CostIssueCode;
  /** Breakdown of a supplement, when it could be computed. */
  supplement?: DishCost;
};
export type DishCost = {
  lines: CostLine[];
  /** Sum of the priced lines. Only a full cost when `complete` is true. */
  total: number;
  complete: boolean;
  /** Every problem found, including those inside supplements. */
  issues: { code: CostIssueCode; line: string }[];
  /** Selling price when it parsed. */
  sellingPrice: number | null;
  /** total / sellingPrice * 100. Only when complete and the selling price is above 0. */
  foodCostPercent: number | null;
  /** sellingPrice - total. Only when complete and the selling price parsed. */
  difference: number | null;
};

/** Strict numeric parse of a selling price ("12", "12.50"). Anything else is "no selling price". */
export function parseSellingPrice(value: string | number | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : null;
}

const isPortion = (q: unknown): q is number => typeof q === "number" && Number.isFinite(q) && q > 0;

function ingredientLine(line: CostRecipe["lines"][number], ingredients: CostIngredient[]): CostLine {
  const base = { kind: "ingredient" as const, name: line.ingredientName, quantity: line.quantity, unit: line.unit };
  const fail = (issue: CostIssueCode): CostLine => ({ ...base, cost: null, issue });
  if (!line.ingredientId) return fail("missingIngredientLink");
  const ingredient = ingredients.find((i) => i.id === line.ingredientId);
  if (!ingredient) return fail("ingredientNotFound");
  if (typeof line.quantity === "string" && line.quantity.trim() !== "") return fail("legacyQuantity");
  if (!isPortion(line.quantity)) return fail("missingPortion");
  if (ingredient.price == null || !Number.isFinite(ingredient.price)) return fail("missingPrice");
  if (!unitCost(ingredient)) return fail("missingPurchaseQuantity");
  const cost = costOfAmount(ingredient, { quantity: line.quantity, unit: line.unit });
  return cost == null ? fail("incompatibleUnits") : { ...base, cost };
}

function supplementLine(
  recipe: CostRecipe,
  id: string,
  recipes: CostRecipe[],
  ingredients: CostIngredient[],
  stack: string[],
): CostLine {
  const target = recipes.find((r) => r.id === id);
  const amount = recipe.supplementAmounts?.[id];
  const base = { kind: "supplement" as const, name: target?.name ?? id, quantity: amount?.quantity, unit: amount?.unit ?? "" };
  const fail = (issue: CostIssueCode, supplement?: DishCost): CostLine => ({ ...base, cost: null, issue, supplement });
  if (!target) return fail("supplementNotFound");
  if (stack.includes(id)) return fail("cyclicSupplement");
  if (typeof amount?.quantity === "string" && amount.quantity.trim() !== "") return fail("legacyQuantity");
  if (!amount || !isPortion(amount.quantity)) return fail("missingPortion");
  const inner = costRecipe(target, recipes, ingredients, [...stack, recipe.id]);
  const hasYield = isPortion(target.yieldQuantity) && !!target.yieldUnit && !!unitType(target.yieldUnit);
  if (!hasYield) return fail(target.yield?.trim() ? "legacyYield" : "missingYield", inner);
  const used = convertQuantity({ quantity: amount.quantity, unit: amount.unit }, target.yieldUnit as string);
  if (used == null) return fail("incompatibleUnits", inner);
  if (!inner.complete) return fail("supplementIncomplete", inner);
  return { ...base, cost: (used / (target.yieldQuantity as number)) * inner.total, supplement: inner };
}

function costRecipe(recipe: CostRecipe, recipes: CostRecipe[], ingredients: CostIngredient[], stack: string[]): DishCost {
  const lines: CostLine[] = [
    ...(recipe.supplementRecipeIds ?? []).map((id) => supplementLine(recipe, id, recipes, ingredients, stack)),
    ...recipe.lines.map((l) => ingredientLine(l, ingredients)),
  ];
  const issues: DishCost["issues"] = [];
  for (const l of lines) {
    if (l.issue) issues.push({ code: l.issue, line: l.name });
    // A supplement's own problems are reported on the dish too, so the reason is visible.
    if (l.supplement) issues.push(...l.supplement.issues.map((i) => ({ code: i.code, line: `${l.name}: ${i.line}` })));
  }
  const total = lines.reduce((sum, l) => sum + (l.cost ?? 0), 0);
  return { lines, total, complete: lines.every((l) => l.cost != null) && lines.length > 0, issues, sellingPrice: null, foodCostPercent: null, difference: null };
}

/** Costs a recipe. An empty recipe is incomplete (cost unknown, not zero). */
export function computeDishCost(
  recipe: CostRecipe,
  recipes: CostRecipe[],
  ingredients: CostIngredient[],
  sellingPrice?: string | number | null,
): DishCost {
  const result = costRecipe(recipe, recipes, ingredients, []);
  const price = parseSellingPrice(sellingPrice);
  if (price == null) return result;
  return {
    ...result,
    sellingPrice: price,
    foodCostPercent: result.complete && price > 0 ? (result.total / price) * 100 : null,
    difference: result.complete ? price - result.total : null,
  };
}

/** Currency for display (rounds to cents). Costs below 1 keep up to 4 decimals. */
export const formatCost = (value: number, lang: string) => formatMoney(value, lang, { precise: true });
