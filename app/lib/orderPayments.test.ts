import { describe, expect, it } from "vitest";
import type { Order, OrderPayment } from "./dynamodb";
import { amountPaid, balanceDue, cardPaymentFees, isFullyPaid, paymentCharge, paymentsOf, validateNewPayment, validateSplitAllocation } from "./orderPayments";
const base = {
  createdAt: "2026-01-01T10:00:00.000Z",
  total: 500,
  paymentMethod: "cash",
  processingFee: 0,
  netAmount: 0,
  status: "open",
} as Order;
const pay = (method: OrderPayment["method"], amount: number): OrderPayment => ({
  id: `pay-${method}-${amount}`,
  method,
  amount,
  paidAt: "2026-01-01T11:00:00.000Z",
});
describe("paymentsOf", () => {
  it("synthesizes one payment for a legacy paid order", () => {
    const legacy: Order = { ...base, status: "paid", paymentMethod: "transfer", paidAt: "2026-01-01T12:00:00.000Z" };
    const [p] = paymentsOf(legacy);
    expect(paymentsOf(legacy)).toHaveLength(1);
    expect(p).toMatchObject({ method: "transfer", amount: 500, paidAt: "2026-01-01T12:00:00.000Z" });
    expect(isFullyPaid(legacy)).toBe(true);
  });
  it("returns nothing for an unpaid legacy order and the stored array otherwise", () => {
    expect(paymentsOf(base)).toEqual([]);
    const split = { ...base, status: "partial", payments: [pay("cash", 300)] } as Order;
    expect(paymentsOf(split)).toEqual([pay("cash", 300)]);
  });
});
describe("balance", () => {
  it("rounds sums to centavos", () => {
    const o = { ...base, total: 0.3, status: "partial", payments: [pay("cash", 0.1), pay("card", 0.2)] } as Order;
    expect(amountPaid(o)).toBe(0.3);
    expect(balanceDue(o)).toBe(0);
    expect(isFullyPaid(o)).toBe(true);
  });
  it("totals a split order", () => {
    const o = { ...base, status: "partial", payments: [pay("cash", 300)] } as Order;
    expect(amountPaid(o)).toBe(300);
    expect(balanceDue(o)).toBe(200);
    expect(isFullyPaid(o)).toBe(false);
  });
});
describe("per-payment tips", () => {
  // Check of 500; first payer pays 300 + 40 tip, so the stored total becomes 540.
  const tipped = { ...pay("card", 300), tip: 40 };
  const o = { ...base, total: 540, tip: 40, status: "partial", payments: [tipped] } as Order;
  it("charges amount plus tip", () => {
    expect(paymentCharge(tipped)).toBe(340);
    expect(paymentCharge(pay("cash", 200))).toBe(200);
  });
  it("does not let a tip reduce the balance", () => {
    expect(amountPaid(o)).toBe(340);
    expect(balanceDue(o)).toBe(200);
    expect(validateNewPayment(o, { method: "cash", amount: 200 })).toEqual({ ok: true });
    expect(validateNewPayment(o, { method: "cash", amount: 240 })).toEqual({ ok: false, reason: "amountExceedsBalance" });
  });
  it("is fully paid once amounts cover the check, whatever the tips", () => {
    const done = { ...o, total: 560, tip: 60, status: "paid", payments: [tipped, { ...pay("cash", 200), tip: 20 }] } as Order;
    expect(amountPaid(done)).toBe(560);
    expect(balanceDue(done)).toBe(0);
    expect(isFullyPaid(done)).toBe(true);
  });
});
describe("validateNewPayment", () => {
  const o = { ...base, status: "partial", payments: [pay("cash", 300)] } as Order;
  it("accepts up to the balance", () => {
    expect(validateNewPayment(o, { method: "card", amount: 200 })).toEqual({ ok: true });
    expect(validateNewPayment(o, { method: "cash", amount: 50.5 })).toEqual({ ok: true });
  });
  it("rejects over-balance, zero and non cash/card", () => {
    expect(validateNewPayment(o, { method: "card", amount: 200.01 })).toEqual({ ok: false, reason: "amountExceedsBalance" });
    expect(validateNewPayment(o, { method: "card", amount: 0 })).toEqual({ ok: false, reason: "amountRequired" });
    expect(validateNewPayment(o, { method: "transfer", amount: 10 })).toEqual({ ok: false, reason: "method" });
  });
});
describe("card fees", () => {
  it("rounds per payment, which can differ by a centavo from one fee on the total", () => {
    const a = cardPaymentFees(10.2).processingFee;
    const b = cardPaymentFees(10.2).processingFee;
    expect(a).toBe(0.26);
    expect(Math.round((a + b) * 100) / 100).toBe(0.52);
    expect(cardPaymentFees(20.4).processingFee).toBe(0.51);
  });
});

describe("validateSplitAllocation", () => {
  const o = { status: "open" as const, total: 200 };
  it("accepts cash + card up to the balance", () => {
    expect(validateSplitAllocation(o, { cash: 120, card: 80 })).toEqual({ ok: true });
    expect(validateSplitAllocation(o, { cash: 0, card: 50 })).toEqual({ ok: true });
    expect(validateSplitAllocation(o, { cash: 50, card: 0 })).toEqual({ ok: true });
  });
  it("rejects nothing allocated, negative or non-numeric amounts", () => {
    expect(validateSplitAllocation(o, { cash: 0, card: 0 })).toEqual({ ok: false, reason: "amountRequired" });
    expect(validateSplitAllocation(o, { cash: -10, card: 50 })).toEqual({ ok: false, reason: "amountRequired" });
    expect(validateSplitAllocation(o, { cash: NaN, card: 50 })).toEqual({ ok: false, reason: "amountRequired" });
  });
  it("rejects a total above the balance", () => {
    expect(validateSplitAllocation(o, { cash: 120, card: 80.01 })).toEqual({ ok: false, reason: "amountExceedsBalance" });
  });
});
