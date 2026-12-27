import { describe, expect, it } from "vitest";
import { computeDishCost, formatCost, parseSellingPrice, type CostIngredient, type CostRecipe } from "./dishCost";

const shrimp: CostIngredient = { id: "shrimp", unitSize: 1, unitType: "kg", price: 300 };
const oil: CostIngredient = { id: "oil", unitSize: 2, unitType: "lt", price: 100 };
const tortilla: CostIngredient = { id: "tortilla", unitSize: 10, unitType: "units", price: 20 };
const ingredients = [shrimp, oil, tortilla];

const line = (ingredientId: string | undefined, quantity: number | string, unit: string) => ({ ingredientId, ingredientName: ingredientId ?? "free", quantity, unit });
const sauce: CostRecipe = { id: "sauce", name: "Sauce", lines: [line("oil", 500, "ml"), line("shrimp", 0.5, "kg")], yieldQuantity: 1, yieldUnit: "kg" };
const taco: CostRecipe = { id: "taco", name: "Taco", lines: [line("shrimp", 100, "g"), line("tortilla", 2, "units")] };

describe("computeDishCost", () => {
  it("costs a simple dish line by line", () => {
    const r = computeDishCost(taco, [taco], ingredients);
    expect(r.lines.map((l) => l.cost)).toEqual([30, 4]);
    expect(r.total).toBe(34);
    expect(r.complete).toBe(true);
    expect(r.issues).toEqual([]);
  });

  it("costs a supplement as used / yield * supplement cost", () => {
    // sauce: 0.5 lt oil at 50/lt = 25, plus 0.5 kg shrimp = 150, total 175 per 1 kg
    const dish: CostRecipe = { ...taco, supplementRecipeIds: ["sauce"], supplementAmounts: { sauce: { quantity: 200, unit: "g" } } };
    const r = computeDishCost(dish, [dish, sauce], ingredients);
    const s = r.lines.find((l) => l.kind === "supplement")!;
    expect(s.supplement?.total).toBe(175);
    expect(s.cost).toBeCloseTo(35, 9);
    expect(r.total).toBeCloseTo(69, 9);
    expect(r.complete).toBe(true);
  });

  it("changes the total when an ingredient price changes", () => {
    const before = computeDishCost(taco, [taco], ingredients).total;
    const after = computeDishCost(taco, [taco], [{ ...shrimp, price: 600 }, oil, tortilla]).total;
    expect(after - before).toBe(30);
  });

  it("accepts a zero price as valid", () => {
    const r = computeDishCost(taco, [taco], [{ ...shrimp, price: 0 }, oil, tortilla]);
    expect(r.complete).toBe(true);
    expect(r.lines[0].cost).toBe(0);
  });

  it("computes food cost % and difference only for a parsable price and complete cost", () => {
    const ok = computeDishCost(taco, [taco], ingredients, "68");
    expect(ok.foodCostPercent).toBe(50);
    expect(ok.difference).toBe(34);
    expect(computeDishCost(taco, [taco], ingredients, "abc").foodCostPercent).toBeNull();
    expect(computeDishCost(taco, [taco], ingredients, "12 pesos").sellingPrice).toBeNull();
    const zero = computeDishCost(taco, [taco], ingredients, "0");
    expect(zero.foodCostPercent).toBeNull();
    expect(zero.difference).toBe(-34);
    const incomplete = computeDishCost({ ...taco, lines: [line(undefined, 1, "g")] }, [], ingredients, "68");
    expect(incomplete.foodCostPercent).toBeNull();
    expect(incomplete.difference).toBeNull();
  });

  const only = (l: ReturnType<typeof line>, ings = ingredients) => {
    const r = computeDishCost({ id: "x", name: "X", lines: [l] }, [], ings);
    return { r, code: r.lines[0].issue };
  };

  it("flags each incomplete reason without dropping the line", () => {
    expect(only(line(undefined, 1, "g")).code).toBe("missingIngredientLink");
    expect(only(line("ghost", 1, "g")).code).toBe("ingredientNotFound");
    expect(only(line("shrimp", 1, "g"), [{ ...shrimp, price: null }]).code).toBe("missingPrice");
    expect(only(line("shrimp", 1, "g"), [{ ...shrimp, unitSize: null }]).code).toBe("missingPurchaseQuantity");
    expect(only(line("shrimp", 1, "g"), [{ ...shrimp, unitType: "" }]).code).toBe("missingPurchaseQuantity");
    expect(only(line("shrimp", 0, "g")).code).toBe("missingPortion");
    expect(only(line("shrimp", "" as unknown as number, "g")).code).toBe("missingPortion");
    expect(only(line("shrimp", "un poco", "g")).code).toBe("legacyQuantity");
    expect(only(line("shrimp", 1, "units")).code).toBe("incompatibleUnits");
    const { r } = only(line("shrimp", "un poco", "g"));
    expect(r.lines).toHaveLength(1);
    expect(r.complete).toBe(false);
    expect(r.issues).toEqual([{ code: "legacyQuantity", line: "shrimp" }]);
  });

  it("keeps the priced lines in the total but marks it incomplete", () => {
    const r = computeDishCost({ ...taco, lines: [...taco.lines, line("ghost", 1, "g")] }, [], ingredients);
    expect(r.total).toBe(34);
    expect(r.complete).toBe(false);
  });

  it("treats an empty recipe as incomplete", () => {
    expect(computeDishCost({ id: "e", name: "E", lines: [] }, [], ingredients).complete).toBe(false);
  });

  it("flags missing, legacy text and incompatible supplement yields", () => {
    const dishWith = (s: CostRecipe, used = { quantity: 200, unit: "g" }): CostRecipe => ({
      id: "d", name: "D", lines: [], supplementRecipeIds: [s.id], supplementAmounts: { [s.id]: used },
    });
    const noYield: CostRecipe = { ...sauce, yieldQuantity: undefined, yieldUnit: undefined };
    const legacy: CostRecipe = { ...noYield, yield: "1 litro aprox" };
    const a = dishWith(noYield);
    const b = dishWith(legacy);
    expect(computeDishCost(a, [a, noYield], ingredients).lines[0].issue).toBe("missingYield");
    expect(computeDishCost(b, [b, legacy], ingredients).lines[0].issue).toBe("legacyYield");
    const c = dishWith(sauce, { quantity: 2, unit: "units" });
    expect(computeDishCost(c, [c, sauce], ingredients).lines[0].issue).toBe("incompatibleUnits");
    const d = dishWith(sauce, { quantity: "algo" as unknown as number, unit: "g" });
    expect(computeDishCost(d, [d, sauce], ingredients).lines[0].issue).toBe("legacyQuantity");
  });

  it("flags a missing supplement link and an incomplete supplement", () => {
    const missing: CostRecipe = { id: "d", name: "D", lines: [], supplementRecipeIds: ["nope"], supplementAmounts: { nope: { quantity: 1, unit: "g" } } };
    expect(computeDishCost(missing, [missing], ingredients).lines[0].issue).toBe("supplementNotFound");
    const broken: CostRecipe = { ...sauce, lines: [line("ghost", 1, "g")] };
    const dish: CostRecipe = { id: "d", name: "D", lines: [], supplementRecipeIds: ["sauce"], supplementAmounts: { sauce: { quantity: 100, unit: "g" } } };
    const r = computeDishCost(dish, [dish, broken], ingredients);
    expect(r.lines[0].issue).toBe("supplementIncomplete");
    expect(r.complete).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain("ingredientNotFound");
  });

  it("detects cycles between supplements and self references", () => {
    const a: CostRecipe = { id: "a", name: "A", lines: [], yieldQuantity: 1, yieldUnit: "kg", supplementRecipeIds: ["b"], supplementAmounts: { b: { quantity: 1, unit: "kg" } } };
    const b: CostRecipe = { id: "b", name: "B", lines: [], yieldQuantity: 1, yieldUnit: "kg", supplementRecipeIds: ["a"], supplementAmounts: { a: { quantity: 1, unit: "kg" } } };
    const r = computeDishCost(a, [a, b], ingredients);
    expect(r.complete).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain("cyclicSupplement");
    const self: CostRecipe = { ...a, supplementRecipeIds: ["a"], supplementAmounts: { a: { quantity: 1, unit: "kg" } } };
    expect(computeDishCost(self, [self], ingredients).issues.map((i) => i.code)).toContain("cyclicSupplement");
  });

  it("does not round intermediates; only formatCost rounds", () => {
    const third: CostIngredient = { id: "t", unitSize: 3, unitType: "kg", price: 10 };
    const r = computeDishCost({ id: "x", name: "X", lines: [line("t", 1, "kg")] }, [], [third]);
    expect(r.total).toBe(10 / 3);
    expect(formatCost(r.total, "en-US")).toBe("MX$3.33");
    expect(formatCost(0.12345, "en-US")).toBe("MX$0.1235");
  });
});

describe("parseSellingPrice", () => {
  it("accepts plain numbers and rejects everything else", () => {
    expect(parseSellingPrice("12.50")).toBe(12.5);
    expect(parseSellingPrice(" 0 ")).toBe(0);
    expect(parseSellingPrice("$12")).toBeNull();
    expect(parseSellingPrice("1,5")).toBeNull();
    expect(parseSellingPrice("")).toBeNull();
    expect(parseSellingPrice(undefined)).toBeNull();
  });
});
