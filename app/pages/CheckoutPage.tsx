"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { useAuth } from "../auth/AuthProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Plus,
  Minus,
  Trash2,
  ShoppingCart,
  Receipt,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Copy,
  Check,
  Landmark,
  Banknote,
  Printer,
  Paperclip,
  ClipboardPaste,
  Camera,
  X,
  DollarSign,
  Inbox,
  ArrowLeft,
} from "lucide-react";
import {
  fetchOrders,
  updateOrderStatus,
  deleteOrder,
  getOrder,
  claimOrderTicketPrint,
  fetchOpenChecks,
  saveCashReconciliation,
  fetchCashReconciliations,
  markCashReconciliationReviewed,
  type CashReconciliation,
  type CashEvidence,
  saveOpenCheck,
  closeCheckPaid,
  recordPayment,
  type OrderPayment,
  getExchangeRate,
  setExchangeRate,
  type Currency,
  type ExchangeRate,
  splitCheckByItem,
  mergeOpenChecks,
  Order,
  OrderLineItem,
  OrderStatus,
  PaymentMethod,
} from "../lib/dynamodb";
import { uploadCorteEvidence, uploadTransferEvidence, getObjectUrl } from "../lib/receipts";
import { tableName } from "../lib/tableName";
import { printAgent, canUsePrintAgent, toPrinterText, PRINT_COLUMNS, type AgentResult } from "../lib/printAgent";
import { buildSaleTicket, buildSaleTickets } from "../lib/saleTicket";
import {
  amountPaid,
  balanceDue,
  cardPaymentFees,
  paymentCharge as paymentChargeOf,
  paymentsOf,
  validateSplitAllocation,
} from "../lib/orderPayments";
import { useIsTouchDevice } from "./IngredientPicker";
import { SplitCheckDialog, type SplitBucketResult } from "./SplitCheckDialog";

/** Bank details shown to the customer when paying by transfer. */
const TRANSFER_DETAILS = {
  account: "Coral Reef and Beef",
  bank: "BBVA",
  clabe: "012028001266858382",
};

