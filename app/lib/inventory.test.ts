import { describe, expect, it } from "vitest";
import { costOfAmount, stockStatus, unitCost } from "./inventory";

const flour = { unitSize: 2, unitType: "kg", price: 240 };

describe("unitCost / costOfAmount", () => {
  it("2 kg for $240 is 120 per kg and 150 g costs 18", () => {
    expect(unitCost(flour)).toEqual({ cost: 120, unit: "kg" });
    expect(costOfAmount(flour, { quantity: 150, unit: "g" })).toBeCloseTo(18);
  });
  it("is null when price or size is missing, and valid for price 0", () => {
    expect(unitCost({ ...flour, price: null })).toBeNull();
    expect(unitCost({ ...flour, price: undefined })).toBeNull();
    expect(unitCost({ ...flour, unitSize: null })).toBeNull();
    expect(unitCost({ ...flour, unitType: "" })).toBeNull();
    expect(unitCost({ ...flour, price: 0 })).toEqual({ cost: 0, unit: "kg" });
    expect(costOfAmount({ ...flour, price: 0 }, { quantity: 1, unit: "kg" })).toBe(0);
  });
  it("returns null for incompatible units and uses a conversion when present", () => {
    expect(costOfAmount(flour, { quantity: 1, unit: "units" })).toBeNull();
    const egg = { unitSize: 30, unitType: "units", price: 90, conversion: { quantity: 1, unit: "units", equals: { quantity: 60, unit: "g" } } };
    expect(costOfAmount(egg, { quantity: 120, unit: "g" })).toBeCloseTo(6);
  });
  it("follows a price change", () => {
    expect(unitCost({ ...flour, price: 300 })?.cost).toBe(150);
  });
});

describe("stockStatus", () => {
  const kg = (quantity: number) => ({ quantity, unit: "kg" });
  it("is none without a minimum and unconfigured without stock", () => {
    expect(stockStatus({ stock: kg(1) })).toBe("none");
    expect(stockStatus({ minimum: kg(1) })).toBe("unconfigured");
    expect(stockStatus({ minimum: kg(1), stock: null })).toBe("unconfigured");
  });
  it("compares on-hand to minimum independent of purchase size", () => {
    expect(stockStatus({ ...flour, stock: kg(5), minimum: kg(2) })).toBe("ok");
    expect(stockStatus({ ...flour, stock: kg(1), minimum: kg(2) })).toBe("low");
  });
  it("treats equality as low across units and zero stock as configured", () => {
    expect(stockStatus({ stock: { quantity: 1500, unit: "g" }, minimum: kg(1.5) })).toBe("low");
    expect(stockStatus({ stock: kg(0), minimum: kg(1) })).toBe("low");
    expect(stockStatus({ stock: { quantity: 1501, unit: "g" }, minimum: kg(1.5) })).toBe("ok");
  });
  it("is unconfigured for incompatible units, and clears when minimum is removed", () => {
    expect(stockStatus({ stock: kg(1), minimum: { quantity: 1, unit: "lt" } })).toBe("unconfigured");
    expect(stockStatus({ stock: kg(0), minimum: null })).toBe("none");
  });
});
