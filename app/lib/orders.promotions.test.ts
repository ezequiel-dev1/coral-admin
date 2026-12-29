import { describe, expect, it } from "vitest";
import { computeTotals, promotionBreakdown } from "./orders";
import type { AppliedPromotion, OrderLineItem } from "./dynamodb";

const promo: AppliedPromotion = { promotionId: "p1", name: "2x1 Tacos", dishId: "taco", type: "two_for_one" };
const line = (menuItemId: string, unitPrice: number, quantity: number): OrderLineItem => ({ menuItemId, name: menuItemId, unitPrice, quantity });
const adj = { discountType: "amount" as const, discountValue: 0, fee: 0 };

describe("2x1 promotion", () => {
  it("does nothing for a single dish", () => {
    expect(computeTotals([line("taco", 100, 1)], { ...adj, promotions: [promo] }).total).toBe(100);
  });
  it("makes one of two dishes free", () => {
    const t = computeTotals([line("taco", 100, 2), line("soda", 30, 1)], { ...adj, promotions: [promo] });
    expect(t).toMatchObject({ subtotal: 230, promotionDiscount: 100, discount: 100, total: 130 });
  });
  it("gives one free per pair and uses the cheapest units", () => {
    const items = [line("taco", 120, 1), line("taco", 100, 2)];
    expect(promotionBreakdown(items, [promo])[0]).toMatchObject({ freeUnits: 1, amount: 100 });
    expect(promotionBreakdown([line("taco", 100, 5)], [promo])[0].freeUnits).toBe(2);
  });
  it("applies a manual percent discount after the promotion", () => {
    const t = computeTotals([line("taco", 100, 2)], { discountType: "percent", discountValue: 10, fee: 0, promotions: [promo] });
    expect(t).toMatchObject({ promotionDiscount: 100, discount: 110, total: 90 });
  });
});
