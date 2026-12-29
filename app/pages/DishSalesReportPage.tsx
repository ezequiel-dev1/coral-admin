"use client";
import { useEffect, useMemo, useState } from "react";
import { BadgePercent, Download, Flame, Hash, Search, Soup, TrendingDown, Utensils, Wallet } from "lucide-react";
import { fetchMenuItems, fetchOrders, type MenuItem, type Order } from "../lib/dynamodb";
import { round2 } from "../lib/orderPayments";
import { promotionBreakdown } from "../lib/orders";
import { useTranslation } from "../i18n/LanguageProvider";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { ReportRangePicker, dayLabel, defaultRange, rangeBounds, rangeDays, rangeFileLabel } from "./ReportRangePicker";

type Metric = "revenue" | "units";
type Service = "all" | "dine-in" | "takeout" | "platform";
type SortKey = "name" | "category" | "units" | "revenue" | "share";
const SERVICES: Exclude<Service, "all">[] = ["dine-in", "takeout", "platform"];
const PALETTE = ["#3D4F9B", "#E48664", "#4f8469", "#d39a3f", "#8a6fb3", "#4aa3b5", "#c2577a", "#a39d98"];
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

type Line = { order: Order; date: Date; menuItemId: string; name: string; category: string; quantity: number; revenue: number; freeUnits: number; promoDiscount: number; service: Exclude<Service, "all"> };
type Dish = { key: string; name: string; category: string; units: number; revenue: number; freeUnits: number; promoDiscount: number; orders: Set<string> };

