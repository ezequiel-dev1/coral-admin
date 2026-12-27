import { describe, expect, it } from "vitest";
import { computeLineTotal, impliedUnitPrice, sumTotals, toNumber } from "./purchases";

describe("purchases helpers", () => {
  it("parses currency-looking input", () => {
    expect(toNumber("$1,299.56")).toBe(1299.56);
    expect(toNumber("")).toBe(0);
    expect(toNumber("abc")).toBe(0);
  });
  it("computes line total in cents", () => {
    expect(computeLineTotal("4", "7.5")).toBe(30);
    expect(computeLineTotal("0.666", "63.2")).toBe(42.09);
  });
  it("derives unit price from total and quantity", () => {
    expect(impliedUnitPrice("159.39", "1.662")).toBe(95.9);
    expect(impliedUnitPrice("47", "0")).toBe(47);
  });
  it("sums totals without float drift", () => {
    expect(sumTotals([{ total: "0.1" }, { total: "0.2" }])).toBe(0.3);
  });
});
