"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Coins, Download, Percent, ReceiptText, Trophy, UserX } from "lucide-react";
import { fetchOrders, type Order, type PaymentMethod } from "../lib/dynamodb";
import { paymentsOf, round2 } from "../lib/orderPayments";
import { useTranslation } from "../i18n/LanguageProvider";

type Period = "today" | "week" | "month";

const METHODS: PaymentMethod[] = ["cash", "card", "transfer", "other"];
// Tip-rate buckets, as a share of the order subtotal. `max` is exclusive.
const BUCKETS = [
  { key: "none", min: 0, max: 0 },
  { key: "under10", min: 0, max: 0.1 },
  { key: "10to15", min: 0.1, max: 0.15 },
  { key: "15to20", min: 0.15, max: 0.2 },
  { key: "over20", min: 0.2, max: Infinity },
] as const;

const money = (value: number) => value.toLocaleString("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 0, maximumFractionDigits: 0 });
const money2 = (value: number) => value.toLocaleString("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

function dateOf(order: Order): Date {
  return new Date(order.paidAt ?? order.createdAt);
}

function isRecordedSale(order: Order): boolean {
  return order.status === "paid" && order.source !== "uber-eats";
}

function csvCell(value: string | number | undefined): string {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function startOfToday() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
}

function startFor(period: Period) {
  const date = startOfToday();
  if (period === "week") date.setDate(date.getDate() - 6);
  if (period === "month") date.setDate(1);
  return date;
}

function dayLabel(date: Date, period: Period) {
  return period === "month"
    ? date.toLocaleDateString("es-MX", { day: "numeric" })
    : date.toLocaleDateString("es-MX", { weekday: "short" }).replace(".", "");
}

/** Splits an order's tip across payment methods: per-payment tips first, any remainder to the order's method. */
function tipByMethod(order: Order): Partial<Record<PaymentMethod, number>> {
  const result: Partial<Record<PaymentMethod, number>> = {};
  const tip = order.tip ?? 0;
  let assigned = 0;
  for (const p of paymentsOf(order)) {
    if (p.tip) { result[p.method] = round2((result[p.method] ?? 0) + p.tip); assigned += p.tip; }
  }
  const rest = round2(tip - assigned);
  if (rest > 0) {
    const method = order.paymentMethod ?? "other";
    result[method] = round2((result[method] ?? 0) + rest);
  }
  return result;
}

export function TipsReportPage() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<Period>("month");
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await fetchOrders();
        if (active) { setOrders(result); setError(false); }
      } catch (err) {
        console.error("Failed to load tips report:", err);
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, []);

  const report = useMemo(() => {
    const start = startFor(period);
    const sales = orders.filter((order) => isRecordedSale(order) && dateOf(order) >= start);
    const tipOf = (order: Order) => order.tip ?? 0;
    const tipped = sales.filter((order) => tipOf(order) > 0);
    const total = round2(sales.reduce((sum, order) => sum + tipOf(order), 0));
    const base = sales.reduce((sum, order) => sum + (order.subtotal ?? 0), 0);

    const method: Record<string, number> = {};
    sales.forEach((order) => {
      for (const [m, amount] of Object.entries(tipByMethod(order))) method[m] = round2((method[m] ?? 0) + (amount ?? 0));
    });

    const buckets = BUCKETS.map((bucket) => ({ key: bucket.key, count: 0, amount: 0 }));
    sales.forEach((order) => {
      const rate = order.subtotal > 0 ? tipOf(order) / order.subtotal : 0;
      const index = tipOf(order) <= 0 ? 0 : BUCKETS.findIndex((b, i) => i > 0 && rate >= b.min && rate < b.max);
      buckets[index < 0 ? BUCKETS.length - 1 : index].count += 1;
      buckets[index < 0 ? BUCKETS.length - 1 : index].amount += tipOf(order);
    });

    const servers = new Map<string, { orders: number; tipped: number; tips: number; subtotal: number }>();
    sales.forEach((order) => {
      const name = order.server?.trim() || "—";
      const current = servers.get(name) ?? { orders: 0, tipped: 0, tips: 0, subtotal: 0 };
      current.orders += 1;
      current.tipped += tipOf(order) > 0 ? 1 : 0;
      current.tips += tipOf(order);
      current.subtotal += order.subtotal ?? 0;
      servers.set(name, current);
    });

    const days: Array<{ date: Date; amount: number }> = [];
    const cursor = new Date(start);
    const end = startOfToday();
    while (cursor <= end) {
      const dayStart = new Date(cursor);
      const next = new Date(cursor); next.setDate(next.getDate() + 1);
      days.push({ date: dayStart, amount: sales.filter((order) => dateOf(order) >= dayStart && dateOf(order) < next).reduce((sum, order) => sum + tipOf(order), 0) });
      cursor.setDate(cursor.getDate() + 1);
    }

    const top = [...tipped].sort((a, b) => tipOf(b) - tipOf(a)).slice(0, 5);
    return {
      sales, tipped, total, method, buckets, days, top,
      rate: base ? total / base : 0,
      average: tipped.length ? total / tipped.length : 0,
      highest: top[0] ? tipOf(top[0]) : 0,
      untipped: sales.length - tipped.length,
      maxDay: Math.max(...days.map((day) => day.amount), 1),
      servers: [...servers.entries()].map(([name, stats]) => ({ name, ...stats })).sort((a, b) => b.tips - a.tips),
    };
  }, [orders, period]);

  const periods: Array<{ key: Period; label: string }> = [
    { key: "today", label: t("reports.today") }, { key: "week", label: t("reports.last7Days") }, { key: "month", label: t("reports.thisMonth") },
  ];

  function exportTips() {
    const headers = ["Date", "Order ID", "Server", "Table", "Service", "Payment method", "Subtotal", "Tip", "Tip %", "Total"];
    const rows = report.sales.map((order) => [
      dateOf(order).toLocaleString("sv-SE"), order.saleCode ?? order.id, order.server, order.tableLabel,
      order.serviceType ?? "dine-in", order.paymentMethod, order.subtotal, order.tip ?? 0,
      order.subtotal > 0 ? ((order.tip ?? 0) / order.subtotal * 100).toFixed(1) : "", order.total,
    ]);
    const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `tips-${period}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const orderCount = report.sales.length;
  return <section className="page sales-report-page">
    <header className="page-header sales-report-header">
      <div><p className="eyebrow">{t("reports.eyebrow")}</p><h1>{t("tipsReport.title")}</h1><p className="page-subtitle">{t("tipsReport.subtitle")}</p></div>
      <div className="sales-report-actions">
        <button className="report-export" onClick={exportTips} disabled={loading || orderCount === 0}><Download size={15} />{t("tipsReport.export")}</button>
        <div className="report-period" role="group" aria-label={t("reports.period")}>
          <CalendarDays size={16} aria-hidden="true" />
          {periods.map((item) => <button key={item.key} onClick={() => setPeriod(item.key)} className={period === item.key ? "active" : ""}>{item.label}</button>)}
        </div>
      </div>
    </header>

    {error ? <div className="report-message">{t("tipsReport.loadError")}</div> : <>
      <div className="report-metrics">
        <article><span className="report-icon mint"><Coins size={19} /></span><small>{t("reports.tips")}</small><strong>{money(report.total)}</strong><p>{t("tipsReport.fromOrders", { count: String(orderCount) })}</p></article>
        <article><span className="report-icon blue"><Percent size={19} /></span><small>{t("tipsReport.averageRate")}</small><strong>{report.rate ? pct(report.rate) : "—"}</strong><p>{t("tipsReport.averageRateHint")}</p></article>
        <article><span className="report-icon coral"><ReceiptText size={19} /></span><small>{t("tipsReport.tippedOrders")}</small><strong>{report.tipped.length}</strong><p>{t("tipsReport.tippedShare", { rate: orderCount ? `${Math.round((report.tipped.length / orderCount) * 100)}%` : "—" })}</p></article>
        <article><span className="report-icon mint"><Coins size={19} /></span><small>{t("tipsReport.averageTip")}</small><strong>{money2(report.average)}</strong><p>{t("tipsReport.averageTipHint")}</p></article>
        <article><span className="report-icon blue"><Trophy size={19} /></span><small>{t("tipsReport.highestTip")}</small><strong>{money2(report.highest)}</strong><p>{t("tipsReport.highestTipHint")}</p></article>
        <article><span className="report-icon coral"><UserX size={19} /></span><small>{t("tipsReport.noTipOrders")}</small><strong>{report.untipped}</strong><p>{t("tipsReport.noTipHint")}</p></article>
      </div>

      <div className="sales-report-grid">
        <article className="report-card sales-chart-card">
          <div className="card-head"><div><h2>{t("tipsReport.dailyTips")}</h2><p>{t("tipsReport.dailyTipsHint")}</p></div><strong>{money(report.total)}</strong></div>
          {loading ? <p className="report-message">{t("tipsReport.loading")}</p> : <div className="sales-bars" aria-label={t("tipsReport.dailyTips")}>
            {report.days.map((day) => <div className="sales-bar-column" key={day.date.toISOString()} title={`${day.date.toLocaleDateString("es-MX")}: ${money(day.amount)}`}><span>{day.amount ? money(day.amount) : ""}</span><i style={{ height: `${Math.max(day.amount ? 5 : 1, (day.amount / report.maxDay) * 100)}%` }} /><small>{dayLabel(day.date, period)}</small></div>)}
          </div>}
        </article>
        <article className="report-card payment-card"><div className="card-head"><div><h2>{t("tipsReport.byMethod")}</h2><p>{t("tipsReport.byMethodHint")}</p></div></div>
          <div className="payment-list">{METHODS.map((method) => { const amount = report.method[method] ?? 0; const percent = report.total ? Math.round((amount / report.total) * 100) : 0; return <div key={method}><span><i className={`payment-dot ${method}`} />{t(`reports.payment.${method}`)}</span><b>{money(amount)} <small>{percent}%</small></b></div>; })}</div>
        </article>
      </div>

      <div className="sales-report-grid">
        <article className="report-card report-items-card"><div className="card-head"><div><h2>{t("tipsReport.byServer")}</h2><p>{t("tipsReport.byServerHint")}</p></div></div>
          <div className="report-table-wrap"><table className="page-table"><thead><tr><th>{t("tipsReport.server")}</th><th>{t("reports.orders")}</th><th>{t("tipsReport.tipped")}</th><th>{t("reports.tips")}</th><th>{t("tipsReport.averageTip")}</th><th>{t("tipsReport.rate")}</th></tr></thead><tbody>
            {report.servers.length ? report.servers.map((s) => <tr key={s.name}><td><strong>{s.name}</strong></td><td>{s.orders}</td><td>{s.tipped}</td><td>{money(s.tips)}</td><td>{s.tipped ? money2(s.tips / s.tipped) : "—"}</td><td>{s.subtotal ? pct(s.tips / s.subtotal) : "—"}</td></tr>) : <tr><td colSpan={6} className="no-results">{t("tipsReport.noTips")}</td></tr>}
          </tbody></table></div>
        </article>
        <article className="report-card payment-card"><div className="card-head"><div><h2>{t("tipsReport.distribution")}</h2><p>{t("tipsReport.distributionHint")}</p></div></div>
          <div className="payment-list">{report.buckets.map((bucket) => <div key={bucket.key}><span>{t(`tipsReport.bucket.${bucket.key}`)}</span><b>{bucket.count} <small>{orderCount ? Math.round((bucket.count / orderCount) * 100) : 0}%</small></b></div>)}</div>
        </article>
      </div>

      <article className="report-card report-items-card"><div className="card-head"><div><h2>{t("tipsReport.topTips")}</h2><p>{t("tipsReport.topTipsHint")}</p></div></div>
        <div className="report-table-wrap"><table className="page-table"><thead><tr><th>{t("tipsReport.date")}</th><th>{t("tipsReport.order")}</th><th>{t("tipsReport.server")}</th><th>{t("tipsReport.table")}</th><th>{t("tipsReport.method")}</th><th>{t("tipsReport.tip")}</th><th>{t("tipsReport.rate")}</th></tr></thead><tbody>
          {report.top.length ? report.top.map((order) => <tr key={order.id}><td>{dateOf(order).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}</td><td>{order.saleCode ?? order.id}</td><td>{order.server || "—"}</td><td>{order.tableLabel}</td><td>{t(`reports.payment.${order.paymentMethod ?? "other"}`)}</td><td><strong>{money2(order.tip)}</strong></td><td>{order.subtotal > 0 ? pct(order.tip / order.subtotal) : "—"}</td></tr>) : <tr><td colSpan={7} className="no-results">{t("tipsReport.noTips")}</td></tr>}
        </tbody></table></div>
      </article>
    </>}
  </section>;
}