export function DishSalesReportPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState(defaultRange);
  const [orders, setOrders] = useState<Order[]>([]);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [metric, setMetric] = useState<Metric>("revenue");
  const [category, setCategory] = useState("all");
  const [service, setService] = useState<Service>("all");
  const [search, setSearch] = useState("");
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "revenue", dir: -1 });

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [ordersResult, menuResult] = await Promise.all([fetchOrders(), fetchMenuItems().catch(() => [] as MenuItem[])]);
        if (active) { setOrders(ordersResult); setMenu(menuResult); setError(false); }
      } catch (err) {
        console.error("Failed to load dish sales report:", err);
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, []);

  // Every dish line on paid orders in the period (before the category / service / search filters).
  const periodLines = useMemo<Line[]>(() => {
    const { start, end } = rangeBounds(range);
    const categoryById = new Map(menu.map((item) => [item.id, item.category]));
    const lines: Line[] = [];
    for (const order of orders) {
      const date = dateOf(order);
      if (!isRecordedSale(order) || date < start || date >= end) continue;
      const serviceType = order.serviceType ?? "dine-in";
      // 2x1 free units and their value per dish; counted once per order, on the dish's first line.
      const promoByDish = new Map(promotionBreakdown(order.items ?? [], order.promotions).map((d) => [d.dishId, d]));
      for (const item of order.items ?? []) {
        const promo = promoByDish.get(item.menuItemId);
        promoByDish.delete(item.menuItemId);
        lines.push({
          order, date, menuItemId: item.menuItemId, name: item.name,
          category: categoryById.get(item.menuItemId) || "—",
          quantity: item.quantity, revenue: item.unitPrice * item.quantity, freeUnits: promo?.freeUnits ?? 0, promoDiscount: promo?.amount ?? 0, service: serviceType,
        });
      }
    }
    return lines;
  }, [orders, menu, range]);

  const categories = useMemo(() => [...new Set(periodLines.map((line) => line.category))].sort((a, b) => a.localeCompare(b)), [periodLines]);

  const report = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const lines = periodLines.filter((line) =>
      (category === "all" || line.category === category) &&
      (service === "all" || line.service === service) &&
      (!needle || line.name.toLowerCase().includes(needle)));
    const value = (x: { units: number; revenue: number }) => (metric === "revenue" ? x.revenue : x.units);

    const dishMap = new Map<string, Dish>();
    const catMap = new Map<string, { name: string; units: number; revenue: number }>();
    const serviceMap = new Map<string, { units: number; revenue: number }>();
    const orderIds = new Set<string>();
    for (const line of lines) {
      const key = line.menuItemId || line.name;
      const dish = dishMap.get(key) ?? { key, name: line.name, category: line.category, units: 0, revenue: 0, freeUnits: 0, promoDiscount: 0, orders: new Set<string>() };
      dish.units += line.quantity; dish.revenue += line.revenue; dish.freeUnits += line.freeUnits; dish.promoDiscount += line.promoDiscount; dish.orders.add(line.order.id);
      dishMap.set(key, dish);
      const cat = catMap.get(line.category) ?? { name: line.category, units: 0, revenue: 0 };
      cat.units += line.quantity; cat.revenue += line.revenue;
      catMap.set(line.category, cat);
      const svc = serviceMap.get(line.service) ?? { units: 0, revenue: 0 };
      svc.units += line.quantity; svc.revenue += line.revenue;
      serviceMap.set(line.service, svc);
      orderIds.add(line.order.id);
    }
    const units = lines.reduce((sum, line) => sum + line.quantity, 0);
    const revenue = round2(lines.reduce((sum, line) => sum + line.revenue, 0));
    const promoUnits = lines.reduce((sum, line) => sum + line.freeUnits, 0);
    const promoDiscount = round2(lines.reduce((sum, line) => sum + line.promoDiscount, 0));
    const dishes = [...dishMap.values()];
    const ranked = [...dishes].sort((a, b) => value(b) - value(a));
    const top = ranked.slice(0, 10);
    const ascending = [...ranked].reverse();

    // Pie: top 7 categories, the rest grouped as "Other".
    const cats = [...catMap.values()].sort((a, b) => value(b) - value(a));
    const slices = cats.slice(0, 7).map((c) => ({ name: c.name, amount: value(c) }));
    const rest = cats.slice(7).reduce((sum, c) => sum + value(c), 0);
    if (rest > 0) slices.push({ name: "", amount: rest });
    const sliceTotal = slices.reduce((sum, s) => sum + s.amount, 0);

    const days = rangeDays(range).map(({ date, next }) => {
      const inDay = lines.filter((line) => line.date >= date && line.date < next);
      return { date, next, amount: metric === "revenue" ? inDay.reduce((s, l) => s + l.revenue, 0) : inDay.reduce((s, l) => s + l.quantity, 0) };
    });
    const hours = Array.from({ length: 24 }, (_, hour) => {
      const inHour = lines.filter((line) => line.date.getHours() === hour);
      return { hour, amount: metric === "revenue" ? inHour.reduce((s, l) => s + l.revenue, 0) : inHour.reduce((s, l) => s + l.quantity, 0) };
    });
    const activeHours = hours.filter((h) => h.amount > 0);
    const hourFrom = activeHours.length ? activeHours[0].hour : 0;
    const hourTo = activeHours.length ? activeHours[activeHours.length - 1].hour : -1;

    const bestSeller = [...dishes].sort((a, b) => b.units - a.units)[0];
    const slowest = dishes.length > 1 ? [...dishes].sort((a, b) => a.units - b.units)[0] : undefined;
    return {
      lines, units, revenue, promoUnits, promoDiscount, dishes, top, ascending, slices, sliceTotal, days, bestSeller, slowest,
      orderCount: orderIds.size,
      distinct: dishes.length,
      avgPrice: units ? revenue / units : 0,
      unitsPerOrder: orderIds.size ? units / orderIds.size : 0,
      maxDay: Math.max(...days.map((d) => d.amount), 1),
      hours: hours.slice(hourFrom, hourTo + 1),
      maxHour: Math.max(...hours.map((h) => h.amount), 1),
      maxTop: Math.max(...top.map(value), 1),
      maxAll: Math.max(...ranked.map(value), 1),
      services: SERVICES.map((key) => ({ key, ...(serviceMap.get(key) ?? { units: 0, revenue: 0 }) })),
    };
  }, [periodLines, category, service, search, metric, range]);

  const fmt = (n: number) => (metric === "revenue" ? money(n) : String(Math.round(n)));
  const value = (x: { units: number; revenue: number }) => (metric === "revenue" ? x.revenue : x.units);

  const tableRows = useMemo(() => {
    const rows = report.dishes.map((dish) => ({ ...dish, share: report.revenue ? dish.revenue / report.revenue : 0 }));
    const { key, dir } = sort;
    return rows.sort((a, b) => (key === "name" || key === "category" ? a[key].localeCompare(b[key]) * dir : (a[key] - b[key]) * dir));
  }, [report.dishes, report.revenue, sort]);

  function toggleSort(key: SortKey) {
    setSort((current) => (current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: key === "name" || key === "category" ? 1 : -1 }));
  }
  const arrow = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : "");

  // Conic gradient for the pie chart.
  const pieStops = report.slices.map((slice, index) => {
    const before = report.slices.slice(0, index).reduce((sum, s) => sum + s.amount, 0);
    const from = report.sliceTotal ? (before / report.sliceTotal) * 100 : 0;
    const to = report.sliceTotal ? ((before + slice.amount) / report.sliceTotal) * 100 : 0;
    return `${PALETTE[index % PALETTE.length]} ${from}% ${to}%`;
  }).join(", ");

  function exportDishes() {
    const headers = ["Dish", "Category", "Units sold", "Revenue", "Share of revenue %", "Orders", "Average price", "Free units (2x1)", "Promotion discount"];
    const rows = tableRows.map((dish) => [dish.name, dish.category, dish.units, round2(dish.revenue), (dish.share * 100).toFixed(1), dish.orders.size, dish.units ? round2(dish.revenue / dish.units) : 0, dish.freeUnits, round2(dish.promoDiscount)]);
    const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `dish-sales-${rangeFileLabel(range)}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  // Dishes sold on the clicked day (respects the active category / service / search filters).
  const dayDetail = useMemo(() => {
    if (!selectedDay) return null;
    const next = report.days.find((d) => d.date.getTime() === selectedDay.getTime())?.next ?? new Date(selectedDay.getTime() + 86400000);
    const inDay = report.lines.filter((line) => line.date >= selectedDay && line.date < next);
    const map = new Map<string, { key: string; name: string; category: string; units: number; revenue: number }>();
    const orderIds = new Set<string>();
    for (const line of inDay) {
      const key = line.menuItemId || line.name;
      const dish = map.get(key) ?? { key, name: line.name, category: line.category, units: 0, revenue: 0 };
      dish.units += line.quantity; dish.revenue += line.revenue;
      map.set(key, dish);
      orderIds.add(line.order.id);
    }
    const dishes = [...map.values()].sort((a, b) => b.revenue - a.revenue);
    return {
      dishes, orderCount: orderIds.size,
      units: dishes.reduce((sum, d) => sum + d.units, 0),
      revenue: round2(dishes.reduce((sum, d) => sum + d.revenue, 0)),
    };
  }, [selectedDay, report.lines, report.days]);
  const metricLabel = t(`dishSales.metric.${metric}`);
  return <section className="page sales-report-page">
    <header className="page-header sales-report-header">
      <div><p className="eyebrow">{t("reports.eyebrow")}</p><h1>{t("dishSales.title")}</h1><p className="page-subtitle">{t("dishSales.subtitle")}</p></div>
      <div className="sales-report-actions">
        <button className="report-export" onClick={exportDishes} disabled={loading || report.dishes.length === 0}><Download size={15} />{t("dishSales.export")}</button>
        <ReportRangePicker value={range} onChange={setRange} />
      </div>
    </header>
    {error ? <div className="report-message">{t("dishSales.loadError")}</div> : <>
      <div className="dish-filters">
        <label className="dish-search"><Search size={15} /><input type="search" value={search} placeholder={t("dishSales.searchPlaceholder")} onChange={(e) => setSearch(e.target.value)} /></label>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("dishSales.category")}>
          <option value="all">{t("dishSales.allCategories")}</option>
          {categories.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <select value={service} onChange={(e) => setService(e.target.value as Service)} aria-label={t("dishSales.service")}>
          <option value="all">{t("dishSales.allServices")}</option>
          {SERVICES.map((key) => <option key={key} value={key}>{t(`dishSales.serviceType.${key}`)}</option>)}
        </select>
        <div className="report-period" role="group" aria-label={t("dishSales.chartsBy")}>
          {(["revenue", "units"] as Metric[]).map((key) => <button key={key} className={metric === key ? "active" : ""} onClick={() => setMetric(key)}>{t(`dishSales.metric.${key}`)}</button>)}
        </div>
      </div>

      <div className="report-metrics">
        <article><span className="report-icon mint"><Wallet size={19} /></span><small>{t("dishSales.revenue")}</small><strong>{money(report.revenue)}</strong><p>{t("dishSales.revenueHint", { count: String(report.orderCount) })}</p></article>
        <article><span className="report-icon blue"><Utensils size={19} /></span><small>{t("dishSales.units")}</small><strong>{report.units}</strong><p>{t("dishSales.unitsHint", { rate: report.unitsPerOrder ? report.unitsPerOrder.toFixed(1) : "—" })}</p></article>
        <article><span className="report-icon coral"><Soup size={19} /></span><small>{t("dishSales.distinct")}</small><strong>{report.distinct}</strong><p>{t("dishSales.distinctHint")}</p></article>
        <article><span className="report-icon mint"><Hash size={19} /></span><small>{t("dishSales.averagePrice")}</small><strong>{money2(report.avgPrice)}</strong><p>{t("dishSales.averagePriceHint")}</p></article>
        <article><span className="report-icon blue"><Flame size={19} /></span><small>{t("dishSales.bestSeller")}</small><strong className="metric-text">{report.bestSeller?.name ?? "—"}</strong><p>{report.bestSeller ? t("dishSales.unitsSold", { count: String(report.bestSeller.units) }) : t("dishSales.noData")}</p></article>
        <article><span className="report-icon coral"><TrendingDown size={19} /></span><small>{t("dishSales.slowest")}</small><strong className="metric-text">{report.slowest?.name ?? "—"}</strong><p>{report.slowest ? t("dishSales.unitsSold", { count: String(report.slowest.units) }) : t("dishSales.noData")}</p></article>
      </div>

      <div className="sales-report-grid">
        <article className="report-card sales-chart-card">
          <div className="card-head"><div><h2>{t("dishSales.daily", { metric: metricLabel })}</h2><p>{t("dishSales.dailyHint")}</p></div><strong>{fmt(metric === "revenue" ? report.revenue : report.units)}</strong></div>
          {loading ? <p className="report-message">{t("dishSales.loading")}</p> : <div className="sales-bars" aria-label={t("dishSales.daily", { metric: metricLabel })}>
            {report.days.map((day) => <div className="sales-bar-column clickable" role="button" tabIndex={0} key={day.date.toISOString()} onClick={() => setSelectedDay(day.date)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedDay(day.date); } }} title={`${day.date.toLocaleDateString("es-MX")}: ${fmt(day.amount)}`}><span>{day.amount ? fmt(day.amount) : ""}</span><i style={{ height: `${Math.max(day.amount ? 5 : 1, (day.amount / report.maxDay) * 100)}%` }} /><small>{dayLabel(day.date, range, report.days.length)}</small></div>)}
          </div>}
        </article>
        <article className="report-card payment-card"><div className="card-head"><div><h2>{t("dishSales.byCategory")}</h2><p>{t("dishSales.byCategoryHint", { metric: metricLabel.toLowerCase() })}</p></div></div>
          {report.sliceTotal > 0 ? <div className="pie-wrap">
            <div className="pie-chart" style={{ background: `conic-gradient(${pieStops})` }} role="img" aria-label={t("dishSales.byCategory")}><span>{fmt(report.sliceTotal)}</span></div>
            <ul className="pie-legend">{report.slices.map((slice, index) => <li key={slice.name || "other"}><i style={{ background: PALETTE[index % PALETTE.length] }} /><span>{slice.name || t("dishSales.otherCategories")}</span><b>{pct(slice.amount / report.sliceTotal)}</b></li>)}</ul>
          </div> : <p className="report-message">{t("dishSales.noData")}</p>}
        </article>
      </div>

      <div className="sales-report-grid">
        <article className="report-card">
          <div className="card-head"><div><h2>{t("dishSales.topDishes")}</h2><p>{t("dishSales.topDishesHint", { metric: metricLabel.toLowerCase() })}</p></div></div>
          {report.top.length ? <div className="hbar-list">{report.top.map((dish, index) => <div className="hbar-row" key={dish.key} title={`${dish.name}: ${money(dish.revenue)} · ${dish.units}`}>
            <span className="hbar-rank">{index + 1}</span><span className="hbar-name">{dish.name}</span>
            <div className="hbar-track"><i style={{ width: `${Math.max(2, (value(dish) / report.maxTop) * 100)}%` }} /></div>
            <b>{fmt(value(dish))}</b>
          </div>)}</div> : <p className="report-message">{t("dishSales.noData")}</p>}
        </article>
        <article className="report-card payment-card"><div className="card-head"><div><h2>{t("dishSales.byService")}</h2><p>{t("dishSales.byServiceHint")}</p></div></div>
          <div className="payment-list">{report.services.map((svc) => { const amount = value(svc); const total = metric === "revenue" ? report.revenue : report.units; return <div key={svc.key}><span>{t(`dishSales.serviceType.${svc.key}`)}</span><b>{fmt(amount)} <small>{total ? Math.round((amount / total) * 100) : 0}%</small></b></div>; })}</div>
        </article>
      </div>

      <article className="report-card" style={{ marginBottom: 18 }}>
        <div className="card-head"><div><h2>{t("dishSales.lowToHigh")}</h2><p>{t("dishSales.lowToHighHint", { metric: metricLabel.toLowerCase() })}</p></div></div>
        {report.ascending.length ? <div className="hbar-list hbar-scroll">{report.ascending.map((dish) => <div className="hbar-row" key={dish.key} title={`${dish.name}: ${money(dish.revenue)} · ${dish.units}`}>
          <span className="hbar-rank" /><span className="hbar-name">{dish.name}</span>
          <div className="hbar-track"><i style={{ width: `${Math.max(2, (value(dish) / report.maxAll) * 100)}%` }} /></div>
          <b>{fmt(value(dish))}</b>
        </div>)}</div> : <p className="report-message">{t("dishSales.noData")}</p>}
      </article>

      <article className="report-card sales-chart-card">
        <div className="card-head"><div><h2>{t("dishSales.byHour")}</h2><p>{t("dishSales.byHourHint")}</p></div></div>
        {report.hours.length && report.hours.some((h) => h.amount > 0) ? <div className="sales-bars hour-bars">
          {report.hours.map((h) => <div className="sales-bar-column" key={h.hour} title={`${String(h.hour).padStart(2, "0")}:00 · ${fmt(h.amount)}`}><span>{h.amount ? fmt(h.amount) : ""}</span><i style={{ height: `${Math.max(h.amount ? 5 : 1, (h.amount / report.maxHour) * 100)}%` }} /><small>{String(h.hour).padStart(2, "0")}h</small></div>)}
        </div> : <p className="report-message">{t("dishSales.noData")}</p>}
      </article>

      <article className="report-card report-items-card" style={{ marginTop: 18 }}><div className="card-head"><div><h2>{t("dishSales.allDishes")}</h2><p>{t("dishSales.allDishesHint")}</p></div></div>
        <div className="report-table-wrap"><table className="page-table dish-table"><thead><tr>
          <th><button className="th-sort" onClick={() => toggleSort("name")}>{t("dishSales.dish")}{arrow("name")}</button></th>
          <th><button className="th-sort" onClick={() => toggleSort("category")}>{t("dishSales.category")}{arrow("category")}</button></th>
          <th><button className="th-sort" onClick={() => toggleSort("units")}>{t("dishSales.units")}{arrow("units")}</button></th>
          <th><button className="th-sort" onClick={() => toggleSort("revenue")}>{t("dishSales.revenue")}{arrow("revenue")}</button></th>
          <th><button className="th-sort" onClick={() => toggleSort("share")}>{t("dishSales.share")}{arrow("share")}</button></th>
          <th>{t("dishSales.averagePrice")}</th>
          <th>{t("dishSales.freeUnits")}</th>
          <th>{t("dishSales.promoDiscount")}</th>
        </tr></thead><tbody>
          {tableRows.length ? tableRows.map((dish) => <tr key={dish.key}><td><strong>{dish.name}</strong></td><td>{dish.category}</td><td>{dish.units}</td><td>{money(dish.revenue)}</td><td>{pct(dish.share)}</td><td>{dish.units ? money2(dish.revenue / dish.units) : "—"}</td><td>{dish.freeUnits || "—"}</td><td>{dish.promoDiscount ? money(dish.promoDiscount) : "—"}</td></tr>) : <tr><td colSpan={8} className="no-results">{t("dishSales.noData")}</td></tr>}
        </tbody></table></div>
      </article>
    </>}
    <Dialog open={!!selectedDay} onOpenChange={(open) => { if (!open) setSelectedDay(null); }}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("dishSales.dayTitle", { date: selectedDay?.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) ?? "" })}</DialogTitle>
          <DialogDescription>{t("dishSales.dayHint", { orders: String(dayDetail?.orderCount ?? 0), units: String(dayDetail?.units ?? 0), revenue: money(dayDetail?.revenue ?? 0) })}</DialogDescription>
        </DialogHeader>
        {dayDetail && dayDetail.dishes.length ? <div className="report-table-wrap" style={{ margin: 0 }}><table className="page-table dish-table"><thead><tr>
          <th>{t("dishSales.dish")}</th><th>{t("dishSales.category")}</th><th>{t("dishSales.units")}</th><th>{t("dishSales.revenue")}</th>
        </tr></thead><tbody>
          {dayDetail.dishes.map((dish) => <tr key={dish.key}><td><strong>{dish.name}</strong></td><td>{dish.category}</td><td>{dish.units}</td><td>{money(dish.revenue)}</td></tr>)}
        </tbody></table></div> : <p className="report-message">{t("dishSales.dayNoData")}</p>}
      </DialogContent>
    </Dialog>
  </section>;
}
