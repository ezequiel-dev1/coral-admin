"use client";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X, Printer } from "lucide-react";
import en from "../locales/en.json";
import es from "../locales/es.json";
import "./QuotePrint.css";
import { Quote, QuoteInput, QuoteLanguage, lineAmount, quoteTotals } from "../lib/quotes";

const DOCS: Record<QuoteLanguage, Record<string, string>> = {
  "es-MX": es.quotes.doc,
  "en-US": en.quotes.doc,
};

/** Printed quotes are written in the quote's own language, not the dashboard language. */
function makeDocText(lang: QuoteLanguage) {
  return (key: string, vars: Record<string, string> = {}) =>
    Object.entries(vars).reduce((text, [k, v]) => text.replace(`{{${k}}}`, v), DOCS[lang][key] ?? key);
}

function formatDate(dateStr: string, lang: QuoteLanguage): string {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(lang, { day: "2-digit", month: "long", year: "numeric" });
}

function QuoteSheet({ quote }: { quote: Quote | QuoteInput }) {
  const lang = quote.language;
  const d = makeDocText(lang);
  const money = (n: number) => new Intl.NumberFormat(lang, { style: "currency", currency: "MXN" }).format(n || 0);
  const totals = quoteTotals(quote);
  const date = (s: string) => formatDate(s, lang);
  const blank = "—";
  const time = [quote.startTime, quote.endTime].filter(Boolean);
  const dateTime = [
    date(quote.eventDate),
    time.length === 2 ? d("timeRange", { start: quote.startTime, end: quote.endTime }) : time[0] ?? "",
  ].filter(Boolean).join(", ");
  /** One bullet per non-empty line of the text box. */
  const toItems = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const includes = toItems(quote.includes);
  const excludes = toItems(quote.excludes);
  const lines = quote.lines.filter((l) => l.description.trim());
  // Client, event and location rows are left out when blank; the others show a dash.
  const eventRows = ([
    [d("client"), quote.clientName.trim(), true],
    [d("event"), quote.eventType.trim(), true],
    [d("dateTime"), dateTime, false],
    [d("location"), quote.location.trim(), true],
    [d("guests"), quote.guests ? String(quote.guests) : "", false],
  ] as [string, string, boolean][])
    .filter(([, value, hideIfBlank]) => value || !hideIfBlank)
    .map(([label, value]) => [label, value] as [string, string]);
  const conditions: [string, string][] = [];
  if (quote.validUntil) conditions.push([d("validityLabel"), d("validityText", { date: date(quote.validUntil) })]);
  if (quote.depositPercent > 0) conditions.push([d("deposit"), d("depositText", { percent: String(quote.depositPercent), amount: money(totals.deposit) })]);
  if (quote.balanceDueDate) conditions.push([d("balance"), d("balanceText", { date: date(quote.balanceDueDate) })]);
  if (quote.paymentMethod.trim() || quote.bankDetails.trim()) {
    const text = quote.bankDetails.trim()
      ? d("paymentText", { method: quote.paymentMethod.trim() || blank, bank: quote.bankDetails.trim() })
      : quote.paymentMethod.trim();
    conditions.push([d("payment"), text]);
  }
  if (quote.cancellationPolicy.trim()) conditions.push([d("cancellations"), quote.cancellationPolicy.trim()]);

  return (
    <section className="qt-sheet">
      <div className="qt-head">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/coral-logo-horizontal.png" alt="Coral Reef & Beef" className="qt-logo" />
        <div className="qt-head-title">
          <strong>{d("title")}</strong>
          <span>{d("subtitle")}</span>
        </div>
      </div>
      <div className="qt-rule" />
      <h2 className="qt-proposal">{quote.clientName.trim() ? d("proposalFor", { client: quote.clientName.trim() }) : d("proposal")}</h2>
      <p className="qt-intro">{d("intro")}</p>
      <div className="qt-meta">
        {([
          [d("number"), quote.number],
          [d("date"), date(quote.date)],
          [d("validity"), date(quote.validUntil)],
          [d("advisor"), quote.advisor],
        ] as [string, string][]).map(([label, value]) => (
          <div key={label}><span>{label}</span><strong>{value || blank}</strong></div>
        ))}
      </div>

      <h3 className="qt-label">{d("sectionEvent")}</h3>
      <table className="qt-grid">
        <tbody>
          {eventRows.map(([label, value]) => (
            <tr key={label}><th>{label}</th><td>{value || blank}</td></tr>
          ))}
        </tbody>
      </table>

      <h3 className="qt-label">{d("sectionServices")}</h3>
      <table className="qt-items">
        <thead>
          <tr>
            <th>{d("concept")}</th><th>{d("quantity")}</th><th>{d("unitPrice")}</th><th>{d("amount")}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="qt-left">{l.description}</td>
              <td>{l.quantity}</td>
              <td>{money(l.unitPrice)}</td>
              <td>{money(lineAmount(l))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="qt-totals">
        <tbody>
          <tr><th>{d("subtotal")}</th><td>{money(totals.subtotal)}</td></tr>
          {totals.discount > 0 && <tr><th>{d("discount")}</th><td>-{money(totals.discount)}</td></tr>}
          <tr><th>{d("tax")} ({Math.round(quote.taxRate * 10000) / 100}%)</th><td>{money(totals.tax)}</td></tr>
          <tr className="qt-grand"><th>{d("total")}</th><td>{money(totals.total)}</td></tr>
        </tbody>
      </table>

      <div className="qt-keep">
        <h3 className="qt-label">{d("sectionScope")}</h3>
        <ul className="qt-bullets">
          {includes.length > 0 && (
            <li>
              {d("includes")}
              <ul className="qt-sublist">{includes.map((item, i) => <li key={i}>{item}</li>)}</ul>
            </li>
          )}
          {excludes.length > 0 && (
            <li>
              {d("excludes")}
              <ul className="qt-sublist">{excludes.map((item, i) => <li key={i}>{item}</li>)}</ul>
            </li>
          )}
          <li>{d("changes")}</li>
        </ul>
      </div>

      {conditions.length > 0 && (
        <div className="qt-keep">
          <h3 className="qt-label">{d("sectionConditions")}</h3>
          <table className="qt-grid qt-cond">
            <tbody>
              {conditions.map(([label, value]) => (
                <tr key={label}><th>{label}</th><td>{value}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="qt-keep qt-accept">
        <h3>{d("acceptance")}</h3>
        <p>{d("acceptanceText")}</p>
        <div className="qt-sign">
          <div><span />{d("signClient")}</div>
          <div><span />{d("signCoral")}</div>
        </div>
      </div>
      <div className="qt-footer">{d("footer", { date: date(quote.validUntil) || blank })}</div>
    </section>
  );
}

/** Full-screen quote preview. The Print button opens the browser dialog (also used to save as PDF). */
export function QuotePrint({
  quote,
  onClose,
  labels,
}: {
  quote: Quote | QuoteInput;
  onClose: () => void;
  labels: { print: string; close: string; preview: string };
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="pm-overlay qt-overlay" role="dialog" aria-modal="true" aria-label={labels.preview}>
      <div className="pm-toolbar">
        <button type="button" className="pm-btn pm-btn-primary" onClick={() => window.print()}>
          <Printer size={16} />
          {labels.print}
        </button>
        <button type="button" className="pm-btn" onClick={onClose} aria-label={labels.close}>
          <X size={16} />
          {labels.close}
        </button>
      </div>
      <div className="pm-scroll">
        <QuoteSheet quote={quote} />
      </div>
    </div>,
    document.body
  );
}
