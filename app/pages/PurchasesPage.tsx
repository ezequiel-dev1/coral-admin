"use client";
import { useState, useEffect, useMemo } from "react";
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
import { Plus, Pencil, Trash2 } from "lucide-react";
import {
  fetchPurchases,
  createPurchase,
  updatePurchase,
  deletePurchase,
  Purchase,
  PurchaseInput,
} from "../lib/dynamodb";
import { PURCHASE_CATEGORIES, computeLineTotal, sumTotals, toNumber } from "../lib/purchases";

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function today(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function emptyForm(date = today(), store = "", category = "ingredients"): PurchaseInput {
  return { date, store, description: "", category, quantity: "1", unitPrice: "", total: "", notes: "" };
}

const fieldClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function PurchasesPage() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Purchase | null>(null);
  const [form, setForm] = useState<PurchaseInput>(emptyForm());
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

  const stores = useMemo(
    () => Array.from(new Set(rows.map((r) => r.store).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );

  function openCreate() {
    setEditing(null);
    setForm(emptyForm());
    setError("");
    setShowModal(true);
  }

  function openEdit(row: Purchase) {
    const { id: _id, ...rest } = row;
    void _id;
    setEditing(row);
    setForm(rest);
    setError("");
    setShowModal(true);
  }

  /** Qty or unit price edits recompute the paid total; the total can still be overridden afterwards. */
  function setQtyOrPrice(patch: Partial<Pick<PurchaseInput, "quantity" | "unitPrice">>) {
    const next = { ...form, ...patch };
    const hasPrice = toNumber(next.unitPrice) > 0;
    setForm({ ...next, total: hasPrice ? computeLineTotal(next.quantity, next.unitPrice).toFixed(2) : next.total });
  }

  const valid =
    form.date !== "" && form.store.trim() !== "" && form.description.trim() !== "" && toNumber(form.total) > 0;

  async function handleSave(addAnother: boolean) {
    if (!valid) return;
    setSaving(true);
    setError("");
    try {
      const clean: PurchaseInput = {
        ...form,
        store: form.store.trim(),
        description: form.description.trim(),
        notes: form.notes.trim(),
        quantity: String(toNumber(form.quantity) || 1),
        // CurrencyInput hands back formatted text ("$1,299.56"); store plain numbers.
        unitPrice: toNumber(form.unitPrice || form.total).toFixed(2),
        total: toNumber(form.total).toFixed(2),
      };
      if (editing) {
        await updatePurchase(editing.id, clean);
      } else {
        await createPurchase(clean);
      }
      await load();
      if (addAnother && !editing) {
        setForm(emptyForm(clean.date, clean.store, clean.category));
      } else {
        setShowModal(false);
      }
    } catch (err) {
      console.error("Failed to save purchase:", err);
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
        <Button onClick={openCreate}>
          <Plus data-icon="inline-start" />
          {t("purchases.add")}
        </Button>
      </div>

      <CoralDataGrid
        data={rows}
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
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? t("purchases.edit") : t("purchases.add")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>{t("purchases.date")}</Label>
                <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </div>
              <div className="grid gap-2">
                <Label>{t("purchases.store")}</Label>
                <Input
                  list="purchase-stores"
                  value={form.store}
                  onChange={(e) => setForm({ ...form, store: e.target.value })}
                  placeholder={t("purchases.storePlaceholder")}
                />
                <datalist id="purchase-stores">
                  {stores.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>
            </div>
            <div className="grid grid-cols-[1fr_180px] gap-4">
              <div className="grid gap-2">
                <Label>{t("purchases.description")}</Label>
                <Input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder={t("purchases.descriptionPlaceholder")}
                  autoFocus
                />
              </div>
              <div className="grid gap-2">
                <Label>{t("purchases.category")}</Label>
                <select
                  className={fieldClass}
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                >
                  {PURCHASE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t(`purchases.categories.${c}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="grid gap-2">
                <Label>{t("purchases.quantity")}</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={form.quantity}
                  onChange={(e) => setQtyOrPrice({ quantity: e.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label>{t("purchases.unitPrice")}</Label>
                <CurrencyInput
                  value={form.unitPrice}
                  onChange={(v) => setQtyOrPrice({ unitPrice: v })}
                  step={1}
                  placeholder="0"
                />
              </div>
              <div className="grid gap-2">
                <Label>{t("purchases.total")}</Label>
                <CurrencyInput
                  value={form.total}
                  onChange={(v) => setForm({ ...form, total: v })}
                  step={1}
                  placeholder="0"
                />
              </div>
            </div>
            <div className="grid gap-2">
              <Label>{t("purchases.notes")}</Label>
              <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowModal(false)}>
              {t("purchases.cancel")}
            </Button>
            {!editing && (
              <Button variant="outline" onClick={() => handleSave(true)} disabled={saving || !valid}>
                {t("purchases.saveAndAdd")}
              </Button>
            )}
            <Button onClick={() => handleSave(false)} disabled={saving || !valid}>
              {saving ? t("purchases.saving") : t("purchases.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