/** Word-wrap text to the thermal printer width. */
function wrapPrintText(text: string, width = PRINT_COLUMNS): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/)) {
    if (current && current.length + 1 + word.length > width) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

// Menu prices already include IVA, so no tax is added on top.
const TAX_RATE = 0;

function formatMoney(value: number): string {
  return value.toLocaleString("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

type CartLine = OrderLineItem;

/** Marketplace orders are dispatched from the Uber board, never settled here. */
function checkoutOrders(orders: Order[]): Order[] {
  return orders.filter((order) => order.source !== "uber-eats");
}

function splitErrorKey(reason: string) {
  return reason === "amountExceedsBalance" ? "checkout.amountExceedsBalance" : "checkout.amountRequired";
}

export function CheckoutPage() {
  const { t, lang } = useTranslation();
  const { user } = useAuth();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);

  // Current check being built, scoped to the selected table.
  const [cart, setCart] = useState<CartLine[]>([]);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  // DB id of the open check for the selected table (null until first save).
  const [currentCheckId, setCurrentCheckId] = useState<string | null>(null);
  // All open checks, keyed for floor-plan occupancy + resuming a table's cart.
  const [openChecks, setOpenChecks] = useState<Order[]>([]);
  const [checkSaving, setCheckSaving] = useState(false);

  // Checkout dialog
  const [showCheckout, setShowCheckout] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [orderNotes, setOrderNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);


  // Currency the customer pays in (cash only for USD) and cash handed over, in that currency.
  const [currency, setCurrency] = useState<Currency>("MXN");
  const [amountReceived, setAmountReceived] = useState("");

  // Shared MXN-per-USD rate + its update dialog.
  const [rate, setRate] = useState<ExchangeRate | null>(null);
  const [showRate, setShowRate] = useState(false);
  const [rateInput, setRateInput] = useState("");
  const [rateSaving, setRateSaving] = useState(false);
  const [rateError, setRateError] = useState("");

  // Result of the last automatic receipt print.
  const [receiptMsg, setReceiptMsg] = useState<{ ok: boolean; text: string; orderId?: string } | null>(null);
  const [printingCheck, setPrintingCheck] = useState(false);

  // Tip: "" = no tip; otherwise a peso amount as a string
  const [tipInput, setTipInput] = useState("");

  // Transfer bank details: brief "copied" feedback on the CLABE.
  const [clabeCopied, setClabeCopied] = useState(false);
  // Printing the bank details on the thermal printer (via the Print Agent).
  const [printingBank, setPrintingBank] = useState(false);
  const [bankPrintMsg, setBankPrintMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Proof of the bank transfer (screenshot pasted from the clipboard), uploaded when the check is paid.
  const [transferProof, setTransferProof] = useState<{ file: File; url: string } | null>(null);
  const [proofMsg, setProofMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Custom-percentage tip: whether the % field is shown, and its value.
  const [customPctMode, setCustomPctMode] = useState(false);
  const [customPctInput, setCustomPctInput] = useState("");
  // Selected tip percentage (fraction), or null for a peso amount. Kept as a percentage so a split
  // payment's tip follows its amount as the amount is typed.
  const [tipPct, setTipPct] = useState<number | null>(null);

  // Split-check dialog
  const [showSplit, setShowSplit] = useState(false);
  const [mergeMode, setMergeMode] = useState(false);
  const [mergeSelection, setMergeSelection] = useState<string[]>([]);
  const [mergingChecks, setMergingChecks] = useState(false);
  // Split payment (cash + card by amount): toggle, this payment's amount, and card-declined notice.
  const [splitMode, setSplitMode] = useState(false);
  const [cashAmountInput, setCashAmountInput] = useState("");
  const [cardAmountInput, setCardAmountInput] = useState("");
  const [paymentMsg, setPaymentMsg] = useState<string | null>(null);
  // Id of the payment being recorded; reused on retry so a lost response can be detected.
  const paymentAttemptId = useRef<string | null>(null);
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  // Recent orders view
  const [showOrders, setShowOrders] = useState(false);

  // End-of-day cash reconciliation (Corte de Caja)
  const [showReconcile, setShowReconcile] = useState(false);
  const [openingFloat, setOpeningFloat] = useState("");
  const [countedCash, setCountedCash] = useState("");
  const [reconcileComments, setReconcileComments] = useState("");
  const [reconcileSaving, setReconcileSaving] = useState(false);
  // Files picked for the corte; uploaded to S3 when saving.
  const [evidenceFiles, setEvidenceFiles] = useState<File[]>([]);
  const evidenceInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  // Transfer proof pickers: photo library and tablet camera.
  const proofGalleryInputRef = useRef<HTMLInputElement>(null);
  const proofCameraInputRef = useRef<HTMLInputElement>(null);
  const isTouchDevice = useIsTouchDevice();
  // "new" = fill in today's corte; "history" = review saved ones.
  const [reconcileView, setReconcileView] = useState<"new" | "history">("new");
  const [reconciliations, setReconciliations] = useState<CashReconciliation[]>([]);
  const [expandedCorte, setExpandedCorte] = useState<string | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    getExchangeRate()
      .then(setRate)
      .catch((err) => console.error("Failed to load exchange rate:", err));
  }, []);

  async function openRateDialog() {
    setRateError("");
    setRateInput(rate ? String(rate.rate) : "");
    setShowRate(true);
    // Another tablet may have changed it since this page loaded.
    try {
      const fresh = await getExchangeRate();
      if (fresh) {
        setRate(fresh);
        setRateInput(String(fresh.rate));
      }
    } catch (err) {
      console.error("Failed to refresh exchange rate:", err);
    }
  }

  async function saveRate() {
    const value = parseFloat(rateInput.replace(/[^0-9.]/g, ""));
    if (isNaN(value) || value <= 0) {
      setRateError(t("checkout.exchangeRateInvalid"));
      return;
    }
    setRateSaving(true);
    try {
      setRate(await setExchangeRate(Math.round(value * 10000) / 10000, user?.name || user?.email || ""));
      setShowRate(false);
    } catch (err) {
      console.error("Failed to save exchange rate:", err);
      setRateError(t("checkout.exchangeRateSaveFailed"));
    } finally {
      setRateSaving(false);
    }
  }

  /** Pulse the cash drawer on its own (no receipt). */
  function printerErrorText(result: AgentResult): string {
    const summary = result.error === "timeout"
      ? t("printer.errTimeout")
      : result.error === "unsupported"
        ? t("printer.errUnsupported")
        : result.error === "network"
          ? t("printer.errNetwork")
          : `HTTP ${result.status}`;
    return result.message ? `${summary}\n\nDetails: ${result.message}` : summary;
  }

  async function openCashDrawer() {
    if (!canUsePrintAgent()) {
      setReceiptMsg({ ok: false, text: t("checkout.drawerNoPrinter") });
      return;
    }
    const result = await printAgent.openDrawer();
    setReceiptMsg(
      result.ok
        ? { ok: true, text: t("checkout.drawerOpened") }
        : { ok: false, text: t("saleTicket.drawerFailed") },
    );
  }

  /**
   * Print the customer copy and the restaurant's record copy for a paid order.
   * With `openDrawer` (cash sales) the drawer pulses with the first copy; if that
   * print fails, the drawer is still opened on its own so the cashier can give change.
   */
  async function printSaleReceipt(orderId: string, openDrawer = false) {
    if (!canUsePrintAgent()) return;
    let drawerPending = openDrawer;
    try {
      const order = await getOrder(orderId);
      if (!order) throw new Error("Order not found");
      const printedOrder = await claimOrderTicketPrint(order.id);
      const jobs = buildSaleTickets(
        printedOrder,
        t,
        { cashier: user?.name || user?.email || "", exchangeRate: rate?.rate },
        openDrawer
      );
      // One at a time so the copies come out in order; stop at the first failure.
      for (const job of jobs) {
        const result = await printAgent.print(job);
        if (result.ok && job.openDrawer) drawerPending = false;
        if (!result.ok) {
          throw new Error(printerErrorText(result));
        }
      }
      setReceiptMsg({ ok: true, text: t("saleTicket.printSent") });
    } catch (err) {
      console.error("Failed to print sale receipt:", err);
      const reason = err instanceof Error ? err.message : String(err);
      let text = `${t("saleTicket.printFailed")} ${reason}`;
      if (drawerPending) {
        // A failed print (or a 502 that may not have reached the printer) must not keep the drawer shut.
        const drawer = await printAgent.openDrawer();
        if (!drawer.ok) text += ` ${t("saleTicket.drawerFailed")}`;
      }
      // Keep the order id so the banner can offer a retry (reprints only, never reopens the drawer).
      setReceiptMsg({ ok: false, text, orderId });
    }
  }

  async function loadData() {
    setLoading(true);
    try {
      const [ords, checks] = await Promise.all([fetchOrders(), fetchOpenChecks()]);
      setOrders(checkoutOrders(ords));
      setOpenChecks(checkoutOrders(checks));
    } catch (err) {
      console.error("Failed to load checkout data:", err);
    } finally {
      setLoading(false);
    }
  }

  /** Reload orders and open checks without the page-level loading state (the checkout dialog stays open). */
  async function refreshChecks() {
    try {
      const [ords, checks] = await Promise.all([fetchOrders(), fetchOpenChecks()]);
      setOrders(checkoutOrders(ords));
      setOpenChecks(checkoutOrders(checks));
    } catch (err) {
      console.error("Failed to refresh checks:", err);
    }
  }
  /** Reload just the open checks (after a table is paid/closed). */
  async function reloadOpenChecks() {
    try {
      setOpenChecks(checkoutOrders(await fetchOpenChecks()));
    } catch (err) {
      console.error("Failed to reload open checks:", err);
    }
  }

  /** Load an active check into the cart for checkout. */
  function selectActiveCheck(order: Order) {
    if (currentCheckId === order.id) {
      setSelectedTable(null);
      setCurrentCheckId(null);
      setCart([]);
      return;
    }
    setSelectedTable(order.tableLabel);
    setCurrentCheckId(order.id);
    setCart(order.items);
    setOrderNotes(order.notes);
    resetSplitPayment();
    if (order.status === "partial") {
      // Items are locked once a payment exists; resume the split. Each payment picks its own tip.
      setCustomPctMode(false);
      setCustomPctInput("");
      setTipInput("");
      setTipPct(null);
      setSplitMode(true);
    }
  }
  function resetSplitPayment() {
    setSplitMode(false);
    setCashAmountInput("");
    setCardAmountInput("");
    setPaymentMsg(null);
    paymentAttemptId.current = null;
  }
  function toggleMergeSelection(id: string) {
    setMergeSelection((selected) =>
      selected.includes(id) ? selected.filter((selectedId) => selectedId !== id) : [...selected, id]
    );
  }

  async function mergeSelectedChecks() {
    const selected = openChecks.filter((check) => mergeSelection.includes(check.id));
    if (selected.length < 2 || mergingChecks) return;
    if (!confirm(t("checkout.mergeConfirm", { n: String(selected.length) }))) return;
    setMergingChecks(true);
    try {
      const merged = await mergeOpenChecks(selected, user?.name || user?.email || "", TAX_RATE);
      await loadData();
      setSelectedTable(merged.tableLabel);
      setCurrentCheckId(merged.id);
      setCart(merged.items);
      setOrderNotes(merged.notes);
      setMergeSelection([]);
      setMergeMode(false);
    } catch (err) {
      console.error("Failed to merge checks:", err);
      setReceiptMsg({ ok: false, text: err instanceof Error ? err.message : t("checkout.mergeFailed") });
    } finally {
      setMergingChecks(false);
    }
  }

  function changeQuantity(menuItemId: string, delta: number) {
    if (itemsLocked) return;
    setCart((prev) =>
      prev
        .map((l) =>
          l.menuItemId === menuItemId ? { ...l, quantity: l.quantity + delta } : l
        )
        .filter((l) => l.quantity > 0)
    );
  }

  function removeLine(menuItemId: string) {
    if (itemsLocked) return;
    if (!confirm(t("checkout.confirmRemoveItem"))) return;
    setCart((prev) => prev.filter((l) => l.menuItemId !== menuItemId));
  }

  function clearCart() {
    setCart([]);
    setSelectedTable(null);
    setCurrentCheckId(null);
    setOrderNotes("");
    setPaymentMethod("cash");
    setCurrency("MXN");
    setAmountReceived("");
    setTipInput("");
    setTipPct(null);
    setCustomPctMode(false);
    setCustomPctInput("");
    resetSplitPayment();
  }
  const subtotal = useMemo(
    () => cart.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0),
    [cart]
  );
  const tax = useMemo(() => Math.round(subtotal * TAX_RATE * 100) / 100, [subtotal]);
  const itemCount = useMemo(() => cart.reduce((n, l) => n + l.quantity, 0), [cart]);

  // A check with payments recorded is "locked": its items no longer change.
  const activeCheck = currentCheckId ? openChecks.find((check) => check.id === currentCheckId) : undefined;
  const paidSoFar = activeCheck ? amountPaid(activeCheck) : 0;
  const itemsLocked = paidSoFar > 0;
  const checkBase = Math.round((subtotal + tax) * 100) / 100;
  const parseAmount = (input: string) => {
    const num = parseFloat((input || "").replace(/[^0-9.]/g, ""));
    return isNaN(num) ? 0 : Math.round(num * 100) / 100;
  };
  // Split payment: the cash and card amounts are entered side by side and recorded together.
  // The cash field is typed in the selected currency; everything downstream is MXN.
  const cashEntered = useMemo(() => parseAmount(cashAmountInput), [cashAmountInput]);
  const cashAmountParsed = useMemo(
    () => (currency === "USD" ? (rate ? Math.round(cashEntered * rate.rate * 100) / 100 : 0) : cashEntered),
    [cashEntered, currency, rate]
  );
  const cardAmountParsed = useMemo(() => parseAmount(cardAmountInput), [cardAmountInput]);
  const splitAllocated = Math.round((cashAmountParsed + cardAmountParsed) * 100) / 100;
  // A split payment's percentage tip is on the pre-tax share of that payment's amount; otherwise on the subtotal.
  const splitBalanceBase = itemsLocked && activeCheck ? balanceDue(activeCheck) : checkBase;
  const tipBase = splitMode
    ? Math.round(splitBalanceBase * (checkBase > 0 ? subtotal / checkBase : 1) * 100) / 100
    : subtotal;
  const tip = useMemo(() => {
    if (tipPct !== null) return Math.round(tipBase * tipPct * 100) / 100;
    const num = parseFloat((tipInput || "").replace(/[^0-9.]/g, ""));
    return isNaN(num) ? 0 : Math.round(num * 100) / 100;
  }, [tipInput, tipPct, tipBase]);
  const total = useMemo(
    () => Math.round((subtotal + tax + tip) * 100) / 100,
    [subtotal, tax, tip]
  );
  // In split mode the tip belongs to this payment and is charged on top of it; it never reduces the balance.
  const paymentTip = splitMode ? tip : 0;
  const orderTotal = itemsLocked && activeCheck ? activeCheck.total : splitMode ? checkBase : total;
  const balance = itemsLocked && activeCheck ? balanceDue(activeCheck) : orderTotal;
  // Split mode: the cash and card fields are what the customer hands over, so together they cover the
  // balance plus the tip. The tip is shared in proportion to those amounts; the rest of each goes to the balance.
  const balanceWithTip = Math.round((balance + paymentTip) * 100) / 100;
  const cashTip =
    !splitMode || cashAmountParsed <= 0
      ? 0
      : cardAmountParsed <= 0
        ? paymentTip
        : Math.round(paymentTip * (cashAmountParsed / splitAllocated) * 100) / 100;
  const cardTip = !splitMode || cardAmountParsed <= 0 ? 0 : Math.round((paymentTip - cashTip) * 100) / 100;
  const cashApplied = Math.round((cashAmountParsed - cashTip) * 100) / 100;
  const cardApplied = Math.round((cardAmountParsed - cardTip) * 100) / 100;
  // MXN applied to the balance by this transaction: the whole balance, or the cash + card amounts less the tip.
  const paymentAmount = splitMode ? Math.round((cashApplied + cardApplied) * 100) / 100 : balance;
  // MXN collected by this transaction (amount plus tip), and by each of its payments.
  const paymentCharge = Math.round((paymentAmount + paymentTip) * 100) / 100;
  const cashCharge = splitMode ? cashAmountParsed : paymentMethod === "cash" ? paymentCharge : 0;
  const cardCharge = splitMode ? cardAmountParsed : paymentMethod === "card" ? paymentCharge : 0;
  const cashActive = splitMode ? cashEntered > 0 : paymentMethod === "cash";
  const cardActive = splitMode ? cardAmountParsed > 0 : paymentMethod === "card";
  const splitCheck = splitMode
    ? validateSplitAllocation(
        { status: itemsLocked ? "partial" : "open", total: orderTotal, payments: activeCheck?.payments ?? [] },
        { cash: cashApplied, card: cardApplied }
      )
    : ({ ok: true } as const);
  const splitInvalid = !splitCheck.ok;
  // Amounts stay in MXN; for USD the customer is shown this payment converted at the current rate.
  const payingUsd = cashActive && currency === "USD";
  const totalInCurrency = useMemo(
    () => (payingUsd && rate ? Math.round((cashCharge / rate.rate) * 100) / 100 : cashCharge),
    [payingUsd, rate, cashCharge]
  );
  const received = useMemo(() => {
    // In a split the cash field is the cash handed over, so there is no separate amount received.
    if (splitMode) return 0;
    const num = parseFloat((amountReceived || "").replace(/[^0-9.]/g, ""));
    return isNaN(num) ? 0 : Math.round(num * 100) / 100;
  }, [amountReceived, splitMode]);
  const changeDue =
    cashActive && received > 0 ? Math.max(Math.round((received - totalInCurrency) * 100) / 100, 0) : 0;
  const receivedShort = cashActive && received > 0 && received < totalInCurrency;
  const usdNeedsRate = payingUsd && !rate;
  const formatCurrencyAmount = (v: number) =>
    v.toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // Auto-save the selected table's cart to its open check (debounced), so an
  // in-progress check survives refresh/close and syncs across devices. Skips
  // and avoids creating an empty check for a table that has none yet.
  useEffect(() => {
    if (!selectedTable) return;
    if (cart.length === 0 && !currentCheckId) return;
    // A check with payments is no longer "open", so saving would be rejected; its cart is read-only anyway.
    if (itemsLocked) return;
    let cancelled = false;
    const handle = setTimeout(async () => {
      setCheckSaving(true);
      try {
        const id = await saveOpenCheck(currentCheckId, {
          tableLabel: selectedTable,
          server: user?.name || user?.email || "",
          items: cart,
          subtotal,
          tax,
          total: Math.round((subtotal + tax) * 100) / 100,
          notes: orderNotes.trim(),
        });
        if (cancelled) return;
        if (!currentCheckId) setCurrentCheckId(id);
        // Keep floor-plan occupancy in sync without a full reload.
        reloadOpenChecks();
      } catch (err) {
        console.error("Failed to save open check:", err);
      } finally {
        if (!cancelled) setCheckSaving(false);
      }
    }, 700);

    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, selectedTable]);

  // Set tip as a percentage of the pre-tax subtotal
  function setTipPercent(pct: number) {
    setTipPct(pct > 0 ? pct : null);
    setTipInput("");
  }

  // Apply a custom percentage typed into the "Custom %" field.
  function applyCustomPercent(raw: string) {
    setCustomPctInput(raw);
    const pct = parseFloat((raw || "").replace(/[^0-9.]/g, ""));
    if (isNaN(pct) || pct <= 0) {
      setTipPct(null);
      setTipInput("");
      return;
    }
    setTipPercent(pct / 100);
  }

  const tipPercentActive = useMemo(() => {
    if (tipPct === null) return null;
    const match = [10, 15, 20].find((p) => Math.abs(p - tipPct * 100) < 0.01);
    return match ?? null;
  }, [tipPct]);

  // Shared tip pool, across non-cancelled orders. Tips are pooled and shared
  // between kitchen and servers at Saturday payout — not tracked per person.
  const tipPool = useMemo(() => {
    // Start of the current tip week: the most recent Saturday 00:00 (local).
    const now = new Date();
    const weekStart = new Date(now);
    weekStart.setHours(0, 0, 0, 0);
    // getDay(): 0 = Sun ... 6 = Sat. Days since the last Saturday.
    const daysSinceSaturday = (now.getDay() + 1) % 7;
    weekStart.setDate(weekStart.getDate() - daysSinceSaturday);

    let weekTips = 0;
    let weekOrders = 0;
    let allTimeTips = 0;
    let allTimeOrders = 0;

    for (const order of orders) {
      if (order.status === "cancelled") continue;
      const orderTip = order.tip ?? 0;
      if (orderTip <= 0) continue;

      allTimeTips = Math.round((allTimeTips + orderTip) * 100) / 100;
      allTimeOrders += 1;

      if (order.createdAt && new Date(order.createdAt) >= weekStart) {
        weekTips = Math.round((weekTips + orderTip) * 100) / 100;
        weekOrders += 1;
      }
    }

    return { weekStart, weekTips, weekOrders, allTimeTips, allTimeOrders };
  }, [orders]);

  // Card processing fees and net received, across non-cancelled card orders.
  const feeSummary = useMemo(() => {
    let weekFees = 0;
    let weekNet = 0;
    let allTimeFees = 0;
    let allTimeNet = 0;
    let cardOrders = 0;

    const now = new Date();
    const weekStart = new Date(now);
    weekStart.setHours(0, 0, 0, 0);
    const daysSinceSaturday = (now.getDay() + 1) % 7;
    weekStart.setDate(weekStart.getDate() - daysSinceSaturday);

    for (const order of orders) {
      if (order.status === "cancelled") continue;
      // Card fees and net come from the card payments only (a split order also has cash).
      const cardPayments = paymentsOf(order).filter((p) => p.method === "card");
      const fee = cardPayments.reduce((sum, p) => sum + (p.processingFee ?? 0), 0);
      if (fee <= 0) continue;
      const net = cardPayments.reduce((sum, p) => sum + (p.netAmount ?? 0), 0);
      cardOrders += 1;
      allTimeFees = Math.round((allTimeFees + fee) * 100) / 100;
      allTimeNet = Math.round((allTimeNet + net) * 100) / 100;

      if (order.createdAt && new Date(order.createdAt) >= weekStart) {
        weekFees = Math.round((weekFees + fee) * 100) / 100;
        weekNet = Math.round((weekNet + net) * 100) / 100;
      }
    }

    return { weekFees, weekNet, allTimeFees, allTimeNet, cardOrders };
  }, [orders]);

  async function handleSplitConfirm(buckets: SplitBucketResult[]) {
    if (!selectedTable) return;
    try {
      // Ensure the current cart is persisted as the open check first, so the
      // split has a concrete original to replace.
      const originalId = await saveOpenCheck(currentCheckId, {
        tableLabel: selectedTable,
        server: user?.name || user?.email || "",
        items: cart,
        subtotal,
        tax,
        total: Math.round((subtotal + tax) * 100) / 100,
        notes: orderNotes.trim(),
      });

      // Recompute tax/total per bucket at the same rate.
      const splitBuckets = buckets.map((b) => {
        const bTax = Math.round(b.subtotal * TAX_RATE * 100) / 100;
        return {
          label: b.label,
          items: b.items,
          subtotal: b.subtotal,
          tax: bTax,
          total: Math.round((b.subtotal + bTax) * 100) / 100,
        };
      });

      await splitCheckByItem(
        originalId,
        selectedTable,
        user?.name || user?.email || "",
        splitBuckets
      );

      setShowSplit(false);
      // Clear the working cart; the table now holds sub-checks instead.
      setCart([]);
      setCurrentCheckId(null);
      setSelectedTable(null);
      await loadData();
    } catch (err) {
      console.error("Failed to split check:", err);
    }
  }

  async function copyClabe() {
    try {
      await navigator.clipboard.writeText(TRANSFER_DETAILS.clabe);
      setClabeCopied(true);
      setTimeout(() => setClabeCopied(false), 1500);
    } catch (err) {
      console.error("Failed to copy CLABE:", err);
    }
  }

  function setProofFile(file: File | null) {
    setTransferProof((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return file ? { file, url: URL.createObjectURL(file) } : null;
    });
  }

  function proofFromBlob(blob: Blob): File {
    const ext = blob.type.split("/")[1]?.split("+")[0] || "png";
    return new File([blob], `transfer-${Date.now()}.${ext}`, { type: blob.type });
  }

  /** Gallery / camera inputs: take the chosen image as the transfer proof. */
  function onProofFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow picking the same file again
    if (!file) return;
    setProofMsg(null);
    setProofFile(file.type.startsWith("image/") ? proofFromBlob(file) : null);
  }

  /** "Paste" button: read an image copied on the tablet (e.g. from WhatsApp) from the clipboard. */
  async function pasteTransferProof() {
    setProofMsg(null);
    try {
      if (!navigator.clipboard?.read) throw new Error("unsupported");
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((ty) => ty.startsWith("image/"));
        if (type) {
          setProofFile(proofFromBlob(await item.getType(type)));
          return;
        }
      }
      setProofMsg({ ok: false, text: t("checkout.pasteProofEmpty") });
    } catch (err) {
      console.error("Failed to read the clipboard:", err);
      setProofMsg({ ok: false, text: t("checkout.pasteProofDenied") });
    }
  }

  // Also accept a regular paste (long-press > Paste, or Ctrl+V) while the transfer section is showing.
  useEffect(() => {
    if (!showCheckout || paymentMethod !== "transfer") return;
    function onPaste(e: ClipboardEvent) {
      const file = Array.from(e.clipboardData?.items ?? [])
        .find((i) => i.kind === "file" && i.type.startsWith("image/"))
        ?.getAsFile();
      if (!file) return;
      e.preventDefault();
      setProofMsg(null);
      setProofFile(proofFromBlob(file));
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [showCheckout, paymentMethod]);

  // Release the preview URL when leaving the page.
  useEffect(() => {
    return () => {
      if (transferProof) URL.revokeObjectURL(transferProof.url);
    };
  }, [transferProof]);

  /** Print the bank details (and amount due) on the thermal printer via the Print Agent. */
  async function printBankInfo() {
    if (printingBank) return;
    setPrintingBank(true);
    setBankPrintMsg(null);
    // 48 columns at size 1 (24 at size 2). Customer-facing, so it goes to the register printer.
    const result = await printAgent.print({
      printer: "register",
      lines: [
        { text: "CORAL", align: "center", bold: true, size: 2 },
        { text: "REEF & BEEF", align: "center", bold: true, size: 2 },
        "",
        { text: toPrinterText(t("checkout.transferTitle")), align: "center", bold: true },
        "-".repeat(PRINT_COLUMNS),
        toPrinterText(`${t("checkout.transferBank")}: ${TRANSFER_DETAILS.bank}`),
        toPrinterText(`${t("checkout.transferAccount")}: ${TRANSFER_DETAILS.account}`),
        toPrinterText(`${t("checkout.transferClabe")}: ${TRANSFER_DETAILS.clabe}`),
        "-".repeat(PRINT_COLUMNS),
        { text: toPrinterText(`${t("checkout.total")}: ${formatMoney(total)}`), align: "right", bold: true },
        "",
        // Spanish proof-of-transfer notice (wrapped to the printer width).
        ...wrapPrintText(
          "Por favor envíe un comprobante por WhatsApp, o muestre la pantalla del teléfono con la confirmación de la transferencia.",
        ).map((text) => ({ text: toPrinterText(text), align: "center" as const })),
        { text: "WhatsApp: 664 800 7789", align: "center", bold: true },
      ],
      // Extra blank lines so the total clears the cutter before the paper is cut.
      feed: 7,
      cut: true,
    });
    const text = result.ok ? t("checkout.printBankInfoSent") : printerErrorText(result);
    setBankPrintMsg({ ok: result.ok, text });
    setPrintingBank(false);
  }

  /** Close the check after cash, card, transfer, or other payment. */
  async function handleSubmitOrder() {
    if (cart.length === 0 || !selectedTable) return;
    if (usdNeedsRate || receivedShort) return;
    if (splitMode && !online) return;
    if (splitMode && !splitCheck.ok) {
      setPaymentMsg(t(splitErrorKey(splitCheck.reason)));
      return;
    }
    // Cash and card go through recordPayment (single payment or one of several); transfer/other close the check as before.
    if (paymentMethod === "cash" || paymentMethod === "card") {
      await handleRecordPayment();
      return;
    }
    // Card payments are confirmed by the cashier and recorded
    // immediately; no Stripe transaction or webhook is awaited.
    setSubmitting(true);
    try {
      // Make sure the open check exists and holds the latest cart, then close
      // it with the final tip/total/payment method.
      const checkId = await saveOpenCheck(currentCheckId, {
        tableLabel: selectedTable,
        server: user?.name || user?.email || "",
        items: cart,
        subtotal,
        tax,
        total: Math.round((subtotal + tax) * 100) / 100,
        notes: orderNotes.trim(),
      });
      // Attach the transfer proof first; if the upload fails, stay here so it can be retried.
      let transferEvidenceKey: string | undefined;
      if (paymentMethod === "transfer" && transferProof) {
        try {
          transferEvidenceKey = await uploadTransferEvidence(transferProof.file);
        } catch (err) {
          console.error("Failed to upload transfer proof:", err);
          setProofMsg({ ok: false, text: t("checkout.proofUploadFailed") });
          return;
        }
      }
      const processingFee = 0;
      await closeCheckPaid(checkId, {
        tip,
        total,
        paymentMethod,
        transferEvidenceKey,
        cashier: user?.name || user?.email || "",
        currency: payingUsd ? "USD" : "MXN",
        exchangeRate: rate?.rate,
        processingFee,
        netAmount: Math.round((total - processingFee) * 100) / 100,
      });
      setProofFile(null);
      setProofMsg(null);
      setShowCheckout(false);
      clearCart();
      await loadData();
      // Customer copy + restaurant copy. Failure doesn't undo the payment.
      await printSaleReceipt(checkId);
    } catch (err) {
      console.error("Failed to record order:", err);
    } finally {
      setSubmitting(false);
    }
  }

  /**
   * Record one cash or card payment for the check. Pays it off when it covers the balance (receipt, close
   * the dialog); otherwise the check becomes "partial" and the dialog stays open for the next payment.
   * Nothing is rolled back if a later payment fails: recorded payments stay on the check.
   */
  async function handleRecordPayment() {
    if (!selectedTable || (!splitMode && paymentMethod !== "cash" && paymentMethod !== "card")) return;
    setSubmitting(true);
    setPaymentMsg(null);
    try {
      // Before the first payment, make sure the check exists and holds the latest cart.
      const checkId = itemsLocked && currentCheckId
        ? currentCheckId
        : await saveOpenCheck(currentCheckId, {
            tableLabel: selectedTable,
            server: user?.name || user?.email || "",
            items: cart,
            subtotal,
            tax,
            total: Math.round((subtotal + tax) * 100) / 100,
            notes: orderNotes.trim(),
          });
      if (!currentCheckId) setCurrentCheckId(checkId);
      const hasCash = cashActive;
      paymentAttemptId.current ??= `pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const paidAt = new Date().toISOString();
      const cashier = user?.name || user?.email;
      const cashPayment: OrderPayment = {
        id: `${paymentAttemptId.current}-cash`,
        method: "cash",
        amount: splitMode ? cashApplied : paymentAmount,
        paidAt,
        ...(cashier && { cashier }),
        currency: payingUsd ? ("USD" as Currency) : ("MXN" as Currency),
        ...(rate?.rate !== undefined && { exchangeRate: rate.rate }),
        amountTendered: received > 0 ? received : totalInCurrency,
        change: changeDue,
        ...((splitMode ? cashTip : paymentTip) > 0 && { tip: splitMode ? cashTip : paymentTip }),
      };
      const cardPayment: OrderPayment = {
        id: `${paymentAttemptId.current}-card`,
        method: "card",
        amount: splitMode ? cardApplied : paymentAmount,
        paidAt,
        ...(cashier && { cashier }),
        ...cardPaymentFees(cardCharge),
        ...((splitMode ? cardTip : paymentTip) > 0 && { tip: splitMode ? cardTip : paymentTip }),
      };
      // A split records its cash and card payments together, in one write.
      const payments: OrderPayment[] = splitMode
        ? [...(cashAmountParsed > 0 ? [cashPayment] : []), ...(cardAmountParsed > 0 ? [cardPayment] : [])]
        : [paymentMethod === "cash" ? cashPayment : cardPayment];
      let status: "partial" | "paid";
      try {
        status = (
          await recordPayment(checkId, payments, {
            expectedPaid: paidSoFar,
            existing: activeCheck?.payments ?? [],
            // In split mode the tip travels on each payment; otherwise it is part of the check total.
            tip: splitMode ? 0 : tip,
            total: orderTotal,
          })
        ).status;
      } catch (err) {
        // A lost response may still have written the payment: look for its id before reporting a failure.
        const fresh = await getOrder(checkId).catch(() => null);
        const stored = fresh?.payments?.find((p) => payments.some((n) => n.id === p.id));
        if (!fresh || !stored) {
          console.error("Failed to record payment:", err);
          setPaymentMsg(t("checkout.paymentConflict"));
          await refreshChecks();
          return;
        }
        setPaymentMsg(t("checkout.paymentAlreadyRecorded"));
        status = fresh.status === "paid" ? "paid" : "partial";
      }
      paymentAttemptId.current = null;
      if (status === "paid") {
        resetSplitPayment();
        setProofFile(null);
        setProofMsg(null);
        setShowCheckout(false);
        clearCart();
        await loadData();
        // Customer copy + restaurant copy. Failure doesn't undo the payment.
        await printSaleReceipt(checkId, hasCash);
      } else {
        // Balance remains: keep the check (and its table) open, show the new balance, no receipt yet.
        // The next payment chooses its own tip.
        setCashAmountInput("");
        setCardAmountInput("");
        setTipInput("");
        setTipPct(null);
        setCustomPctMode(false);
        setCustomPctInput("");
        setAmountReceived("");
        await refreshChecks();
        if (hasCash) await openCashDrawer();
      }
    } catch (err) {
      console.error("Failed to record payment:", err);
    } finally {
      setSubmitting(false);
    }
  }
  /** Send the current itemized check to the register thermal printer. */
  async function printCheck() {
    if (cart.length === 0 || printingCheck) return;
    if (!canUsePrintAgent()) {
      setReceiptMsg({ ok: false, text: t("checkout.printTabletOnly") });
      return;
    }

    // Same layout as the paid receipt (see buildSaleTicket "check"). An already part-paid check prints as stored,
    // with its payments and balance due; otherwise the current cart is printed with no tip.
    const base: Order = activeCheck ?? {
      id: "",
      createdAt: new Date().toISOString(),
      tableLabel: selectedTable ?? "",
      server: user?.name || user?.email || "",
      items: [],
      subtotal: 0,
      tax: 0,
      tip: 0,
      total: 0,
      processingFee: 0,
      netAmount: 0,
      status: "open",
      paymentMethod: "cash",
      notes: "",
    } as Order;
    const checkOrder: Order = itemsLocked
      ? base
      : { ...base, tableLabel: base.tableLabel || selectedTable || "", items: cart, subtotal, tax, tip: 0, total: checkBase, currency: "MXN" };
    const checkJob = buildSaleTicket(checkOrder, t, { cashier: user?.name || user?.email || "", exchangeRate: rate?.rate }, "check");
    setPrintingCheck(true);
    setReceiptMsg(null);
    try {
      const result = await printAgent.print(checkJob);
      if (!result.ok) {
        throw new Error(printerErrorText(result));
      }
      setReceiptMsg({ ok: true, text: t("checkout.printBankInfoSent") });
    } catch (err) {
      console.error("Failed to print check:", err);
      setReceiptMsg({ ok: false, text: err instanceof Error ? err.message : t("printer.errNetwork") });
    } finally {
      setPrintingCheck(false);
    }
  }

  /** Close the checkout dialog and clear pending transfer evidence. */
  function closeCheckout() {
    setShowCheckout(false);
    setPaymentMsg(null);
    setProofFile(null);
    setProofMsg(null);
  }

  async function handleUpdateStatus(order: Order, status: OrderStatus) {
    try {
      await updateOrderStatus(order.id, status, order.paymentMethod);
      await loadData();
    } catch (err) {
      console.error("Failed to update order:", err);
    }
  }

  async function handleDeleteOrder(order: Order) {
    if (!confirm(t("checkout.confirmDelete"))) return;
    try {
      await deleteOrder(order.id);
      await loadData();
    } catch (err) {
      console.error("Failed to delete order:", err);
    }
  }

  function formatDate(iso: string): string {
    if (!iso) return "";
    return new Date(iso).toLocaleString(lang, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  // Today's paid cash orders (local day), for the end-of-day cash count.
  const cashToday = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    // Each cash payment counts on the day it was taken (paid and partially paid orders). The order's tip
    // goes with its final payment.
    let count = 0;
    let sales = 0;
    let tips = 0;
    for (const o of orders) {
      if (o.status !== "paid" && o.status !== "partial") continue;
      const payments = paymentsOf(o);
      // Per-payment tips are on top of the amount. Any remaining order-level tip (single payment, or a split
      // started before per-payment tips) is inside the final payment's amount.
      const perPaymentTips = payments.reduce((s, p) => s + (p.tip ?? 0), 0);
      const orderTip = Math.max(Math.round(((o.tip ?? 0) - perPaymentTips) * 100) / 100, 0);
      payments.forEach((p, i) => {
        if (p.method !== "cash" || new Date(p.paidAt || o.createdAt).getTime() < start.getTime()) return;
        const tip = o.status === "paid" && i === payments.length - 1 ? orderTip : 0;
        count += 1;
        sales += p.amount - tip;
        tips += tip + (p.tip ?? 0);
      });
    }
    return { count, sales, tips, total: sales + tips };
  }, [orders]);

  // CurrencyInput reports formatted strings like "$1,234.00"; strip to a number.
  const parseMoneyInput = (v: string) => parseFloat(v.replace(/[^0-9.]/g, "")) || 0;
  // Today's paid non-cash orders (card + bank transfer). These go to the bank,
  // not the drawer, so they're reported alongside the cash count but never
  // included in the expected cash.
  const bankToday = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    // Each card/transfer payment counts on the day it was taken (paid and partially paid orders).
    const todays: OrderPayment[] = [];
    for (const o of orders) {
      if (o.status !== "paid" && o.status !== "partial") continue;
      for (const p of paymentsOf(o)) {
        if ((p.method === "card" || p.method === "transfer") && new Date(p.paidAt || o.createdAt).getTime() >= start.getTime()) {
          todays.push(p);
        }
      }
    }
    const sum = (list: OrderPayment[], f: (p: OrderPayment) => number) =>
      list.reduce((s, p) => s + f(p), 0);
    const card = todays.filter((p) => p.method === "card");
    const transfer = todays.filter((p) => p.method === "transfer");
    return {
      cardCount: card.length,
      cardTotal: sum(card, paymentChargeOf),
      cardFees: sum(card, (p) => p.processingFee ?? 0),
      cardNet: sum(card, (p) => p.netAmount ?? paymentChargeOf(p)),
      transferCount: transfer.length,
      transferTotal: sum(transfer, (p) => p.amount),
      total: sum(todays, paymentChargeOf),
    };
  }, [orders]);

  const expectedCash = parseMoneyInput(openingFloat) + cashToday.total;
  const cashDifference = parseMoneyInput(countedCash) - expectedCash;

  /** Print a cash reconciliation on the register thermal printer via the Print Agent. */
  async function printReconciliation(rec: CashReconciliation) {
    const diff = rec.difference;
    const balanced = Math.abs(diff) < 0.005;
    const diffLabel = balanced
      ? t("checkout.balanced")
      : diff > 0
        ? t("checkout.over")
        : t("checkout.short");
    const row = (label: string, value: string) => {
      const safeLabel = toPrinterText(label);
      const safeValue = toPrinterText(value);
      const gap = PRINT_COLUMNS - safeLabel.length - safeValue.length;
      return gap > 0 ? `${safeLabel}${" ".repeat(gap)}${safeValue}` : `${safeLabel} ${safeValue}`;
    };
    const comments = rec.comments.trim();
    const evidence = rec.evidence ?? [];
    const lines = [
      { text: "CORAL", align: "center" as const, bold: true, size: 2 as const },
      { text: "REEF & BEEF", align: "center" as const, bold: true, size: 2 as const },
      "",
      { text: toPrinterText(t("checkout.cashReconciliation")), align: "center" as const, bold: true },
      { text: toPrinterText(`${formatDate(rec.createdAt)} - ${rec.cashOrderCount} ${t("checkout.ordersLabel")}`), align: "center" as const },
      "-".repeat(PRINT_COLUMNS),
      row(t("checkout.openingFloat"), formatMoney(rec.openingFloat)),
      row(t("checkout.cashSales"), formatMoney(rec.cashSales)),
      row(t("checkout.cashTips"), formatMoney(rec.cashTips)),
      { text: row(t("checkout.expectedCash"), formatMoney(rec.expectedCash)), bold: true },
      row(t("checkout.countedCash"), formatMoney(rec.countedCash)),
      { text: row(diffLabel, formatMoney(Math.abs(diff))), bold: true },
      "",
      { text: toPrinterText(t("checkout.bankTransactions")), align: "center" as const, bold: true },
      row(`${t("checkout.cardSales")} (${rec.cardCount})`, formatMoney(rec.cardTotal)),
      row(t("checkout.processingFee"), `- ${formatMoney(rec.cardFees)}`),
      row(`${t("checkout.transferSales")} (${rec.transferCount})`, formatMoney(rec.transferTotal)),
      { text: row(t("checkout.totalBank"), formatMoney(rec.bankTotal)), bold: true },
      ...(comments ? ["", `${toPrinterText(t("checkout.comments"))}:`, ...wrapPrintText(toPrinterText(comments))] : []),
      ...(evidence.length ? ["", `${toPrinterText(t("checkout.evidence"))} (${evidence.length}):`, ...evidence.flatMap((item) => wrapPrintText(toPrinterText(item.name)))] : []),
      "",
      "-".repeat(PRINT_COLUMNS),
      { text: toPrinterText(rec.createdBy), align: "center" as const },
      ...(rec.reviewedBy ? [{ text: toPrinterText(`${t("checkout.reviewedBy")}: ${rec.reviewedBy}`), align: "center" as const }, { text: toPrinterText(formatDate(rec.reviewedAt || "")), align: "center" as const }] : []),
    ];
    const result = await printAgent.print({ printer: "register", lines, feed: 5, cut: true });
    if (!result.ok) {
      const reason = printerErrorText(result);
      console.error("Failed to print cash reconciliation:", reason);
      alert(reason);
    }
  }

  /** Save today's reconciliation so other managers can review it, then print. */
  async function saveAndPrintReconciliation() {
    setReconcileSaving(true);
    try {
      // Upload attached evidence first so the record only references stored files.
      const evidence: CashEvidence[] = [];
      for (const file of evidenceFiles) {
        const key = await uploadCorteEvidence(file);
        evidence.push({
          key,
          name: file.name,
          contentType: file.type || "application/octet-stream",
        });
      }
      const saved = await saveCashReconciliation({
        evidence,
        createdBy: user?.name || user?.email || "",
        openingFloat: parseMoneyInput(openingFloat),
        cashSales: cashToday.sales,
        cashTips: cashToday.tips,
        expectedCash,
        countedCash: parseMoneyInput(countedCash),
        difference: cashDifference,
        cashOrderCount: cashToday.count,
        cardCount: bankToday.cardCount,
        cardTotal: bankToday.cardTotal,
        cardFees: bankToday.cardFees,
        transferCount: bankToday.transferCount,
        transferTotal: bankToday.transferTotal,
        bankTotal: bankToday.total,
        comments: reconcileComments.trim(),
      });
      setReconciliations((prev) => [saved, ...prev]);
      // Reset the form for the next corte and show it in the history list.
      setOpeningFloat("");
      setCountedCash("");
      setReconcileComments("");
      setEvidenceFiles([]);
      setReconcileView("history");
      setExpandedCorte(saved.id);
      await printReconciliation(saved);
    } catch (err) {
      console.error("Failed to save cash reconciliation:", err);
      alert(t("checkout.corteSaveError"));
    } finally {
      setReconcileSaving(false);
    }
  }

  /** Open the dialog and load saved cortes for review. */
  async function openReconcile() {
    setShowReconcile(true);
    try {
      setReconciliations(await fetchCashReconciliations());
    } catch (err) {
      console.error("Failed to load cash reconciliations:", err);
    }
  }

  /** Add picked files (max 10 MB each) to the pending evidence list. */
  function addEvidenceFiles(list: FileList | null) {
    if (!list) return;
    const MAX_BYTES = 10 * 1024 * 1024;
    const picked = Array.from(list).filter((f) => f.size <= MAX_BYTES);
    if (picked.length < list.length) alert(t("checkout.evidenceTooLarge"));
    setEvidenceFiles((prev) => [...prev, ...picked]);
    // Allow re-picking the same file later.
    if (evidenceInputRef.current) evidenceInputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  }

  /** Open a saved evidence file in a new tab via a short-lived signed URL. */
  async function openEvidence(ev: CashEvidence) {
    // Open the tab inside the click, then point it at the URL (avoids popup blocking).
    const w = window.open("", "_blank");
    try {
      const url = await getObjectUrl(ev.key);
      if (w) w.location.href = url;
    } catch (err) {
      w?.close();
      console.error("Failed to open evidence:", err);
    }
  }

  /** A manager marks a saved corte as reviewed. */
  async function reviewCorte(rec: CashReconciliation) {
    const reviewer = user?.name || user?.email || "";
    try {
      const reviewedAt = await markCashReconciliationReviewed(rec.id, reviewer);
      setReconciliations((prev) =>
        prev.map((r) =>
          r.id === rec.id ? { ...r, reviewedBy: reviewer, reviewedAt } : r
        )
      );
    } catch (err) {
      console.error("Failed to mark corte reviewed:", err);
    }
  }

  function formatDay(iso: string): string {
    if (!iso) return "";
    return new Date(iso).toLocaleDateString(lang, {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  }

  function statusBadge(status: OrderStatus) {
    if (status === "paid")
      return <Badge variant="default">{t("checkout.statusPaid")}</Badge>;
    if (status === "cancelled")
      return <Badge variant="destructive">{t("checkout.statusCancelled")}</Badge>;
    if (status === "partial")
      return <Badge variant="secondary">{t("checkout.statusPartial")}</Badge>;
    return <Badge variant="outline">{t("checkout.statusOpen")}</Badge>;
  }

  return (
    <div className="page">
      {!showCheckout && (
      <>
      <div className="page-header flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1>{t("checkout.title")}</h1>
          <p className="page-subtitle">{t("checkout.subtitle")}</p>
        </div>
        {/* Wraps onto extra rows on narrow screens (tablet portrait) instead of overflowing. */}
        <div style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: 8 }}>
          <Button variant="outline" onClick={openRateDialog}>
            <DollarSign data-icon="inline-start" />
            {t("checkout.exchangeRateButton")}:{" "}
            {rate ? rate.rate.toFixed(2) : t("checkout.exchangeRateNotSet")}
          </Button>
          <Button variant="outline" onClick={openCashDrawer}>
            <Inbox data-icon="inline-start" />
            {t("checkout.openDrawer")}
          </Button>
          <Button variant="outline" onClick={openReconcile}>
            <Banknote data-icon="inline-start" />
            {t("checkout.cashReconciliation")}
          </Button>
          <Button variant="outline" onClick={() => setShowOrders(true)}>
            <Receipt data-icon="inline-start" />
            {t("checkout.recentOrders")}
          </Button>
        </div>
      </div>

      {receiptMsg && (
        <p
          role="status"
          className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${
            receiptMsg.ok
              ? "border-emerald-600 bg-emerald-50 text-emerald-800"
              : "border-destructive text-destructive"
          }`}
        >
          <span className="min-w-0 flex-1 break-words">{receiptMsg.text}</span>
          {!receiptMsg.ok && receiptMsg.orderId && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const id = receiptMsg.orderId!;
                setReceiptMsg(null);
                printSaleReceipt(id);
              }}
            >
              <Printer data-icon="inline-start" />
              {t("saleTicket.retry")}
            </Button>
          )}
          <Button type="button" variant="ghost" size="icon-sm" onClick={() => setReceiptMsg(null)} aria-label={t("checkout.cancel")}>
            <X />
          </Button>
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(360px,.72fr)_minmax(440px,1.28fr)] lg:items-start">
        {/* Active checks */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-col gap-2 rounded-xl border border-input bg-[var(--surface)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <Label className="mb-0">{t("checkout.activeChecks")}</Label>
                <span className="text-xs text-[var(--text-muted)]">
                  {mergeMode ? t("checkout.mergeHint") : t("checkout.activeChecksHint")}
                </span>
              </div>
              <div className="flex items-center gap-3">
                {checkSaving && (
                  <span className="flex items-center gap-1 text-xs text-[var(--text-muted)]">
                    <Loader2 size={12} className="animate-spin" />
                    {t("checkout.savingCheck")}
                  </span>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMergeMode((active) => !active);
                    setMergeSelection([]);
                  }}
                >
                  {mergeMode ? t("checkout.cancel") : t("checkout.mergeChecks")}
                </Button>
                {!mergeMode && (
                  <Button variant="outline" size="sm" disabled={!currentCheckId || itemsLocked} onClick={() => setShowSplit(true)}>
                    {t("checkout.splitCheck")}
                  </Button>
                )}
                {mergeMode && (
                  <Button size="sm" onClick={mergeSelectedChecks} disabled={mergeSelection.length < 2 || mergingChecks}>
                    {mergingChecks ? t("checkout.mergingChecks") : t("checkout.mergeSelected", { n: String(mergeSelection.length) })}
                  </Button>
                )}
              </div>
            </div>
            {loading ? (
              <p className="text-sm text-[var(--text-muted)]">{t("checkout.loading")}</p>
            ) : openChecks.length === 0 ? (
              <p className="rounded-lg border border-dashed border-input bg-[var(--surface-muted)] px-3 py-6 text-center text-sm text-[var(--text-muted)]">
                {t("checkout.noActiveChecks")}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {openChecks.map((order) => {
                  const selected = mergeSelection.includes(order.id);
                  const active = currentCheckId === order.id;
                  const label = order.customerName || order.splitLabel || (order.serviceType === "takeout" ? t("orders.takeout") : tableName(t, order.tableLabel));
                  return (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => mergeMode ? toggleMergeSelection(order.id) : selectActiveCheck(order)}
                    aria-pressed={mergeMode ? selected : active}
                    className={
                      "relative flex min-h-24 flex-col items-start rounded-lg border p-3 text-left text-sm transition-colors " +
                      ((mergeMode ? selected : active)
                        ? "border-transparent bg-primary text-primary-foreground"
                        : "border-input hover:bg-[var(--surface-muted)]")
                    }
                  >
                    {mergeMode && <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded border border-current text-xs">{selected ? "✓" : ""}</span>}
                    <span className="max-w-full truncate pr-6 font-medium">{label}</span>
                    <span className="mt-1 text-xs opacity-80">
                      {t("checkout.table")}: {order.tableLabel ? tableName(t, order.tableLabel) : "—"}
                    </span>
                    <span className="mt-1 text-xs opacity-80">{order.saleCode || order.id}</span>
                    <span className="mt-auto pt-2 text-sm font-semibold">{formatMoney(order.total)}</span>
                    {order.status === "partial" && (
                      <span className="text-xs font-medium">
                        {t("checkout.balanceDueBadge", { amount: formatMoney(balanceDue(order)) })}
                      </span>
                    )}
                    <span className="text-xs opacity-80">{order.items.reduce((count, item) => count + item.quantity, 0)} {t("checkout.itemsLabel")}</span>
                  </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Cart */}
        <div className="flex h-fit min-w-0 flex-col gap-3 rounded-xl border border-input bg-[var(--surface)] p-4 lg:sticky lg:top-4">
          <div className="flex items-center gap-2">
            <ShoppingCart size={18} className="text-primary" />
            <h2 className="text-base font-semibold">
              {currentCheckId
                ? openChecks.find((order) => order.id === currentCheckId)?.customerName ||
                  openChecks.find((order) => order.id === currentCheckId)?.splitLabel ||
                  (openChecks.find((order) => order.id === currentCheckId)?.serviceType === "takeout"
                    ? t("orders.takeout")
                    : selectedTable ? tableName(t, selectedTable) : t("checkout.currentOrder"))
                : t("checkout.currentOrder")}
            </h2>
            {itemCount > 0 && <Badge variant="secondary">{itemCount}</Badge>}
          </div>

          {cart.length === 0 ? (
            <p className="py-6 text-center text-sm text-[var(--text-muted)]">
              {t("checkout.emptyCart")}
            </p>
          ) : (
            <div className="flex flex-col divide-y divide-[var(--border)]">
              {cart.map((line) => (
                <div key={line.menuItemId} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{line.name}</p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {formatMoney(line.unitPrice)} × {line.quantity}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => changeQuantity(line.menuItemId, -1)}
                      disabled={itemsLocked}
                      aria-label={t("checkout.decrease")}
                    >
                      <Minus />
                    </Button>
                    <span className="w-5 text-center text-sm">{line.quantity}</span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => changeQuantity(line.menuItemId, 1)}
                      disabled={itemsLocked}
                      aria-label={t("checkout.increase")}
                    >
                      <Plus />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => removeLine(line.menuItemId)}
                      disabled={itemsLocked}
                      aria-label={t("checkout.remove")}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  <span className="w-20 text-right text-sm font-medium">
                    {formatMoney(line.unitPrice * line.quantity)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {cart.length > 0 && (
            <>
              <div className="flex flex-col gap-1 border-t border-[var(--border)] pt-3 text-sm">
                <div className="flex justify-between text-[var(--text-muted)]">
                  <span>{t("checkout.subtotal")}</span>
                  <span>{formatMoney(subtotal)}</span>
                </div>
                <div className="flex justify-between text-base font-semibold">
                  <span>{t("checkout.total")}</span>
                  <span>{formatMoney(orderTotal)}</span>
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={clearCart}>
                  {t("checkout.clear")}
                </Button>
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={printCheck}
                  disabled={printingCheck || !canUsePrintAgent()}
                  title={canUsePrintAgent() ? undefined : t("checkout.printTabletOnly")}
                >
                  <Printer data-icon="inline-start" />
                  {printingCheck ? t("checkout.printingBankInfo") : t("checkout.printCheck")}
                </Button>
                <Button className="flex-1" onClick={() => setShowCheckout(true)}>
                  {t("checkout.checkout")}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>

      </>
      )}
      {showCheckout && (
        <div className="mx-auto w-full max-w-6xl [&_input:not([type=checkbox])]:border-[var(--outline-border)] [&_input:not([type=checkbox])]:bg-[var(--input-bg)] [&_select]:border-[var(--outline-border)] [&_select]:bg-[var(--input-bg)] [&_textarea]:border-[var(--outline-border)] [&_textarea]:bg-[var(--input-bg)]">
          <div className="mb-4 flex items-center gap-3">
            <Button variant="outline" size="sm" onClick={closeCheckout}>
              <ArrowLeft data-icon="inline-start" />
              {t("checkout.back")}
            </Button>
            <h1 className="m-0">{t("checkout.completeOrder")}</h1>
          </div>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="grid gap-4">
            <div className="rounded-xl border border-input bg-[var(--surface)] p-4 text-sm">
            <div>
              <p className="mb-1 text-xs font-medium">{t("checkout.itemsSold")}</p>
              <div className="max-h-64 divide-y divide-[var(--border)] overflow-y-auto">
                {cart.map((line) => (
                  <div key={line.menuItemId} className="flex items-start justify-between gap-2 py-1.5">
                    <span className="min-w-0 flex-1">
                      <span className="text-[var(--text-muted)]">{line.quantity} ×</span> {line.name}
                    </span>
                    <span className="shrink-0">{formatMoney(line.unitPrice * line.quantity)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-3 border-t border-[var(--border)] pt-3">
              <div className="flex justify-between text-[var(--text-muted)]">
                <span>{t("checkout.subtotal")}</span>
                <span>{formatMoney(subtotal)}</span>
              </div>
              {!splitMode && (
                <div className="flex justify-between text-[var(--text-muted)]">
                  <span>{t("checkout.tip")}</span>
                  <span>{formatMoney(tip)}</span>
                </div>
              )}
              <div className="mt-1 flex justify-between border-t border-[var(--border)] pt-1 text-base font-semibold">
                <span>{t("checkout.total")}</span>
                <span>{formatMoney(orderTotal)}</span>
              </div>
              {itemsLocked && (
                <>
                  <div className="flex justify-between text-[var(--text-muted)]">
                    <span>{t("checkout.amountPaidSoFar")}</span>
                    <span>{formatMoney(paidSoFar)}</span>
                  </div>
                  <div className="flex justify-between font-semibold">
                    <span>{t("checkout.balanceRemaining")}</span>
                    <span>{formatMoney(balance)}</span>
                  </div>
                  <div className="mt-2 border-t border-[var(--border)] pt-2">
                    <p className="mb-1 text-xs font-medium">{t("checkout.paymentsRecorded")}</p>
                    {(activeCheck?.payments ?? []).map((p) => (
                      <div key={p.id} className="flex justify-between text-xs text-[var(--text-muted)]">
                        <span>
                          {p.method === "card" ? t("checkout.payCard") : t("checkout.payCash")} · {formatDate(p.paidAt)}
                        </span>
                        <span>
                          {formatMoney(p.amount)}
                          {(p.tip ?? 0) > 0 && ` + ${t("checkout.tip").toLowerCase()} ${formatMoney(p.tip ?? 0)}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            </div>
            <div className="rounded-xl border border-input bg-[var(--surface)] p-4 grid gap-4">
            <fieldset disabled={itemsLocked && !splitMode} className="m-0 grid min-w-0 gap-2 border-0 p-0">
              <Label>{splitMode ? t("checkout.paymentTip") : t("checkout.tip")}</Label>
              <div className="flex flex-wrap gap-2">
                {[10, 15, 20].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      setCustomPctMode(false);
                      setCustomPctInput("");
                      setTipPercent(pct / 100);
                    }}
                    className={
                      "flex-1 rounded-lg border px-2 py-1.5 text-sm transition-colors " +
                      (!customPctMode && tipPercentActive === pct
                        ? "border-transparent bg-primary text-primary-foreground"
                        : "border-input hover:bg-[var(--surface-muted)]")
                    }
                  >
                    {pct}%
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setCustomPctMode(true);
                    // Seed from the current implied % if there is one.
                    if (tipBase > 0 && tip > 0 && !customPctInput) {
                      setCustomPctInput(
                        String(Math.round((tip / tipBase) * 1000) / 10)
                      );
                    }
                  }}
                  className={
                    "flex-1 rounded-lg border px-2 py-1.5 text-sm transition-colors " +
                    (customPctMode
                      ? "border-transparent bg-primary text-primary-foreground"
                      : "border-input hover:bg-[var(--surface-muted)]")
                  }
                >
                  {t("checkout.customPercent")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomPctMode(false);
                    setCustomPctInput("");
                    setTipInput("");
                    setTipPct(null);
                  }}
                  className={
                    "flex-1 rounded-lg border px-2 py-1.5 text-sm transition-colors " +
                    (!customPctMode && tip <= 0
                      ? "border-transparent bg-primary text-primary-foreground"
                      : "border-input hover:bg-[var(--surface-muted)]")
                  }
                >
                  {t("checkout.noTip")}
                </button>
              </div>

              {customPctMode && (
                <div className="relative">
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    value={customPctInput}
                    onChange={(e) => applyCustomPercent(e.target.value)}
                    placeholder={t("checkout.customPercentPlaceholder")}
                    className="h-8 w-full rounded-lg border border-input bg-transparent pl-2.5 pr-7 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-[var(--text-muted)]">
                    %
                  </span>
                </div>
              )}

              <CurrencyInput
                value={tipPct !== null ? (tip > 0 ? String(tip) : "") : tipInput}
                onChange={(v) => {
                  // A manual peso amount overrides the percentage.
                  setCustomPctMode(false);
                  setCustomPctInput("");
                  setTipPct(null);
                  setTipInput(v);
                }}
                step={10}
                placeholder={t("checkout.customTip")}
              />
              {itemsLocked && !splitMode && (
                <p className="text-xs text-[var(--text-muted)]">{t("checkout.tipLockedAfterPayment")}</p>
              )}
            </fieldset>
            <div className="grid gap-2">
              <Label>{t("checkout.notes")}</Label>
              <textarea
                className="w-full min-h-[70px] rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 resize-y"
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder={t("checkout.notesPlaceholder")}
              />
            </div>
            </div>
            </div>
            <div className="grid gap-4">
            <div className="rounded-xl border border-input bg-[var(--surface)] p-4 grid gap-4">
            <div className="grid gap-1.5">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={splitMode}
                  disabled={itemsLocked || !online}
                  onChange={(e) => {
                    setSplitMode(e.target.checked);
                    setCashAmountInput("");
                    setCardAmountInput("");
                    setPaymentMsg(null);
                    // Only cash and card can be combined.
                    if (e.target.checked && paymentMethod !== "cash" && paymentMethod !== "card") {
                      setPaymentMethod("cash");
                    }
                  }}
                />
                {t("checkout.splitPayment")}
              </label>
              <p className="text-xs text-[var(--text-muted)]">
                {online ? t("checkout.splitPaymentHint") : t("checkout.splitOffline")}
              </p>
            </div>
            {splitMode && (
              <div className="grid gap-1.5 border-t border-[var(--border)] pt-3 text-sm">
                <div className="flex justify-between text-[var(--text-muted)]">
                  <span>{t("checkout.balanceRemaining")}</span>
                  <span>{formatMoney(balance)}</span>
                </div>
                <div className="flex justify-between text-[var(--text-muted)]">
                  <span>{t("checkout.paymentTip")}</span>
                  <span>{formatMoney(paymentTip)}</span>
                </div>
                <div className="flex justify-between border-t border-[var(--border)] pt-1.5 font-semibold">
                  <span>{t("checkout.balanceWithTip")}</span>
                  <span>{formatMoney(balanceWithTip)}</span>
                </div>
                <div className="flex justify-between text-[var(--text-muted)]">
                  <span>{t("checkout.splitAllocated")}</span>
                  <span>{formatMoney(splitAllocated)}</span>
                </div>
                <div className="flex justify-between pl-4 text-xs text-[var(--text-muted)]">
                  <span>{t("checkout.payCash")}</span>
                  <span>{formatMoney(cashAmountParsed)}</span>
                </div>
                <div className="flex justify-between pl-4 text-xs text-[var(--text-muted)]">
                  <span>{t("checkout.payCard")}</span>
                  <span>{formatMoney(cardAmountParsed)}</span>
                </div>
                <div className="flex justify-between font-semibold">
                  <span>{t("checkout.splitUnallocated")}</span>
                  <span>{formatMoney(Math.max(Math.round((balanceWithTip - splitAllocated) * 100) / 100, 0))}</span>
                </div>
                {(cashAmountInput || cardAmountInput) && !splitCheck.ok && (
                  <p role="status" className="text-xs text-destructive">{t(splitErrorKey(splitCheck.reason))}</p>
                )}
              </div>
            )}
            {!splitMode && (
            <div className="grid gap-2">
              <Label>{t("checkout.paymentMethod")}</Label>
              <select
                className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                value={paymentMethod}
                onChange={(e) => {
                  const method = e.target.value as PaymentMethod;
                  setPaymentMethod(method);
                  // USD is cash-only; card payments are charged in MXN.
                  if (method !== "cash") {
                    setCurrency("MXN");
                    setAmountReceived("");
                  }
                }}
              >
                <option value="cash">{t("checkout.payCash")}</option>
                <option value="card">{t("checkout.payCard")}</option>
                {!splitMode && <option value="transfer">{t("checkout.payTransfer")}</option>}
                {!splitMode && <option value="courtesy">{t("checkout.payCourtesy")}</option>}
                {!splitMode && <option value="other">{t("checkout.payOther")}</option>}
              </select>
            </div>
            )}

            </div>
            <div className={splitMode ? "grid items-start gap-4 md:grid-cols-2" : "grid gap-4"}>
            {(splitMode || paymentMethod === "cash") && (
              <div className="grid gap-3 rounded-xl border border-input bg-[var(--surface)] p-4">
                {splitMode && (
                  <div className="grid gap-1.5">
                    <Label className="mb-0 font-semibold">{t("checkout.payCash")} ({currency})</Label>
                    <CurrencyInput
                      value={cashAmountInput}
                      onChange={(v) => {
                        setCashAmountInput(v);
                        setPaymentMsg(null);
                      }}
                      step={50}
                      placeholder={t("checkout.splitCashAmount")}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const mxn = Math.max(Math.round((balanceWithTip - cardAmountParsed) * 100) / 100, 0);
                        setCashAmountInput(String(currency === "USD" && rate ? Math.round((mxn / rate.rate) * 100) / 100 : mxn));
                      }}
                    >
                      {t("checkout.splitUseRemaining")}
                    </Button>
                  </div>
                )}
                <div className="grid gap-1.5">
                  <Label>{t("checkout.currency")}</Label>
                  <select
                    className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                    value={currency}
                    onChange={(e) => {
                      setCurrency(e.target.value as Currency);
                      setAmountReceived("");
                      // The cash amount is typed in this currency, so a stale value would change meaning.
                      setCashAmountInput("");
                    }}
                  >
                    <option value="MXN">{t("checkout.currencyMXN")}</option>
                    <option value="USD">{t("checkout.currencyUSD")}</option>
                  </select>
                </div>
                {payingUsd && (
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-[var(--text-muted)]">
                      {t("checkout.exchangeRateLabel")}: {rate ? rate.rate.toFixed(2) : t("checkout.exchangeRateNotSet")}
                    </span>
                    <Button type="button" variant="outline" size="sm" onClick={openRateDialog}>
                      <DollarSign data-icon="inline-start" />
                      {t("checkout.exchangeRateButton")}
                    </Button>
                  </div>
                )}
                {usdNeedsRate && (
                  <p role="status" className="text-xs text-destructive">
                    {t("checkout.exchangeRateNeeded")}
                  </p>
                )}
                {!usdNeedsRate && cashActive && (
                  <>
                    {payingUsd && (
                      <>
                        <div className="flex justify-between text-sm font-semibold">
                          <span>{t("checkout.totalInCurrency", { currency })}</span>
                          <span>{formatCurrencyAmount(totalInCurrency)}</span>
                        </div>
                        <div className="flex justify-between text-sm font-semibold">
                          <span>{t("checkout.totalInCurrency", { currency: "MXN" })}</span>
                          <span>{formatMoney(cashCharge)}</span>
                        </div>
                      </>
                    )}
                    {!splitMode && (
                    <div className="grid gap-1.5">
                      <Label>{t("checkout.amountReceived")}</Label>
                      <CurrencyInput
                        value={amountReceived}
                        onChange={setAmountReceived}
                        step={payingUsd ? 5 : 50}
                        placeholder={formatCurrencyAmount(totalInCurrency)}
                      />
                    </div>
                    )}
                    {receivedShort ? (
                      <p role="status" className="text-xs text-destructive">
                        {t("checkout.amountShort")}
                      </p>
                    ) : (
                      received > 0 && (
                        <div className="flex justify-between text-sm font-semibold">
                          <span>{t("checkout.changeDue")}</span>
                          <span>{formatCurrencyAmount(changeDue)}</span>
                        </div>
                      )
                    )}
                  </>
                )}
              </div>
            )}

            {(splitMode || paymentMethod === "card") && (
              <div className="grid gap-2 rounded-xl border border-input bg-[var(--surface)] p-4">
                <div className="flex items-center gap-2">
                  <Label className="mb-0 font-semibold">{splitMode ? t("checkout.payCard") : t("checkout.cardPaymentTitle")}</Label>
                </div>
                {splitMode && (
                  <div className="grid gap-1.5">
                    <CurrencyInput
                      value={cardAmountInput}
                      onChange={(v) => {
                        setCardAmountInput(v);
                        setPaymentMsg(null);
                      }}
                      step={50}
                      placeholder={t("checkout.splitCardAmount")}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setCardAmountInput(String(Math.max(Math.round((balanceWithTip - cashAmountParsed) * 100) / 100, 0)))}
                    >
                      {t("checkout.splitUseRemaining")}
                    </Button>
                  </div>
                )}
                {(!splitMode || cardActive) && (
                  <p className="text-xs text-[var(--text-muted)]">
                    {t("checkout.cardPaymentInstructions", { amount: formatMoney(cardCharge) })}
                  </p>
                )}
              </div>
            )}

            {paymentMethod === "transfer" && (
              <div className="grid gap-2 rounded-xl border border-input bg-[var(--surface)] p-4">
                <div className="flex items-center gap-2">
                  <Landmark size={16} className="text-primary" />
                  <Label className="mb-0">{t("checkout.transferTitle")}</Label>
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  {t("checkout.transferInstructions")}
                </p>
                <div className="grid gap-1.5 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">
                      {t("checkout.transferAccount")}
                    </span>
                    <span className="font-medium">{TRANSFER_DETAILS.account}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">
                      {t("checkout.transferBank")}
                    </span>
                    <span className="font-medium">{TRANSFER_DETAILS.bank}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)]">
                      {t("checkout.transferClabe")}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="font-mono font-medium tracking-wide">
                        {TRANSFER_DETAILS.clabe}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={copyClabe}
                        aria-label={t("checkout.copyClabe")}
                      >
                        {clabeCopied ? (
                          <Check className="text-emerald-500" />
                        ) : (
                          <Copy />
                        )}
                      </Button>
                    </span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={printBankInfo}
                  disabled={printingBank || !canUsePrintAgent()}
                  title={canUsePrintAgent() ? undefined : t("checkout.printTabletOnly")}
                >
                  <Printer data-icon="inline-start" />
                  {printingBank ? t("checkout.printingBankInfo") : t("checkout.printBankInfo")}
                </Button>
                {bankPrintMsg && (
                  <p
                    role="status"
                    className={`text-xs ${bankPrintMsg.ok ? "text-emerald-700" : "text-destructive"}`}
                  >
                    {bankPrintMsg.text}
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={pasteTransferProof}
                  disabled={submitting}
                >
                  <ClipboardPaste data-icon="inline-start" />
                  {transferProof ? t("checkout.replaceProof") : t("checkout.pasteProof")}
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => proofGalleryInputRef.current?.click()}
                    disabled={submitting}
                  >
                    <Paperclip data-icon="inline-start" />
                    {t("checkout.proofFromGallery")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => proofCameraInputRef.current?.click()}
                    disabled={submitting}
                  >
                    <Camera data-icon="inline-start" />
                    {t("checkout.proofFromCamera")}
                  </Button>
                </div>
                <input
                  ref={proofGalleryInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={onProofFilePicked}
                />
                <input
                  ref={proofCameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={onProofFilePicked}
                />
                {transferProof && (
                  <div className="flex items-start gap-2 rounded-lg border border-input bg-[var(--surface)] p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={transferProof.url}
                      alt={t("checkout.proofAlt")}
                      className="max-h-40 flex-1 rounded-md object-contain"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => {
                        if (!confirm(t("checkout.confirmRemoveProof"))) return;
                        setProofFile(null);
                        setProofMsg(null);
                      }}
                      aria-label={t("checkout.removeProof")}
                    >
                      <X />
                    </Button>
                  </div>
                )}
                {proofMsg && (
                  <p role="status" className={`text-xs ${proofMsg.ok ? "text-emerald-700" : "text-destructive"}`}>
                    {proofMsg.text}
                  </p>
                )}
                <p className="text-xs text-[var(--text-muted)]">{t("checkout.pasteProofHint")}</p>
              </div>
            )}
            </div>
            </div>
          </div>
          <div className="sticky bottom-3 mt-4 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-input bg-[var(--surface)] p-3 shadow-sm">
            <>
                {paymentMsg && (
                  <p role="status" className="mr-auto text-xs text-destructive">{paymentMsg}</p>
                )}
                {itemsLocked && currentCheckId && (
                  <Button variant="outline" onClick={() => printSaleReceipt(currentCheckId)} disabled={!canUsePrintAgent()}>
                    <Printer data-icon="inline-start" />
                    {t("checkout.printPartialReceipt")}
                  </Button>
                )}
                <Button variant="outline" onClick={closeCheckout}>
                  {t("checkout.cancel")}
                </Button>
                <Button
                  onClick={() => handleSubmitOrder()}
                  disabled={submitting || usdNeedsRate || receivedShort || splitInvalid || (splitMode && !online)}
                >
                  {submitting ? t("checkout.saving") : !splitMode && paymentMethod === "card" ? t("checkout.recordCardPayment") : t("checkout.recordPayment")}
                </Button>
              </>
          </div>
        </div>
      )}

      {/* Exchange rate dialog */}
      <Dialog open={showRate} onOpenChange={setShowRate}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto overscroll-contain sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("checkout.exchangeRateTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <p className="text-sm text-[var(--text-muted)]">{t("checkout.exchangeRateHint")}</p>
            <Label>{t("checkout.exchangeRateLabel")}</Label>
            <CurrencyInput value={rateInput} onChange={setRateInput} step={0.1} placeholder="18.00" />
            {rate && (
              <p className="text-xs text-[var(--text-muted)]">
                {t("checkout.exchangeRateUpdated", {
                  when: new Date(rate.updatedAt).toLocaleString(lang),
                  who: rate.updatedBy || "-",
                })}
              </p>
            )}
            {rateError && (
              <p role="status" className="text-xs text-destructive">
                {rateError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRate(false)}>
              {t("checkout.cancel")}
            </Button>
            <Button onClick={saveRate} disabled={rateSaving}>
              {rateSaving ? t("checkout.saving") : t("checkout.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Split-check dialog */}
      {selectedTable && (
        <SplitCheckDialog
          open={showSplit}
          onOpenChange={setShowSplit}
          tableLabel={selectedTable}
          items={cart}
          formatMoney={formatMoney}
          onConfirm={handleSplitConfirm}
          t={t}
        />
      )}

      {/* Cash reconciliation dialog */}
      <Dialog open={showReconcile} onOpenChange={setShowReconcile}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto overscroll-contain sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("checkout.cashReconciliation")}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-[var(--text-muted)]">
            {formatDay(new Date().toISOString())} · {cashToday.count}{" "}
            {t("checkout.ordersLabel")}
          </p>

          {/* Switch between filling in a new corte and reviewing saved ones */}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={reconcileView === "new" ? "default" : "outline"}
              onClick={() => setReconcileView("new")}
            >
              {t("checkout.newCorte")}
            </Button>
            <Button
              size="sm"
              variant={reconcileView === "history" ? "default" : "outline"}
              onClick={() => setReconcileView("history")}
            >
              {t("checkout.savedCortes")} ({reconciliations.length})
            </Button>
          </div>

          {reconcileView === "history" ? (
            <div className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto">
              {reconciliations.length === 0 && (
                <p className="py-6 text-center text-sm text-[var(--text-muted)]">
                  {t("checkout.noCortes")}
                </p>
              )}
              {reconciliations.map((rec) => {
                const balanced = Math.abs(rec.difference) < 0.005;
                const expanded = expandedCorte === rec.id;
                return (
                  <div
                    key={rec.id}
                    className="rounded-xl border border-input bg-[var(--surface)] p-3 text-sm"
                  >
                    <button
                      type="button"
                      className="flex w-full items-center justify-between text-left"
                      onClick={() => setExpandedCorte(expanded ? null : rec.id)}
                    >
                      <span>
                        <span className="font-medium">{formatDate(rec.createdAt)}</span>
                        <span className="block text-xs text-[var(--text-muted)]">
                          {rec.createdBy}
                        </span>
                      </span>
                      <span className="flex flex-col items-end">
                        <span
                          className={`font-semibold ${balanced ? "text-primary" : "text-destructive"}`}
                        >
                          {balanced
                            ? t("checkout.balanced")
                            : `${rec.difference > 0 ? t("checkout.over") : t("checkout.short")} ${formatMoney(Math.abs(rec.difference))}`}
                        </span>
                        <span className="text-xs text-[var(--text-muted)]">
                          {rec.reviewedBy
                            ? `${t("checkout.reviewedBy")}: ${rec.reviewedBy}`
                            : t("checkout.pendingReview")}
                        </span>
                      </span>
                    </button>

                    {expanded && (
                      <div className="mt-2 border-t border-[var(--border)] pt-2">
                        {(
                          [
                            [t("checkout.openingFloat"), rec.openingFloat],
                            [t("checkout.cashSales"), rec.cashSales],
                            [t("checkout.cashTips"), rec.cashTips],
                            [t("checkout.expectedCash"), rec.expectedCash],
                            [t("checkout.countedCash"), rec.countedCash],
                            [`${t("checkout.cardSales")} (${rec.cardCount})`, rec.cardTotal],
                            [`${t("checkout.transferSales")} (${rec.transferCount})`, rec.transferTotal],
                            [t("checkout.totalBank"), rec.bankTotal],
                          ] as [string, number][]
                        ).map(([label, value]) => (
                          <div key={label} className="flex justify-between">
                            <span className="text-[var(--text-muted)]">{label}</span>
                            <span>{formatMoney(value)}</span>
                          </div>
                        ))}
                        {rec.comments && (
                          <p className="mt-2 whitespace-pre-wrap text-xs">
                            <strong>{t("checkout.comments")}:</strong> {rec.comments}
                          </p>
                        )}
                        {(rec.evidence ?? []).length > 0 && (
                          <div className="mt-2 flex flex-col gap-1">
                            <span className="text-xs font-semibold">{t("checkout.evidence")}</span>
                            {(rec.evidence ?? []).map((ev) => (
                              <button
                                key={ev.key}
                                type="button"
                                className="flex items-center gap-1 text-left text-xs text-primary underline"
                                onClick={() => openEvidence(ev)}
                              >
                                <Paperclip size={12} />
                                <span className="truncate">{ev.name}</span>
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="mt-2 flex justify-end gap-2">
                          {!rec.reviewedBy && (
                            <Button size="sm" variant="outline" onClick={() => reviewCorte(rec)}>
                              <CheckCircle2 data-icon="inline-start" />
                              {t("checkout.markReviewed")}
                            </Button>
                          )}
                          <Button size="sm" variant="outline" onClick={() => printReconciliation(rec)}>
                            <Printer data-icon="inline-start" />
                            {t("checkout.print")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Label>{t("checkout.openingFloat")}</Label>
              <CurrencyInput
                value={openingFloat}
                onChange={setOpeningFloat}
                step={50}
                placeholder="0.00"
              />
            </div>

            <div className="rounded-xl border border-input bg-[var(--surface-muted)] p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">{t("checkout.cashSales")}</span>
                <span>{formatMoney(cashToday.sales)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">{t("checkout.cashTips")}</span>
                <span>{formatMoney(cashToday.tips)}</span>
              </div>
              <div className="mt-1 flex justify-between border-t border-[var(--border)] pt-1 font-semibold">
                <span>{t("checkout.expectedCash")}</span>
                <span>{formatMoney(expectedCash)}</span>
              </div>
            </div>

            {/* Bank transactions: card + transfer sales (not part of the drawer) */}
            <div className="rounded-xl border border-input bg-[var(--surface-muted)] p-3 text-sm">
              <div className="mb-1 font-semibold">{t("checkout.bankTransactions")}</div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">
                  {t("checkout.cardSales")} ({bankToday.cardCount})
                </span>
                <span>{formatMoney(bankToday.cardTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">{t("checkout.processingFee")}</span>
                <span>− {formatMoney(bankToday.cardFees)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">
                  {t("checkout.transferSales")} ({bankToday.transferCount})
                </span>
                <span>{formatMoney(bankToday.transferTotal)}</span>
              </div>
              <div className="mt-1 flex justify-between border-t border-[var(--border)] pt-1 font-semibold">
                <span>{t("checkout.totalBank")}</span>
                <span>{formatMoney(bankToday.total)}</span>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <Label>{t("checkout.countedCash")}</Label>
              <CurrencyInput
                value={countedCash}
                onChange={setCountedCash}
                step={50}
                placeholder="0.00"
              />
            </div>

            {/* Difference between counted and expected cash */}
            {countedCash !== "" && (
              <div
                className={`flex justify-between rounded-xl border border-input p-3 text-base font-semibold ${
                  Math.abs(cashDifference) < 0.005
                    ? "text-primary"
                    : "text-destructive"
                }`}
              >
                <span>
                  {Math.abs(cashDifference) < 0.005
                    ? t("checkout.balanced")
                    : cashDifference > 0
                      ? t("checkout.over")
                      : t("checkout.short")}
                </span>
                <span>{formatMoney(Math.abs(cashDifference))}</span>
              </div>
            )}

            {/* Evidence (e.g. last-minute purchase receipts) explaining missing cash */}
            <div className="grid gap-2">
              <Label>{t("checkout.evidence")}</Label>
              <input
                ref={evidenceInputRef}
                type="file"
                multiple
                accept="image/*,application/pdf"
                className="hidden"
                onChange={(e) => addEvidenceFiles(e.target.files)}
              />
              {/* `capture` makes tablets/phones open the rear camera directly */}
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => addEvidenceFiles(e.target.files)}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => evidenceInputRef.current?.click()}
                >
                  <Paperclip data-icon="inline-start" />
                  {t("checkout.attachEvidence")}
                </Button>
                {/* Camera capture only makes sense on touch devices (tablet/phone) */}
                {isTouchDevice && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <Camera data-icon="inline-start" />
                    {t("checkout.takePhoto")}
                  </Button>
                )}
              </div>
              {evidenceFiles.map((f, i) => (
                <div
                  key={`${f.name}-${i}`}
                  className="flex items-center justify-between rounded-lg border border-input px-2.5 py-1 text-sm"
                >
                  <span className="truncate">{f.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("checkout.removeEvidence")}
                    title={t("checkout.removeEvidence")}
                    onClick={() => {
                      if (!confirm(t("checkout.confirmRemoveEvidence"))) return;
                      setEvidenceFiles((prev) => prev.filter((_, j) => j !== i));
                    }}
                  >
                    <X />
                  </Button>
                </div>
              ))}
            </div>

            {/* Free-form notes explaining any difference; included in the printout */}
            <div className="grid gap-2">
              <Label>{t("checkout.comments")}</Label>
              <textarea
                className="w-full min-h-[70px] rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 resize-y"
                value={reconcileComments}
                onChange={(e) => setReconcileComments(e.target.value)}
                placeholder={t("checkout.commentsPlaceholder")}
              />
            </div>
          </div>
          )}

          {reconcileView === "new" && (
            <DialogFooter>
              <Button
                onClick={saveAndPrintReconciliation}
                disabled={reconcileSaving || countedCash === ""}
              >
                {reconcileSaving ? (
                  <Loader2 className="animate-spin" data-icon="inline-start" />
                ) : (
                  <Printer data-icon="inline-start" />
                )}
                {t("checkout.saveAndPrint")}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      {/* Recent orders dialog */}
      <Dialog open={showOrders} onOpenChange={setShowOrders}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto overscroll-contain sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("checkout.recentOrders")}</DialogTitle>
          </DialogHeader>

          {tipPool.allTimeOrders > 0 && (
            <div className="rounded-xl border border-input bg-[var(--surface-muted)] p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{t("checkout.tipPool")}</span>
                <span className="text-xs text-[var(--text-muted)]">
                  {t("checkout.sinceLabel")} {formatDay(tipPool.weekStart.toISOString())}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-[var(--surface)] p-2.5">
                  <p className="text-xs text-[var(--text-muted)]">{t("checkout.thisWeek")}</p>
                  <p className="text-lg font-semibold text-primary">
                    {formatMoney(tipPool.weekTips)}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {tipPool.weekOrders} {t("checkout.ordersLabel")}
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--surface)] p-2.5">
                  <p className="text-xs text-[var(--text-muted)]">{t("checkout.allTime")}</p>
                  <p className="text-lg font-semibold">{formatMoney(tipPool.allTimeTips)}</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {tipPool.allTimeOrders} {t("checkout.ordersLabel")}
                  </p>
                </div>
              </div>
              <p className="mt-2 text-xs text-[var(--text-muted)]">{t("checkout.tipPoolNote")}</p>
            </div>
          )}

          {feeSummary.cardOrders > 0 && (
            <div className="rounded-xl border border-input bg-[var(--surface-muted)] p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{t("checkout.feeSummary")}</span>
                <span className="text-xs text-[var(--text-muted)]">
                  {feeSummary.cardOrders} {t("checkout.cardOrdersLabel")}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-[var(--surface)] p-2.5">
                  <p className="text-xs text-[var(--text-muted)]">{t("checkout.thisWeek")}</p>
                  <p className="text-lg font-semibold text-destructive">
                    − {formatMoney(feeSummary.weekFees)}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {t("checkout.netReceived")}: {formatMoney(feeSummary.weekNet)}
                  </p>
                </div>
                <div className="rounded-lg bg-[var(--surface)] p-2.5">
                  <p className="text-xs text-[var(--text-muted)]">{t("checkout.allTime")}</p>
                  <p className="text-lg font-semibold text-destructive">
                    − {formatMoney(feeSummary.allTimeFees)}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {t("checkout.netReceived")}: {formatMoney(feeSummary.allTimeNet)}
                  </p>
                </div>
              </div>
              <p className="mt-2 text-xs text-[var(--text-muted)]">{t("checkout.feeSummaryNote")}</p>
            </div>
          )}

          <div className="max-h-[60vh] overflow-y-auto">
            {orders.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--text-muted)]">
                {t("checkout.noOrders")}
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {orders.map((order) => (
                  <div
                    key={order.id}
                    className="rounded-xl border border-input bg-[var(--surface)] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {statusBadge(order.status)}
                        <span className="text-sm font-medium">
                          {tableName(t, order.tableLabel)}
                        </span>
                      </div>
                      <span className="flex items-center gap-1 text-xs text-[var(--text-muted)]">
                        <Clock size={12} />
                        {formatDate(order.createdAt)}
                      </span>
                    </div>
                    <div className="mt-2 text-sm text-[var(--text-muted)]">
                      {order.items.map((l) => (
                        <div key={l.menuItemId} className="flex justify-between">
                          <span>
                            {l.quantity} × {l.name}
                          </span>
                          <span>{formatMoney(l.unitPrice * l.quantity)}</span>
                        </div>
                      ))}
                    </div>
                    {(order.tip ?? 0) > 0 && (
                      <div className="mt-1 flex justify-between text-sm text-[var(--text-muted)]">
                        <span>{t("checkout.tip")}</span>
                        <span>{formatMoney(order.tip)}</span>
                      </div>
                    )}
                    {order.paymentMethod === "card" && (order.processingFee ?? 0) > 0 && (
                      <>
                        <div className="mt-1 flex justify-between text-sm text-[var(--text-muted)]">
                          <span>{t("checkout.processingFee")}</span>
                          <span>− {formatMoney(order.processingFee)}</span>
                        </div>
                        <div className="flex justify-between text-sm text-[var(--text-muted)]">
                          <span>{t("checkout.netReceived")}</span>
                          <span>{formatMoney(order.netAmount)}</span>
                        </div>
                      </>
                    )}
                    <div className="mt-2 flex items-center justify-between border-t border-[var(--border)] pt-2">
                      <span className="text-sm font-semibold">
                        {t("checkout.total")}: {formatMoney(order.total)}
                      </span>
                      <div className="flex gap-1">
                        {order.status === "open" && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => handleUpdateStatus(order, "paid")}
                            aria-label={t("checkout.markPaid")}
                            title={t("checkout.markPaid")}
                          >
                            <CheckCircle2 />
                          </Button>
                        )}
                        {order.status !== "cancelled" && order.status !== "partial" && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => handleUpdateStatus(order, "cancelled")}
                            aria-label={t("checkout.markCancelled")}
                            title={t("checkout.markCancelled")}
                          >
                            <XCircle />
                          </Button>
                        )}
                        {order.status !== "partial" && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => handleDeleteOrder(order)}
                          aria-label={t("checkout.delete")}
                          title={t("checkout.delete")}
                        >
                          <Trash2 />
                        </Button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
