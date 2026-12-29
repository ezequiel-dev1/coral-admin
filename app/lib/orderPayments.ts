import type { Order, OrderPayment, SplitPaymentMethod } from "./dynamodb";
/** Balances are compared with this tolerance (pesos) to absorb rounding. */
export const BALANCE_TOLERANCE = 0.005;
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
type PaymentFields = Pick<Order, "status" | "total"> &
  Partial<
    Pick<
      Order,
      | "payments"
      | "paymentMethod"
      | "paidAt"
      | "createdAt"
      | "cashier"
      | "currency"
      | "exchangeRate"
      | "amountTendered"
      | "change"
      | "processingFee"
      | "netAmount"
    >
  >;
/**
 * Payments applied to an order. Orders paid before split payment existed have no `payments`;
 * a paid one gets a single synthetic payment built from its order-level fields.
 */
export function paymentsOf(order: PaymentFields): OrderPayment[] {
  if (order.payments) return order.payments;
  if (order.status !== "paid") return [];
  return [
    {
      id: "legacy",
      method: order.paymentMethod ?? "cash",
      amount: order.total,
      paidAt: order.paidAt ?? order.createdAt ?? "",
      cashier: order.cashier,
      currency: order.currency,
      exchangeRate: order.exchangeRate,
      amountTendered: order.amountTendered,
      change: order.change,
      processingFee: order.processingFee,
      netAmount: order.netAmount,
    },
  ];
}
/** MXN collected by one payment: its amount plus its own tip. */
export function paymentCharge(p: OrderPayment): number {
  return round2(p.amount + (p.tip ?? 0));
}
/** MXN collected on the order so far, including per-payment tips (which are also added to `order.total`). */
export function amountPaid(order: PaymentFields): number {
  return round2(paymentsOf(order).reduce((s, p) => s + paymentCharge(p), 0));
}
/** MXN still owed against `order.total` (never negative). Per-payment tips never reduce it. */
export function balanceDue(order: PaymentFields): number {
  return Math.max(round2(order.total - amountPaid(order)), 0);
}
export function isFullyPaid(order: PaymentFields): boolean {
  return order.total - amountPaid(order) <= BALANCE_TOLERANCE;
}
export type PaymentValidation = { ok: true } | { ok: false; reason: "method" | "amountRequired" | "amountExceedsBalance" };
/** Check a new split payment against the order's balance. Only cash and card may be combined. */
export function validateNewPayment(
  order: PaymentFields,
  payment: { method: string; amount: number },
): PaymentValidation {
  const method = payment.method as SplitPaymentMethod;
  if (method !== "cash" && method !== "card") return { ok: false, reason: "method" };
  if (!Number.isFinite(payment.amount) || payment.amount <= BALANCE_TOLERANCE) return { ok: false, reason: "amountRequired" };
  if (payment.amount > balanceDue(order) + BALANCE_TOLERANCE) return { ok: false, reason: "amountExceedsBalance" };
  return { ok: true };
}
/** Flat 2.5% processing fee on card sales. */
export const CARD_FEE_RATE = 0.025;
/** Fee fields for a card payment of `amount` MXN. Rounded per payment; this is the source of truth. */
export function cardPaymentFees(amount: number): { processingFee: number; netAmount: number } {
  const processingFee = round2(amount * CARD_FEE_RATE);
  return { processingFee, netAmount: round2(amount - processingFee) };
}

/**
 * Check a cash + card allocation recorded together. Each amount must be a finite number >= 0, at least one
 * must be above zero, and together they cannot exceed the balance.
 */
export function validateSplitAllocation(
  order: PaymentFields,
  amounts: { cash: number; card: number },
): PaymentValidation {
  const { cash, card } = amounts;
  if (![cash, card].every((n) => Number.isFinite(n) && n >= 0)) return { ok: false, reason: "amountRequired" };
  const sum = round2(cash + card);
  if (sum <= BALANCE_TOLERANCE) return { ok: false, reason: "amountRequired" };
  if (sum > balanceDue(order) + BALANCE_TOLERANCE) return { ok: false, reason: "amountExceedsBalance" };
  return { ok: true };
}
