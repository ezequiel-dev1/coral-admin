"use client";

import { useState, useEffect, useMemo, useId } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { CoralDataGrid, ColumnDef } from "@/components/ui/data-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Plus, Pencil, Trash2 } from "lucide-react";
import {
  fetchAssets,
  createAsset,
  updateAsset,
  deleteAsset,
  Asset,
  AssetInput,
  AssetCategory,
} from "../lib/dynamodb";
import { formatMXN } from "../lib/payroll";
import { capitalize } from "../lib/text";

const CATEGORIES: AssetCategory[] = ["kitchenFurniture", "diningFurniture", "utensil", "consumable"];

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function emptyForm(): AssetInput {
  return { description: "", quantity: 1, unit: "pz", category: "utensil", unitPrice: 0, total: 0 };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function nonNegative(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function AssetsPage() {
  const { t } = useTranslation();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [mobileSearch, setMobileSearch] = useState("");
  const [mobileCategory, setMobileCategory] = useState<"all" | AssetCategory>("all");

  const [showModal, setShowModal] = useState(false);
  /** Card being edited in place (card view only). The grid view keeps using the dialog. */
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Asset | null>(null);
  const [form, setForm] = useState<AssetInput>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    load();
  }, []);

  async function load({ silent = false }: { silent?: boolean } = {}) {
    if (!silent) setLoading(true);
    try {
      setAssets(await fetchAssets());
    } catch (err) {
      console.error("Failed to fetch assets:", err);
    } finally {
      setLoading(false);
    }
  }

  function openCreate() {
    setInlineEditId(null);
    setEditing(null);
    setForm(emptyForm());
    setError("");
    setShowModal(true);
  }

  function startEditing(a: Asset) {
    setEditing(a);
    const { id: _id, createdAt: _createdAt, ...rest } = a;
    void _id;
    void _createdAt;
    setForm(rest);
    setError("");
  }

  /** Grid view: edit in the dialog. */
  function openEdit(a: Asset) {
    setInlineEditId(null);
    startEditing(a);
    setShowModal(true);
  }

  /** Card view: turn the card itself into the form. */
  function openInlineEdit(a: Asset) {
    startEditing(a);
    setShowModal(false);
    setInlineEditId(a.id);
  }

  function cancelInlineEdit() {
    setInlineEditId(null);
    setEditing(null);
    setError("");
  }

  const set = <K extends keyof AssetInput>(k: K, v: AssetInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  // A stored total can differ from quantity × price (imported totals include tax on some rows).
  // Keep it until the quantity or unit price is changed, so saving other fields never rewrites it.
  const formTotal =
    editing && form.quantity === editing.quantity && form.unitPrice === editing.unitPrice
      ? editing.total
      : round2(form.quantity * form.unitPrice * (1 + (form.taxRate ?? 0)));

  /** "incl. 8% tax" for assets whose total includes tax. */
  const taxNote = (rate?: number) =>
    rate ? t("assets.taxIncluded", { rate: String(Math.round(rate * 10000) / 100) }) : "";
  const canSave = form.description.trim() !== "" && form.quantity > 0 && form.unitPrice >= 0;

  async function handleSave() {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      const payload: AssetInput = {
        ...form,
        description: form.description.trim(),
        unit: form.unit.trim() || "pz",
        total: formTotal,
      };
      if (editing) await updateAsset({ ...editing, ...payload });
      else await createAsset(payload);
      setShowModal(false);
      setInlineEditId(null);
      setEditing(null);
      await load({ silent: true });
    } catch (err) {
      console.error("Failed to save asset:", err);
      setError(t("assets.saveError"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(a: Asset) {
    if (!confirm(t("assets.confirmDelete", { name: capitalize(a.description) }))) return;
    try {
      await deleteAsset(a.id);
      if (inlineEditId === a.id) cancelInlineEdit();
      await load({ silent: true });
    } catch (err) {
      console.error("Failed to delete asset:", err);
      alert(t("assets.deleteError"));
    }
  }

  const mobileAssets = useMemo(() => {
    const q = mobileSearch.trim().toLocaleLowerCase();
    return assets.filter(
      (a) => (mobileCategory === "all" || a.category === mobileCategory) && (!q || a.description.toLocaleLowerCase().includes(q))
    );
  }, [assets, mobileSearch, mobileCategory]);
  const mobileTotal = useMemo(() => mobileAssets.reduce((sum, a) => sum + (a.total || 0), 0), [mobileAssets]);

  const fieldId = useId();

  /** Form fields shared by the dialog (grid view) and the inline card editor (card view). */
  function renderFields(mode: "dialog" | "inline") {
    const id = (name: string) => `${fieldId}-${mode}-${name}`;
    return (
      <>
        <div className="grid gap-2">
          <Label htmlFor={id("description")}>{t("assets.description")}</Label>
          <Input
            id={id("description")}
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
            autoFocus={mode === "inline"}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-2">
            <Label htmlFor={id("category")}>{t("assets.category")}</Label>
            <select
              id={id("category")}
              className={selectClass}
              value={form.category}
              onChange={(e) => set("category", e.target.value as AssetCategory)}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{t(`assets.cat_${c}`)}</option>
              ))}
            </select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id("unit")}>{t("assets.unit")}</Label>
            <Input id={id("unit")} value={form.unit} onChange={(e) => set("unit", e.target.value)} />
          </div>
        </div>
        <div className={mode === "dialog" ? "grid grid-cols-3 gap-3" : "grid grid-cols-2 gap-3"}>
          <div className="grid gap-2">
            <Label htmlFor={id("quantity")}>{t("assets.quantity")}</Label>
            <Input
              id={id("quantity")}
              type="number"
              inputMode="numeric"
              min={0}
              step="1"
              value={form.quantity}
              onChange={(e) => set("quantity", nonNegative(e.target.value))}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id("unitPrice")}>{t("assets.unitPrice")}</Label>
            <Input
              id={id("unitPrice")}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={form.unitPrice}
              onChange={(e) => set("unitPrice", nonNegative(e.target.value))}
            />
          </div>
          {mode === "dialog" && (
            <div className="grid gap-2">
              <Label htmlFor={id("total")}>{t("assets.total")}</Label>
              <Input id={id("total")} value={formatMXN(formTotal)} readOnly disabled />
              {form.taxRate ? <small className="asset-tax-note">{taxNote(form.taxRate)}</small> : null}
            </div>
          )}
        </div>
        {mode === "inline" && (
          <p className="asset-inline-total">
            {t("assets.total")}: <strong>{formatMXN(formTotal)}</strong>
            {form.taxRate ? <> <small className="asset-tax-note">{taxNote(form.taxRate)}</small></> : null}
          </p>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </>
    );
  }

  const columns: ColumnDef<Asset, unknown>[] = useMemo(
    () => [
      { id: "description", accessorFn: (a) => capitalize(a.description), header: t("assets.description"), size: 420 },
      {
        id: "quantity",
        header: t("assets.quantity"),
        size: 100,
        accessorFn: (a) => `${a.quantity} ${a.unit}`,
      },
      {
        accessorKey: "category",
        header: t("assets.category"),
        size: 180,
        meta: { filterVariant: "checkbox", filterLabel: (v: string) => t(`assets.cat_${v}`) },
        cell: ({ getValue }) => <Badge variant="secondary">{t(`assets.cat_${getValue() as string}`)}</Badge>,
      },
      {
        accessorKey: "unitPrice",
        header: t("assets.unitPrice"),
        size: 130,
        cell: ({ getValue }) => formatMXN(Number(getValue()) || 0),
      },
      {
        accessorKey: "total",
        header: t("assets.total"),
        size: 170,
        cell: ({ row }) => (
          <span className="asset-total">
            {formatMXN(row.original.total || 0)}
            {row.original.taxRate ? <small className="asset-tax-note">{taxNote(row.original.taxRate)}</small> : null}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        size: 90,
        cell: ({ row }) => (
          <div className="flex gap-1">
            <Button variant="ghost" size="icon-sm" onClick={() => openEdit(row.original)} aria-label={t("assets.editItem")}>
              <Pencil />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => handleDelete(row.original)} aria-label={t("assets.delete")}>
              <Trash2 />
            </Button>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t]
  );

  return (
    <div className="page">
      <div className="page-header flex items-center justify-between">
        <div>
          <h1>{t("assets.title")}</h1>
          <p className="page-subtitle">{t("assets.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2" style={{ flexDirection: "row" }}>
          <Button onClick={openCreate}>
            <Plus data-icon="inline-start" />
            {t("assets.addItem")}
          </Button>
        </div>
      </div>

      <div className="assets-desktop-grid">
      <CoralDataGrid
        data={assets}
        columns={columns}
        loading={loading}
        height={650}
        defaultPageSize={100}
        defaultSorting={[{ id: "description", desc: false }]}
        footerSummary={(rows) => (
          <strong>
            {t("assets.grandTotal")}: {formatMXN(rows.reduce((sum, a) => sum + (a.total || 0), 0))}
          </strong>
        )}
      />
      </div>

      <section className="assets-mobile-list" aria-label={t("assets.title")}>
        <div className="assets-mobile-filters">
          <Input
            type="search"
            value={mobileSearch}
            onChange={(e) => setMobileSearch(e.target.value)}
            placeholder={t("assets.search")}
            aria-label={t("assets.search")}
          />
          <select
            className={selectClass}
            value={mobileCategory}
            onChange={(e) => setMobileCategory(e.target.value as "all" | AssetCategory)}
            aria-label={t("assets.category")}
          >
            <option value="all">{t("assets.allCategories")}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{t(`assets.cat_${c}`)}</option>
            ))}
          </select>
        </div>
        {loading ? (
          <p className="assets-mobile-empty">{t("assets.loading")}</p>
        ) : mobileAssets.length === 0 ? (
          <p className="assets-mobile-empty">{t("assets.noAssets")}</p>
        ) : (
          <>
            <p className="assets-mobile-total"><strong>{t("assets.grandTotal")}: {formatMXN(mobileTotal)}</strong></p>
            <div className="assets-mobile-cards">
              {mobileAssets.map((a) =>
                inlineEditId === a.id ? (
                  <form
                    className="asset-mobile-card asset-mobile-card-editing"
                    key={a.id}
                    aria-label={t("assets.editItem")}
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSave();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && !saving) cancelInlineEdit();
                    }}
                  >
                    {renderFields("inline")}
                    <div className="asset-mobile-actions">
                      <Button type="button" variant="outline" onClick={cancelInlineEdit} disabled={saving}>
                        {t("assets.cancel")}
                      </Button>
                      <Button type="submit" disabled={!canSave || saving}>
                        {saving ? t("assets.saving") : t("assets.save")}
                      </Button>
                    </div>
                  </form>
                ) : (
                <article className="asset-mobile-card" key={a.id}>
                  <div className="asset-mobile-card-head">
                    <h2>{capitalize(a.description)}</h2>
                    <Badge variant="secondary">{t(`assets.cat_${a.category}`)}</Badge>
                  </div>
                  <dl className="asset-mobile-details">
                    <div><dt>{t("assets.quantity")}</dt><dd>{a.quantity} {a.unit}</dd></div>
                    <div><dt>{t("assets.unitPrice")}</dt><dd>{formatMXN(a.unitPrice)}</dd></div>
                    <div><dt>{t("assets.total")}</dt><dd>{formatMXN(a.total)}{a.taxRate ? <small className="asset-tax-note">{taxNote(a.taxRate)}</small> : null}</dd></div>
                  </dl>
                  <div className="asset-mobile-actions">
                    <Button variant="outline" onClick={() => openInlineEdit(a)}>
                      <Pencil data-icon="inline-start" />
                      {t("assets.editItem")}
                    </Button>
                    <Button variant="outline" className="asset-mobile-delete" onClick={() => handleDelete(a)}>
                      <Trash2 data-icon="inline-start" />
                      {t("assets.delete")}
                    </Button>
                  </div>
                </article>
                )
              )}
            </div>
          </>
        )}
      </section>

      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto overflow-x-hidden grid-cols-[minmax(0,1fr)]">
          <DialogHeader>
            <DialogTitle>{editing ? t("assets.editItem") : t("assets.addItem")}</DialogTitle>
          </DialogHeader>
          <div className="grid min-w-0 gap-4 py-2">
            {renderFields("dialog")}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowModal(false)}>{t("assets.cancel")}</Button>
            <Button onClick={handleSave} disabled={!canSave || saving}>
              {saving ? t("assets.saving") : t("assets.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
