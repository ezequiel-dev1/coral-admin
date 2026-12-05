"use client";
import { useState, useEffect, useMemo, useId } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { useAuth } from "../auth/AuthProvider";
import { CoralDataGrid, ColumnDef } from "@/components/ui/data-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Plus, Pencil, Trash2, Copy, Printer, X } from "lucide-react";
import {
  Quote,
  QuoteInput,
  QuoteLanguage,
  QuoteStatus,
  QUOTE_STATUSES,
  createQuote,
  deleteQuote,
  emptyQuote,
  fetchQuotes,
  lineAmount,
  nextQuoteNumber,
  quoteTotals,
  todayStr,
  updateQuote,
} from "../lib/quotes";
import { formatMXN } from "../lib/payroll";
import { QuotePrint } from "./QuotePrint";

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const textareaClass =
  "min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const LANGUAGES: QuoteLanguage[] = ["es-MX", "en-US"];

function num(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function statusVariant(s: QuoteStatus): "default" | "secondary" | "destructive" | "outline" {
  if (s === "accepted") return "default";
  if (s === "rejected" || s === "expired") return "destructive";
  return "secondary";
}

export function QuotesPage() {
  const { t, lang } = useTranslation();
  const { user } = useAuth();
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | QuoteStatus>("all");
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Quote | null>(null);
  const [form, setForm] = useState<QuoteInput>(() => emptyQuote([], "es-MX"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [previewing, setPreviewing] = useState<Quote | null>(null);
  const fieldId = useId();

  useEffect(() => {
    load();
  }, []);

  async function load({ silent = false }: { silent?: boolean } = {}) {
    if (!silent) setLoading(true);
    try {
      setQuotes(await fetchQuotes());
    } catch (err) {
      console.error("Failed to fetch quotes:", err);
    } finally {
      setLoading(false);
    }
  }

  const docLang: QuoteLanguage = lang === "en-US" ? "en-US" : "es-MX";

  function openCreate() {
    setEditing(null);
    setForm(emptyQuote(quotes, docLang, user?.name ?? ""));
    setError("");
    setShowModal(true);
  }

  function openEdit(q: Quote) {
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = q;
    void _id; void _c; void _u;
    setEditing(q);
    setForm(rest);
    setError("");
    setShowModal(true);
  }

  async function handleDuplicate(q: Quote) {
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = q;
    void _id; void _c; void _u;
    try {
      await createQuote({ ...rest, number: nextQuoteNumber(quotes), status: "draft", date: todayStr() });
      await load({ silent: true });
    } catch (err) {
      console.error("Failed to duplicate quote:", err);
      alert(t("quotes.saveError"));
    }
  }

  const set = <K extends keyof QuoteInput>(k: K, v: QuoteInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setLine = (i: number, patch: Partial<QuoteInput["lines"][number]>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l, idx) => (idx === i ? { ...l, ...patch } : l)) }));
  const totals = quoteTotals(form);
  const canSave = form.lines.some((l) => l.description.trim() !== "");

  async function handleSave() {
    if (!canSave) {
      setError(t("quotes.needService"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload: QuoteInput = {
        ...form,
        clientName: form.clientName.trim(),
        lines: form.lines.filter((l) => l.description.trim() !== "").map((l) => ({ ...l, description: l.description.trim() })),
      };
      if (editing) await updateQuote({ ...editing, ...payload });
      else await createQuote(payload);
      setShowModal(false);
      setEditing(null);
      await load({ silent: true });
    } catch (err) {
      console.error("Failed to save quote:", err);
      setError(t("quotes.saveError"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(q: Quote) {
    if (!confirm(t("quotes.confirmDelete", { name: `${q.number} ${q.clientName}`.trim() }))) return;
    try {
      await deleteQuote(q.id);
      await load({ silent: true });
    } catch (err) {
      console.error("Failed to delete quote:", err);
      alert(t("quotes.deleteError"));
    }
  }

  const formatDate = (s: string) =>
    s ? new Date(`${s}T00:00:00`).toLocaleDateString(lang, { day: "2-digit", month: "short", year: "numeric" }) : "";

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return quotes.filter(
      (x) =>
        (statusFilter === "all" || x.status === statusFilter) &&
        (!q || `${x.number} ${x.clientName} ${x.eventType}`.toLocaleLowerCase().includes(q))
    );
  }, [quotes, search, statusFilter]);

  const actionButtons = (q: Quote) => (
    <>
      <Button variant="ghost" size="icon-sm" onClick={() => setPreviewing(q)} aria-label={t("quotes.printPreview")} title={t("quotes.printPreview")}>
        <Printer />
      </Button>
      <Button variant="ghost" size="icon-sm" onClick={() => openEdit(q)} aria-label={t("quotes.edit")} title={t("quotes.edit")}>
        <Pencil />
      </Button>
      <Button variant="ghost" size="icon-sm" onClick={() => handleDuplicate(q)} aria-label={t("quotes.duplicate")} title={t("quotes.duplicate")}>
        <Copy />
      </Button>
      <Button variant="ghost" size="icon-sm" onClick={() => handleDelete(q)} aria-label={t("quotes.delete")} title={t("quotes.delete")}>
        <Trash2 />
      </Button>
    </>
  );

  const columns: ColumnDef<Quote, unknown>[] = useMemo(
    () => [
      { accessorKey: "number", header: t("quotes.number"), size: 120 },
      { accessorKey: "clientName", header: t("quotes.client"), size: 240 },
      { accessorKey: "eventType", header: t("quotes.eventType"), size: 180 },
      { id: "eventDate", accessorFn: (q) => q.eventDate, header: t("quotes.eventDate"), size: 140, cell: ({ row }) => formatDate(row.original.eventDate) },
      { id: "validUntil", accessorFn: (q) => q.validUntil, header: t("quotes.validUntil"), size: 140, cell: ({ row }) => formatDate(row.original.validUntil) },
      {
        accessorKey: "status",
        header: t("quotes.status"),
        size: 140,
        meta: { filterVariant: "checkbox", filterLabel: (v: string) => t(`quotes.status_${v}`) },
        cell: ({ row }) => <Badge variant={statusVariant(row.original.status)}>{t(`quotes.status_${row.original.status}`)}</Badge>,
      },
      { id: "total", accessorFn: (q) => quoteTotals(q).total, header: t("quotes.total"), size: 140, cell: ({ row }) => formatMXN(quoteTotals(row.original).total) },
      { id: "actions", header: "", size: 170, cell: ({ row }) => <div className="flex gap-1">{actionButtons(row.original)}</div> },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, lang, quotes]
  );

  const id = (name: string) => `${fieldId}-${name}`;
  const field = (name: keyof QuoteInput, label: string, type = "text", extra: Record<string, unknown> = {}) => (
    <div className="grid gap-2">
      <Label htmlFor={id(name)}>{label}</Label>
      <Input id={id(name)} type={type} value={String(form[name] ?? "")} onChange={(e) => set(name, (type === "number" ? num(e.target.value) : e.target.value) as never)} {...extra} />
    </div>
  );

  return (
    <div className="page">
      <div className="page-header flex items-center justify-between">
        <div>
          <h1>{t("quotes.title")}</h1>
          <p className="page-subtitle">{t("quotes.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2" style={{ flexDirection: "row" }}>
          <Button onClick={openCreate}>
            <Plus data-icon="inline-start" />
            {t("quotes.addItem")}
          </Button>
        </div>
      </div>

      <div className="assets-desktop-grid">
        <CoralDataGrid
          data={quotes}
          columns={columns}
          loading={loading}
          height={650}
          defaultPageSize={50}
          defaultSorting={[{ id: "number", desc: true }]}
        />
      </div>

      <section className="assets-mobile-list" aria-label={t("quotes.title")}>
        <div className="assets-mobile-filters">
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("quotes.search")} aria-label={t("quotes.search")} />
          <select className={selectClass} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as "all" | QuoteStatus)} aria-label={t("quotes.status")}>
            <option value="all">{t("quotes.allStatuses")}</option>
            {QUOTE_STATUSES.map((s) => (
              <option key={s} value={s}>{t(`quotes.status_${s}`)}</option>
            ))}
          </select>
        </div>
        {loading ? (
          <p className="assets-mobile-empty">{t("quotes.loading")}</p>
        ) : filtered.length === 0 ? (
          <p className="assets-mobile-empty">{t("quotes.noQuotes")}</p>
        ) : (
          <div className="assets-mobile-cards">
            {filtered.map((q) => (
              <article className="asset-mobile-card" key={q.id}>
                <div className="asset-mobile-card-head">
                  <h2>{q.clientName ? `${q.number} · ${q.clientName}` : q.number}</h2>
                  <Badge variant={statusVariant(q.status)}>{t(`quotes.status_${q.status}`)}</Badge>
                </div>
                <dl className="asset-mobile-details">
                  <div><dt>{t("quotes.eventType")}</dt><dd>{q.eventType || "—"}</dd></div>
                  <div><dt>{t("quotes.eventDate")}</dt><dd>{formatDate(q.eventDate) || "—"}</dd></div>
                  <div><dt>{t("quotes.total")}</dt><dd>{formatMXN(quoteTotals(q).total)}</dd></div>
                </dl>
                <div className="flex justify-end gap-1 border-t pt-2">{actionButtons(q)}</div>
              </article>
            ))}
          </div>
        )}
      </section>

      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto overflow-x-hidden grid-cols-[minmax(0,1fr)]">
          <DialogHeader>
            <DialogTitle>{editing ? t("quotes.editItem") : t("quotes.newTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid min-w-0 gap-4 py-2">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {field("number", t("quotes.number"))}
              {field("date", t("quotes.date"), "date")}
              {field("validUntil", t("quotes.validUntil"), "date")}
              {field("advisor", t("quotes.advisor"))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor={id("status")}>{t("quotes.status")}</Label>
                <select id={id("status")} className={selectClass} value={form.status} onChange={(e) => set("status", e.target.value as QuoteStatus)}>
                  {QUOTE_STATUSES.map((s) => <option key={s} value={s}>{t(`quotes.status_${s}`)}</option>)}
                </select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor={id("language")}>{t("quotes.documentLanguage")}</Label>
                <select id={id("language")} className={selectClass} value={form.language} onChange={(e) => set("language", e.target.value as QuoteLanguage)}>
                  {LANGUAGES.map((l) => <option key={l} value={l}>{t(`quotes.lang_${l}`)}</option>)}
                </select>
              </div>
            </div>

            <h3 className="text-sm font-semibold">{t("quotes.sectionEvent")}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {field("clientName", t("quotes.client"))}
              {field("eventType", t("quotes.eventType"))}
              {field("location", t("quotes.location"))}
              {field("guests", t("quotes.guests"), "number", { min: 0, step: "1", inputMode: "numeric" })}
            </div>
            <div className="grid grid-cols-3 gap-3">
              {field("eventDate", t("quotes.eventDate"), "date")}
              {field("startTime", t("quotes.startTime"), "time")}
              {field("endTime", t("quotes.endTime"), "time")}
            </div>

            <h3 className="text-sm font-semibold">{t("quotes.sectionServices")}</h3>
            <div className="grid gap-2">
              {form.lines.map((l, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_72px_104px_104px_32px] items-end gap-2">
                  <div className="grid gap-1">
                    {i === 0 && <Label htmlFor={id(`l${i}d`)}>{t("quotes.concept")}</Label>}
                    <Input id={id(`l${i}d`)} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
                  </div>
                  <div className="grid gap-1">
                    {i === 0 && <Label htmlFor={id(`l${i}q`)}>{t("quotes.quantity")}</Label>}
                    <Input id={id(`l${i}q`)} type="number" min={0} step="1" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: num(e.target.value) })} />
                  </div>
                  <div className="grid gap-1">
                    {i === 0 && <Label htmlFor={id(`l${i}p`)}>{t("quotes.unitPrice")}</Label>}
                    <Input id={id(`l${i}p`)} type="number" min={0} step="0.01" inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: num(e.target.value) })} />
                  </div>
                  <div className="grid gap-1">
                    {i === 0 && <Label>{t("quotes.amount")}</Label>}
                    <Input value={formatMXN(lineAmount(l))} readOnly disabled />
                  </div>
                  <Button type="button" variant="ghost" size="icon-sm" disabled={form.lines.length === 1} onClick={() => set("lines", form.lines.filter((_, idx) => idx !== i))} aria-label={t("quotes.removeLine")}>
                    <X />
                  </Button>
                </div>
              ))}
              <div>
                <Button type="button" variant="outline" size="sm" onClick={() => set("lines", [...form.lines, { description: "", quantity: 1, unitPrice: 0 }])}>
                  <Plus data-icon="inline-start" />
                  {t("quotes.addLine")}
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="grid gap-2">
                <Label htmlFor={id("discount")}>{t("quotes.discount")} ({t("quotes.optional")})</Label>
                <Input id={id("discount")} type="number" min={0} step="0.01" inputMode="decimal" value={form.discount || ""} placeholder="0.00" onChange={(e) => set("discount", num(e.target.value))} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor={id("taxRate")}>{t("quotes.taxRate")}</Label>
                <Input id={id("taxRate")} type="number" min={0} step="0.01" inputMode="decimal" value={Math.round(form.taxRate * 10000) / 100} onChange={(e) => set("taxRate", num(e.target.value) / 100)} />
              </div>
              <div className="col-span-2 grid content-end text-right text-sm">
                <span>{t("quotes.subtotal")}: {formatMXN(totals.subtotal)}</span>
                <span>{t("quotes.tax")}: {formatMXN(totals.tax)}</span>
                <strong>{t("quotes.grandTotal")}: {formatMXN(totals.total)}</strong>
              </div>
            </div>

            <h3 className="text-sm font-semibold">{t("quotes.sectionScope")}</h3>
            <div className="grid gap-2">
              <Label htmlFor={id("includes")}>{t("quotes.includes")}</Label>
              <textarea id={id("includes")} className={textareaClass} value={form.includes} onChange={(e) => set("includes", e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={id("excludes")}>{t("quotes.excludes")}</Label>
              <textarea id={id("excludes")} className={textareaClass} value={form.excludes} onChange={(e) => set("excludes", e.target.value)} />
            </div>

            <h3 className="text-sm font-semibold">{t("quotes.sectionConditions")}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {field("depositPercent", t("quotes.depositPercent"), "number", { min: 0, max: 100, step: "1", inputMode: "decimal" })}
              <div className="grid gap-2">
                <Label>{t("quotes.deposit")}</Label>
                <Input value={formatMXN(totals.deposit)} readOnly disabled />
              </div>
              {field("balanceDueDate", t("quotes.balanceDueDate"), "date")}
            </div>
            {field("paymentMethod", t("quotes.paymentMethod"))}
            <div className="grid gap-2">
              <Label htmlFor={id("bankDetails")}>{t("quotes.bankDetails")}</Label>
              <textarea id={id("bankDetails")} className={textareaClass} value={form.bankDetails} onChange={(e) => set("bankDetails", e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={id("cancellationPolicy")}>{t("quotes.cancellationPolicy")}</Label>
              <textarea id={id("cancellationPolicy")} className={textareaClass} value={form.cancellationPolicy} onChange={(e) => set("cancellationPolicy", e.target.value)} />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowModal(false)}>{t("quotes.cancel")}</Button>
            <Button onClick={handleSave} disabled={saving}>{saving ? t("quotes.saving") : t("quotes.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>


      {previewing && (
        <QuotePrint
          quote={previewing}
          onClose={() => setPreviewing(null)}
          labels={{ print: t("quotes.print"), close: t("quotes.close"), preview: t("quotes.printPreview") }}
        />
      )}
    </div>
  );
}
