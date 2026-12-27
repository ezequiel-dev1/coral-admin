import { describe, expect, it } from "vitest";
import { buildLowStockLists } from "./lowStock";

const ing = (name: string, extra: Record<string, unknown> = {}) => ({ name, ...extra });

describe("buildLowStockLists", () => {
  it("flags stock exactly at the minimum, across units", () => {
    const r = buildLowStockLists([ing("a", { stock: { quantity: 1500, unit: "g" }, minimum: { quantity: 1.5, unit: "kg" } })]);
    expect(r.low.map((i) => i.name)).toEqual(["a"]);
  });
  it("clears when stock is above the minimum", () => {
    const r = buildLowStockLists([ing("a", { stock: { quantity: 2, unit: "kg" }, minimum: { quantity: 1.5, unit: "kg" } })]);
    expect(r).toEqual({ low: [], incomplete: [] });
  });
  it("clears when the minimum is removed", () => {
    const r = buildLowStockLists([ing("a", { stock: { quantity: 0, unit: "kg" }, minimum: null })]);
    expect(r).toEqual({ low: [], incomplete: [] });
  });
  it("puts missing stock in incomplete, not low", () => {
    const r = buildLowStockLists([ing("a", { minimum: { quantity: 1, unit: "kg" } })]);
    expect(r.low).toEqual([]);
    expect(r.incomplete.map((i) => i.name)).toEqual(["a"]);
  });
  it("treats stock 0 with a minimum as low", () => {
    const r = buildLowStockLists([ing("a", { stock: { quantity: 0, unit: "kg" }, minimum: { quantity: 1, unit: "kg" } })]);
    expect(r.low).toHaveLength(1);
  });
  it("puts incompatible units in incomplete", () => {
    const r = buildLowStockLists([ing("a", { stock: { quantity: 1, unit: "kg" }, minimum: { quantity: 1, unit: "lt" } })]);
    expect(r.incomplete).toHaveLength(1);
  });
  it("ignores manual availability", () => {
    const base = { stock: { quantity: 1, unit: "kg" }, minimum: { quantity: 2, unit: "kg" } };
    const r = buildLowStockLists([ing("a", { ...base, available: true }), ing("b", { ...base, available: false })]);
    expect(r.low.map((i) => i.name)).toEqual(["a", "b"]);
  });
});
