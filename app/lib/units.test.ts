import { describe, expect, it } from "vitest";
import { compareQuantities, convertQuantity, formatQuantity, parseQuantityInput, validateInventoryInput, toBase } from "./units";

describe("convertQuantity", () => {
  it("converts g<->kg and ml<->lt", () => {
    expect(convertQuantity({ quantity: 1500, unit: "g" }, "kg")).toBe(1.5);
    expect(convertQuantity({ quantity: 2, unit: "kg" }, "g")).toBe(2000);
    expect(convertQuantity({ quantity: 250, unit: "ml" }, "lt")).toBe(0.25);
    expect(convertQuantity({ quantity: 1, unit: "lt" }, "ml")).toBe(1000);
  });
  it("rejects weight vs volume without a conversion", () => {
    expect(convertQuantity({ quantity: 1, unit: "kg" }, "lt")).toBeNull();
    expect(convertQuantity({ quantity: 1, unit: "g" }, "units")).toBeNull();
    expect(convertQuantity({ quantity: 1, unit: "bogus" }, "g")).toBeNull();
  });
  it("needs a conversion for case, in both directions", () => {
    expect(convertQuantity({ quantity: 2, unit: "case" }, "units")).toBeNull();
    const c = { quantity: 1, unit: "case", equals: { quantity: 12, unit: "units" } };
    expect(convertQuantity({ quantity: 2, unit: "case" }, "units", c)).toBe(24);
    expect(convertQuantity({ quantity: 6, unit: "units" }, "case", c)).toBe(0.5);
  });
  it("crosses types with a conversion and chains one hop of same-type scaling", () => {
    const c = { quantity: 1, unit: "units", equals: { quantity: 200, unit: "g" } };
    expect(convertQuantity({ quantity: 3, unit: "units" }, "kg", c)).toBeCloseTo(0.6);
    expect(convertQuantity({ quantity: 1, unit: "kg" }, "units", c)).toBeCloseTo(5);
    expect(convertQuantity({ quantity: 1, unit: "lt" }, "units", c)).toBeNull();
  });
  it("ignores invalid conversions", () => {
    expect(convertQuantity({ quantity: 1, unit: "case" }, "units", { quantity: 0, unit: "case", equals: { quantity: 12, unit: "units" } })).toBeNull();
  });
});

describe("compare and base", () => {
  it("treats 1500 g and 1.5 kg as equal", () => {
    expect(compareQuantities({ quantity: 1500, unit: "g" }, { quantity: 1.5, unit: "kg" })).toBe(0);
    expect(compareQuantities({ quantity: 1499, unit: "g" }, { quantity: 1.5, unit: "kg" })).toBe(-1);
    expect(compareQuantities({ quantity: 1, unit: "kg" }, { quantity: 1, unit: "lt" })).toBeNull();
  });
  it("gives base units", () => {
    expect(toBase({ quantity: 2, unit: "kg" })).toBe(2000);
    expect(toBase({ quantity: 2, unit: "case" })).toBeNull();
  });
});

describe("parseQuantityInput", () => {
  it("accepts comma or dot and rounds to 3 decimals once", () => {
    expect(parseQuantityInput("1,5")).toBe(1.5);
    expect(parseQuantityInput("0.1234")).toBe(0.123);
    expect(parseQuantityInput("0")).toBe(0);
  });
  it("returns null for empty or invalid text", () => {
    expect(parseQuantityInput("")).toBeNull();
    expect(parseQuantityInput("abc")).toBeNull();
    expect(parseQuantityInput("-1")).toBeNull();
    expect(parseQuantityInput(".")).toBeNull();
  });
});

describe("formatQuantity", () => {
  it("picks a readable unit", () => {
    expect(formatQuantity({ quantity: 1500, unit: "g" })).toBe("1.5 kg");
    expect(formatQuantity({ quantity: 0.25, unit: "kg" })).toBe("250 g");
    expect(formatQuantity({ quantity: 0.5, unit: "lt" })).toBe("500 ml");
    expect(formatQuantity({ quantity: 12, unit: "units" })).toBe("12 units");
    expect(formatQuantity({ quantity: 0, unit: "kg" })).toBe("0 g");
  });
});

describe("validateInventoryInput", () => {
  const base = { unitType: "kg", unitSize: 1, price: 10, stock: null, minimum: null, conversion: null };
  it("accepts an empty and a valid input", () => {
    expect(validateInventoryInput(base)).toEqual({});
    expect(validateInventoryInput({ ...base, stock: { quantity: 0, unit: "g" }, minimum: { quantity: 2, unit: "kg" }, price: 0 })).toEqual({});
  });
  it("flags negatives, bad size and incompatible units", () => {
    const e = validateInventoryInput({ ...base, unitSize: 0, price: -1, stock: { quantity: -1, unit: "kg" }, minimum: { quantity: 1, unit: "lt" } });
    expect(e.unitSize).toBeDefined();
    expect(e.price).toBeDefined();
    expect(e.stock).toBeDefined();
    expect(e.minimum).toBe("menuIngredients.errors.unitIncompatible");
  });
  it("allows case only with a conversion", () => {
    const u = { ...base, unitType: "units", stock: { quantity: 2, unit: "case" } };
    expect(validateInventoryInput(u).stock).toBeDefined();
    expect(validateInventoryInput({ ...u, conversion: { quantity: 1, unit: "case", equals: { quantity: 12, unit: "units" } } })).toEqual({});
  });
  it("requires a purchase unit when stock is set", () => {
    expect(validateInventoryInput({ ...base, unitType: "", stock: { quantity: 1, unit: "kg" } }).stock).toBe("menuIngredients.errors.purchaseUnitRequired");
  });
});
