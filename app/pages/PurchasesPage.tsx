"use client";
import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { CoralDataGrid, ColumnDef } from "@/components/ui/data-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Plus, Pencil, Trash2, Paperclip, Loader2, ClipboardCopy, Check } from "lucide-react";
import { authedFetch } from "../lib/apiFetch";
import type { ReceiptData } from "../lib/receiptParse";
import { parsePurchaseJson, purchaseAiPrompt, purchaseToJsonText } from "../lib/purchaseJson";
import {
  fetchPurchases,
  createPurchase,
  updatePurchase,
  deletePurchase,
  Purchase,
  PurchaseInput,
} from "../lib/dynamodb";
import { ReportRangePicker, defaultRange, rangeBounds, toInputDate } from "./ReportRangePicker";
import { PURCHASE_CATEGORIES, computeLineTotal, impliedUnitPrice, sumTotals, toNumber } from "../lib/purchases";

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function today(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** One item of a purchase while the dialog is open. `key` only identifies the row in the list. */
type LineForm = Omit<PurchaseInput, "date" | "store"> & { key: number };
function emptyLine(key: number, category = "ingredients"): LineForm {
  return { key, description: "", category, quantity: "1", unitPrice: "", total: "", notes: "" };
}
/** A line the user has not typed anything into; it is skipped on save. */
function isBlankLine(l: LineForm): boolean {
  return l.description.trim() === "" && toNumber(l.total) === 0 && toNumber(l.unitPrice) === 0 && l.notes.trim() === "";
}
const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;
const RECEIPT_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,image/gif";
/** Phone photos are often over the upload limit; redraw them smaller as JPEG. */
async function shrinkImage(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("resize failed");
  return new File([blob], "receipt.jpg", { type: "image/jpeg" });
}
/** Accepts "1.5" and "1,5"; keeps digits and a single decimal point. */
function cleanDecimal(value: string): string {
  const v = value.replace(",", ".").replace(/[^0-9.]/g, "");
  const dot = v.indexOf(".");
  return dot === -1 ? v : v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, "");
}
const LINE_GRID = "grid grid-cols-[minmax(0,2fr)_130px_70px_110px_110px_minmax(0,1fr)_32px] items-center gap-2";
const fieldClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function PurchasesPage() {
  const { t } = useTranslation();
  const [range, setRange] = useState(defaultRange);
  const [grouped, setGrouped] = useState(true);
  const [rows, setRows] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Purchase | null>(null);
  const [date, setDate] = useState(today());
  const [store, setStore] = useState("");
  const nextKey = useRef(1);
  const receiptInput = useRef<HTMLInputElement>(null);
  const [scanning, setScanning] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);
  const [tab, setTab] = useState<"form" | "json">("form");
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState("");
  const [lines, setLines] = useState<LineForm[]>(() => [emptyLine(0)]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    try {
      setRows(await fetchPurchases());
    } catch (err) {
      console.error("Failed to fetch purchases:", err);
    } finally {
      setLoading(false);
    }
  }

  const visibleRows = useMemo(() => {
    const { start, end } = rangeBounds(range);
    const from = toInputDate(start);
    const to = toInputDate(end);
    return rows.filter((r) => r.date >= from && r.date < to);
  }, [rows, range]);
  const stores = useMemo(
    () => Array.from(new Set(rows.map((r) => r.store).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );

  /** Stores matching what was typed; the full list when the box is empty or holds an exact store name. */
  const storeOptions = useMemo(() => {
    const q = store.trim().toLowerCase();
    if (!q || stores.some((x) => x.toLowerCase() === q)) return stores;
    return stores.filter((x) => x.toLowerCase().includes(q));
  }, [stores, store]);
  function openCreate() {
    setEditing(null);
    setDate(today());
    setStore("");
    setLines([emptyLine(nextKey.current++)]);
    setTab("form");
    setJsonError("");
    setError("");
    setShowModal(true);
  }
  function openEdit(row: Purchase) {
    const { id: _id, date: d, store: st, ...rest } = row;
    void _id;
    setEditing(row);
    setDate(d);
    setStore(st);
    setLines([{ ...rest, key: nextKey.current++ }]);
    setTab("form");
    setJsonError("");
    setError("");
    setShowModal(true);
  }
  function updateLine(key: number, patch: Partial<LineForm>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }
  /** Qty or unit price edits recompute the paid total; the total can still be overridden afterwards. */
  function setQtyOrPrice(line: LineForm, patch: Partial<Pick<LineForm, "quantity" | "unitPrice">>) {
    const next = { ...line, ...patch };
    const hasPrice = toNumber(next.unitPrice) > 0;
    updateLine(line.key, { ...patch, total: hasPrice ? computeLineTotal(next.quantity, next.unitPrice).toFixed(2) : next.total });
  }
  /** Entering the paid total fills the unit price when none was typed. */
  function setTotal(line: LineForm, total: string) {
    const patch: Partial<LineForm> = { total };
    if (toNumber(line.unitPrice) === 0 && toNumber(total) > 0) {
      patch.unitPrice = impliedUnitPrice(total, line.quantity).toFixed(2);
    }
    updateLine(line.key, patch);
  }
  /** Sends a receipt (PDF or photo) to be read, then fills the dialog for the user to review. Nothing is saved here. */
  async function handleReceipt(picked: File) {
    setError("");
    setScanning(true);
    try {
      let file = picked;
      if (file.type.startsWith("image/") && file.size > 3 * 1024 * 1024) file = await shrinkImage(file);
      if (file.size > RECEIPT_MAX_BYTES) {
        setError(t("purchases.scanTooBig"));
        return;
      }
      const form = new FormData();
      form.append("file", file);
      const response = await authedFetch("/api/purchases/interpret", { method: "POST", body: form });
      if (!response.ok) throw new Error(String(response.status));
      const data = (await response.json()) as ReceiptData;
      if (data.items.length === 0) {
        setError(t("purchases.scanEmpty"));
        return;
      }
      if (data.date) setDate(data.date);
      if (data.store) setStore(data.store);
      const read = data.items.map((i) => ({ ...i, notes: "", key: nextKey.current++ }));
      const merged = [...lines.filter((l) => !isBlankLine(l)), ...read];
      setLines(merged);
      setJsonText(jsonFromForm(data.date || date, data.store || store, merged));
      setJsonError("");
    } catch (err) {
      console.error("Failed to read receipt:", err);
      setError(t("purchases.scanError"));
    } finally {
      setScanning(false);
      if (receiptInput.current) receiptInput.current.value = "";
    }
  }
  /** Writes the dialog's current values into the JSON editor. */
  function jsonFromForm(d = date, s = store, ls = lines): string {
    return purchaseToJsonText({ date: d, store: s, items: ls.filter((l) => !isBlankLine(l)) });
  }
  function openTab(next: "form" | "json") {
    // Leaving the editor keeps the last valid values, so a half-typed JSON error no longer applies.
    if (next === "json") setJsonText(jsonFromForm());
    setJsonError("");
    setTab(next);
  }
  /** Applies what was typed in the JSON editor to the form; invalid JSON is reported and not applied. */
  function handleJsonChange(text: string) {
    setJsonText(text);
    const result = parsePurchaseJson(text);
    if (!result.ok) {
      setJsonError(result.error);
      return;
    }
    setJsonError("");
    const { date: d, store: s, items } = result.data;
    if (d !== undefined) setDate(d);
    if (s !== undefined) setStore(s);
    setLines(items.length > 0 ? items.map((i) => ({ ...i, key: nextKey.current++ })) : [emptyLine(nextKey.current++)]);
  }
  async function copyAiPrompt() {
    try {
      await navigator.clipboard.writeText(purchaseAiPrompt());
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy prompt:", err);
      setError(t("purchases.copyPromptError"));
    }
  }
  function addLine() {
    setLines((prev) => [...prev, emptyLine(nextKey.current++, prev[prev.length - 1]?.category)]);
  }
  function removeLine(key: number) {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  }
  const filledLines = lines.filter((l) => !isBlankLine(l));
  const valid =
    date !== "" &&
    store.trim() !== "" &&
    filledLines.length > 0 &&
    filledLines.every((l) => l.description.trim() !== "" && toNumber(l.total) > 0);
  const lineTotal = sumTotals(filledLines);
  const canSave = valid && !jsonError;
  function toInput(l: LineForm): PurchaseInput {
    return {
      date,
      store: store.trim(),
      category: l.category,
      description: l.description.trim(),
      notes: l.notes.trim(),
      quantity: String(toNumber(l.quantity) || 1),
      // CurrencyInput hands back formatted text ("$1,299.56"); store plain numbers.
      unitPrice: toNumber(l.unitPrice || l.total).toFixed(2),
      total: toNumber(l.total).toFixed(2),
    };
  }
  async function handleSave(addAnother: boolean) {
    if (!valid) return;
    setSaving(true);
    setError("");
    const saved = new Set<number>();
    try {
      for (const l of filledLines) {
        if (editing) await updatePurchase(editing.id, toInput(l));
        else await createPurchase(toInput(l));
        saved.add(l.key);
      }
      await load();
      if (addAnother && !editing) {
        const last = lines[lines.length - 1];
        setLines([emptyLine(nextKey.current++, last?.category)]);
      } else {
        setShowModal(false);
      }
    } catch (err) {
      console.error("Failed to save purchase:", err);
      // Keep only the lines that were not saved, so a retry does not duplicate the others.
      if (saved.size > 0) {
        setLines((prev) => prev.filter((l) => !saved.has(l.key)));
        await load();
      }
      setError(t("purchases.saveError"));
    } finally {
      setSaving(false);
    }
  }
  async function handleDelete(row: Purchase) {
    if (!confirm(t("purchases.confirmDelete"))) return;
    try {
      await deletePurchase(row.id);
      await load();
    } catch (err) {
      console.error("Failed to delete purchase:", err);
    }
  }

  const columns: ColumnDef<Purchase, unknown>[] = useMemo(
    () => [
      { accessorKey: "date", header: t("purchases.date"), size: 110 },
      { accessorKey: "store", header: t("purchases.store"), size: 160, meta: { filterVariant: "checkbox" } },
      {
        accessorKey: "description",
        header: t("purchases.description"),
        size: 280,
      },
      {
        accessorKey: "category",
        header: t("purchases.category"),
        size: 160,
        meta: { filterVariant: "checkbox" },
        cell: ({ getValue }) => {
          const key = getValue() as string;
          return <Badge variant="secondary">{t(`purchases.categories.${key}`)}</Badge>;
        },
      },
      { accessorKey: "quantity", header: t("purchases.quantity"), size: 80 },
      {
        accessorKey: "unitPrice",
        header: t("purchases.unitPrice"),
        size: 120,
        cell: ({ getValue }) => money(toNumber(getValue() as string)),
      },
      {
        accessorKey: "total",
        header: t("purchases.total"),
        size: 120,
        cell: ({ getValue }) => <span className="font-medium">{money(toNumber(getValue() as string))}</span>,
        aggregationFn: (_id, leafRows) => leafRows.reduce((sum, r) => sum + toNumber((r.original as Purchase).total), 0),
        aggregatedCell: ({ getValue }) => <span className="font-semibold">{money(getValue() as number)}</span>,
      },
      { accessorKey: "notes", header: t("purchases.notes"), size: 200 },
      {
        id: "actions",
        header: "",
        size: 80,
        cell: ({ row }) => (
          <div className="flex gap-1">
            <Button variant="ghost" size="icon-sm" onClick={() => openEdit(row.original)} aria-label="Edit">
              <Pencil />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => handleDelete(row.original)} aria-label="Delete">
              <Trash2 />
            </Button>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t],
  );

  return (
    <div className="page">
      <div className="page-header flex items-center justify-between">
        <div>
          <h1>{t("purchases.title")}</h1>
          <p className="page-subtitle">
            {t("purchases.subtitle")} — {rows.length} {t("purchases.records")}
          </p>
        </div>
        <div className="items-end gap-3">
          <div className="flex flex-wrap items-center justify-end gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} />
              {t("purchases.groupBy")}
            </label>
            <ReportRangePicker value={range} onChange={setRange} />
          </div>
          <Button onClick={openCreate}>
            <Plus data-icon="inline-start" />
            {t("purchases.add")}
          </Button>
        </div>
      </div>

      <CoralDataGrid
        data={visibleRows}
        grouping={grouped ? ["date", "store"] : []}
        paginate={false}
        columns={columns}
        loading={loading}
        height={700}
        defaultPageSize={100}
        defaultSorting={[{ id: "date", desc: true }]}
        footerSummary={(filtered) => (
          <span>
            <span className="text-[var(--text-muted)]">{t("purchases.grandTotal")}:</span>{" "}
            <strong>{money(sumTotals(filtered))}</strong>
          </span>
        )}
      />

      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className={editing ? "sm:max-w-3xl" : "sm:max-w-5xl"}>
          <DialogHeader>
            <DialogTitle>{editing ? t("purchases.edit") : t("purchases.add")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            {!editing && (
              <div className="inline-flex w-fit rounded-lg border border-input p-0.5 text-sm" role="tablist">
                {(["form", "json"] as const).map((k) => (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => openTab(k)}
                    className={`rounded-md px-3 py-1 cursor-pointer ${tab === k ? "bg-[#3D4F9B] text-white" : "text-[var(--text-muted)]"}`}
                  >
                    {k === "form" ? t("purchases.tabForm") : "JSON"}
                  </button>
                ))}
              </div>
            )}
            {tab === "json" && !editing && (
              <div className="grid gap-2">
                <textarea
                  value={jsonText}
                  onChange={(e) => handleJsonChange(e.target.value)}
                  spellCheck={false}
                  rows={18}
                  className="w-full rounded-lg border border-input bg-transparent p-2.5 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                {jsonError ? (
                  <p className="text-sm text-red-600">
                    {t("purchases.jsonInvalid")}: {jsonError}
                  </p>
                ) : (
                  <p className="text-xs text-[var(--text-muted)]">{t("purchases.jsonHint")}</p>
                )}
              </div>
            )}
            {(tab === "form" || editing) && (<>
            <div className="grid grid-cols-2 gap-4 sm:max-w-xl">
              <div className="grid gap-2">
                <Label>{t("purchases.date")}</Label>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="grid gap-2">
                <Label>{t("purchases.store")}</Label>
                <div className="relative">
                  <Input
                    autoComplete="off"
                    value={store}
                    onChange={(e) => {
                      setStore(e.target.value);
                      setStoreOpen(true);
                    }}
                    onFocus={() => setStoreOpen(true)}
                    onBlur={() => setStoreOpen(false)}
                    placeholder={t("purchases.storePlaceholder")}
                  />
                  {storeOpen && storeOptions.length > 0 && (
                    <ul className="absolute z-50 mt-1 max-h-48 w-full overflow-auto rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10">
                      {storeOptions.map((name) => (
                        <li
                          key={name}
                          // mousedown (not click) so the input's blur does not close the list first
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setStore(name);
                            setStoreOpen(false);
                          }}
                          className="cursor-pointer rounded-md px-2 py-1.5 hover:bg-muted"
                        >
                          {name}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
            <div className="grid gap-2">
              <div className={`${LINE_GRID} px-0.5 text-xs font-medium text-muted-foreground`}>
                <span>{t("purchases.description")}</span>
                <span>{t("purchases.category")}</span>
                <span>{t("purchases.quantity")}</span>
                <span>{t("purchases.unitPrice")}</span>
                <span>{t("purchases.total")}</span>
                <span>{t("purchases.notes")}</span>
                <span />
              </div>
              {lines.map((l, idx) => (
                <div key={l.key} className={LINE_GRID}>
                  <Input
                    value={l.description}
                    onChange={(e) => updateLine(l.key, { description: e.target.value })}
                    placeholder={t("purchases.descriptionPlaceholder")}
                    autoFocus={idx === lines.length - 1}
                  />
                  <select
                    className={fieldClass}
                    value={l.category}
                    onChange={(e) => updateLine(l.key, { category: e.target.value })}
                  >
                    {PURCHASE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {t(`purchases.categories.${c}`)}
                      </option>
                    ))}
                  </select>
                  <Input
                    inputMode="decimal"
                    value={l.quantity}
                    onChange={(e) => setQtyOrPrice(l, { quantity: cleanDecimal(e.target.value) })}
                  />
                  <CurrencyInput
                    value={l.unitPrice}
                    onChange={(v) => setQtyOrPrice(l, { unitPrice: v })}
                    step={1}
                    placeholder="0"
                  />
                  <CurrencyInput value={l.total} onChange={(v) => setTotal(l, v)} step={1} placeholder="0" />
                  <Input value={l.notes} onChange={(e) => updateLine(l.key, { notes: e.target.value })} />
                  {editing ? (
                    <span />
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => removeLine(l.key)}
                      disabled={lines.length === 1}
                      aria-label={t("purchases.removeItem")}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              ))}
              {!editing && (
                <div className="flex items-center justify-between">
                  <Button variant="outline" size="sm" onClick={addLine}>
                    <Plus data-icon="inline-start" />
                    {t("purchases.addItem")}
                  </Button>
                  <span className="text-sm">
                    <span className="text-[var(--text-muted)]">{t("purchases.grandTotal")}:</span>{" "}
                    <strong>{money(lineTotal)}</strong>
                  </span>
                </div>
              )}
            </div>
            </>)}
            {error && <p className="text-sm text-red-600">{error}</p>}
          </div>
          <DialogFooter>
            {!editing && (
              <>
                <input
                  ref={receiptInput}
                  type="file"
                  accept={RECEIPT_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleReceipt(f);
                  }}
                />
                <div className="flex flex-wrap gap-2 sm:mr-auto">
                  <Button variant="outline" onClick={() => receiptInput.current?.click()} disabled={scanning || saving}>
                    {scanning ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Paperclip data-icon="inline-start" />}
                    {scanning ? t("purchases.scanning") : t("purchases.attachReceipt")}
                  </Button>
                  {tab === "json" && (
                    <Button variant="outline" onClick={copyAiPrompt}>
                      {promptCopied ? <Check data-icon="inline-start" /> : <ClipboardCopy data-icon="inline-start" />}
                      {promptCopied ? t("purchases.promptCopied") : t("purchases.copyPrompt")}
                    </Button>
                  )}
                </div>
              </>
            )}
            <Button variant="outline" onClick={() => setShowModal(false)}>
              {t("purchases.cancel")}
            </Button>
            {!editing && (
              <Button variant="outline" onClick={() => handleSave(true)} disabled={saving || !canSave}>
                {t("purchases.saveAndAdd")}
              </Button>
            )}
            <Button onClick={() => handleSave(false)} disabled={saving || !canSave}>
              {saving ? t("purchases.saving") : t("purchases.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
