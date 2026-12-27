"use client";

import { useState, useEffect, useMemo, useId } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { useIsAdmin } from "../hooks/useIsAdmin";
import { CoralDataGrid, ColumnDef } from "@/components/ui/data-grid";
import { Badge } from "@/components/ui/badge";
import { LowStockPanel } from "./LowStockPanel";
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
import { Plus, Pencil, Trash2, ListChecks } from "lucide-react";
import { IngredientPicker, useIsTouchDevice } from "./IngredientPicker";
import {
  fetchMenuIngredients,
  createMenuIngredient,
  updateMenuIngredient,
  updateIngredientInventory,
  deleteMenuIngredient,
  setMenuIngredientAvailability,
  MenuIngredient,
  MenuIngredientInput,
  INGREDIENT_UNIT_TYPES,
  IngredientUnitType,
} from "../lib/dynamodb";
import { capitalize } from "../lib/text";
import { costOfAmount, formatMoney, stockStatus, unitCost } from "../lib/inventory";
import {
  ALL_UNITS,
  formatQuantity,
  parseQuantityInput,
  unitsForType,
  validateInventoryInput,
  type InventoryErrors,
  type Quantity,
  type QuantityConversion,
} from "../lib/units";

/** Bulk "Manage availability" is hidden for now; the dialog and its logic stay in place. */
const SHOW_BULK_AVAILABILITY = false;

/** Form state: numbers are kept as typed text (so "1." survives) and parsed on save. */
type IngredientForm = Omit<MenuIngredientInput, "unitSize" | "stock" | "minimum" | "conversion" | "stockUpdatedAt"> & {
  unitSize: string;
  stockQty: string;
  stockUnit: string;
  minQty: string;
  minUnit: string;
  convQty: string;
  convUnit: string;
  convEqQty: string;
  convEqUnit: string;
};
const PURCHASE_TO_MEASUREMENT = { kg: "weight", lt: "volume", units: "count" } as const;
/** Units offered for stock/minimum: the purchase unit's family, or every unit when a conversion is entered. */
function unitOptions(purchase: string, hasConversion: boolean): string[] {
  const type = purchase ? PURCHASE_TO_MEASUREMENT[purchase as IngredientUnitType] : null;
  return type && !hasConversion ? unitsForType(type) : ALL_UNITS;
}
const defaultUnit = (purchase: string) => (purchase === "kg" ? "kg" : purchase === "lt" ? "lt" : "units");
const sameQuantity = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Turns form text into inventory values. Partial or unparseable text yields a conversion error. */
function readInventory(form: IngredientForm) {
  const qty = (text: string, unit: string): Quantity | null => {
    const n = parseQuantityInput(text);
    return n == null ? null : { quantity: n, unit };
  };
  const stock = qty(form.stockQty, form.stockUnit);
  const minimum = qty(form.minQty, form.minUnit);
  const convParts = [form.convQty, form.convEqQty].map(parseQuantityInput);
  const convTouched = form.convQty.trim() !== "" || form.convEqQty.trim() !== "";
  let conversion: QuantityConversion | null = null;
  let conversionPartial = false;
  if (convTouched) {
    if (convParts[0] == null || convParts[1] == null) conversionPartial = true;
    else conversion = { quantity: convParts[0], unit: form.convUnit, equals: { quantity: convParts[1], unit: form.convEqUnit } };
  }
  const unitSize = parseUnitSize(form.unitSize);
  const errors: InventoryErrors = validateInventoryInput({ unitType: form.unitType, unitSize, price: form.price, stock, minimum, conversion });
  if (conversionPartial) errors.conversion = "menuIngredients.errors.conversionInvalid";
  return { stock, minimum, conversion, unitSize, errors };
}
/** Digits with an optional "." or "," and at most 3 decimals. */
const UNIT_SIZE_PATTERN = /^\d*([.,]\d{0,3})?$/;
const parseUnitSize = (text: string): number | null => {
  if (text.trim() === "") return null;
  const n = Number(text.trim().replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
};
/** "1", "0.51", "3.8": no trailing zeros in tables and cards. */
const formatUnitSize = (n: number | null) => (n == null ? "" : String(n));

const emptyForm: IngredientForm = {
  name: "",
  category: "",
  unitSize: "",
  unitType: "",
  price: null,
  available: true,
  notes: "",
  stockQty: "",
  stockUnit: "kg",
  minQty: "",
  minUnit: "kg",
  convQty: "",
  convUnit: "case",
  convEqQty: "",
  convEqUnit: "units",
};

export function MenuIngredientsPage() {
  const { t, lang } = useTranslation();
  const isAdmin = useIsAdmin();
  const [items, setItems] = useState<MenuIngredient[]>([]);
  const [loading, setLoading] = useState(true);

  const [showModal, setShowModal] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuIngredient | null>(null);
  const [form, setForm] = useState<IngredientForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  /** Card being edited in place (card view only). The grid view keeps using the dialog. */
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [mobileSearch, setMobileSearch] = useState("");
  const [mobileCategory, setMobileCategory] = useState("all");

  // Bulk availability dialog: checked = in stock
  const isTouch = useIsTouchDevice();
  const [showAvailability, setShowAvailability] = useState(false);
  const [inStockIds, setInStockIds] = useState<string[]>([]);
  const [savingAvailability, setSavingAvailability] = useState(false);

  useEffect(() => {
    loadItems();
  }, []);

  function openAvailability() {
    setInStockIds(items.filter((i) => i.available).map((i) => i.id));
    setShowAvailability(true);
  }

  function toggleInStock(id: string) {
    setInStockIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  }

  async function handleSaveAvailability() {
    // Only write the ingredients whose availability actually changed.
    const changed = items.filter((i) => i.available !== inStockIds.includes(i.id));
    setSavingAvailability(true);
    try {
      await Promise.all(
        changed.map((i) => setMenuIngredientAvailability(i.id, inStockIds.includes(i.id)))
      );
      setShowAvailability(false);
      await loadItems();
    } catch (err) {
      console.error("Failed to save ingredient availability:", err);
    } finally {
      setSavingAvailability(false);
    }
  }

  async function loadItems({ silent = false }: { silent?: boolean } = {}) {
    if (!silent) setLoading(true);
    try {
      setItems(await fetchMenuIngredients());
    } catch (err) {
      console.error("Failed to fetch menu ingredients:", err);
    } finally {
      setLoading(false);
    }
  }

  function openCreate() {
    setInlineEditId(null);
    setEditingItem(null);
    setForm(emptyForm);
    setShowModal(true);
  }

  function startEditing(item: MenuIngredient) {
    setEditingItem(item);
    setForm({
      name: item.name,
      category: item.category,
      unitSize: formatUnitSize(item.unitSize),
      unitType: item.unitType ?? "",
      price: item.price ?? null,
      available: item.available,
      notes: item.notes,
      stockQty: item.stock ? String(item.stock.quantity) : "",
      stockUnit: item.stock?.unit ?? defaultUnit(item.unitType),
      minQty: item.minimum ? String(item.minimum.quantity) : "",
      minUnit: item.minimum?.unit ?? defaultUnit(item.unitType),
      convQty: item.conversion ? String(item.conversion.quantity) : "",
      convUnit: item.conversion?.unit ?? "case",
      convEqQty: item.conversion ? String(item.conversion.equals.quantity) : "",
      convEqUnit: item.conversion?.equals.unit ?? "units",
    });
  }

  /** Grid view: edit in the dialog. */
  function openEdit(item: MenuIngredient) {
    setInlineEditId(null);
    startEditing(item);
    setShowModal(true);
  }

  /** Card view: turn the card itself into the form. */
  function openInlineEdit(item: MenuIngredient) {
    startEditing(item);
    setShowModal(false);
    setInlineEditId(item.id);
  }

  function cancelInlineEdit() {
    setInlineEditId(null);
    setEditingItem(null);
  }

  async function handleSave() {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const inv = readInventory(form);
      if (Object.keys(inv.errors).length) return;
      const payload: MenuIngredientInput = {
        name: form.name.trim(),
        category: form.category,
        unitSize: inv.unitSize,
        unitType: form.unitType,
        price: form.price,
        available: form.available,
        notes: form.notes,
      };
      if (editingItem) {
        await updateMenuIngredient(editingItem.id, payload);
        // Only touch inventory fields that changed, so stockUpdatedAt and untouched records stay as they are.
        const changed = (key: "stock" | "minimum" | "conversion") => !sameQuantity(editingItem[key], inv[key]);
        await updateIngredientInventory(editingItem.id, {
          ...(changed("stock") ? { stock: inv.stock } : {}),
          ...(changed("minimum") ? { minimum: inv.minimum } : {}),
          ...(changed("conversion") ? { conversion: inv.conversion } : {}),
        });
      } else {
        await createMenuIngredient({
          ...payload,
          ...(inv.stock ? { stock: inv.stock, stockUpdatedAt: new Date().toISOString() } : {}),
          ...(inv.minimum ? { minimum: inv.minimum } : {}),
          ...(inv.conversion ? { conversion: inv.conversion } : {}),
        });
      }
      setShowModal(false);
      setInlineEditId(null);
      setEditingItem(null);
      await loadItems({ silent: true });
    } catch (err) {
      console.error("Failed to save menu ingredient:", err);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(item: MenuIngredient) {
    if (!confirm(t("menuIngredients.confirmDelete"))) return;
    try {
      await deleteMenuIngredient(item.id);
      if (inlineEditId === item.id) cancelInlineEdit();
      await loadItems({ silent: true });
    } catch (err) {
      console.error("Failed to delete menu ingredient:", err);
    }
  }

  const categories = useMemo(
    () => [...new Set(items.map((i) => i.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [items]
  );
  const mobileItems = useMemo(() => {
    const q = mobileSearch.trim().toLocaleLowerCase();
    return items
      .filter((i) => (mobileCategory === "all" || i.category === mobileCategory) && (!q || i.name.toLocaleLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [items, mobileSearch, mobileCategory]);

  const inventory = useMemo(() => readInventory(form), [form]);
  const formInvalid = Object.keys(inventory.errors).length > 0;
  const fieldId = useId();
  const notConfigured = t("menuIngredients.notConfigured");
  const stockBadge = (i: MenuIngredient) => {
    const status = stockStatus(i);
    if (status === "low") return <Badge variant="destructive">{t("menuIngredients.lowStock.badgeLow")}</Badge>;
    if (status === "unconfigured") return <Badge variant="secondary">{t("menuIngredients.lowStock.badgeIncomplete")}</Badge>;
    return null;
  };
  const quantityText = (q?: Quantity | null) => (q ? formatQuantity(q, lang) : notConfigured);
  /** "$120.00 / kg" or "Not configured". A price of 0 is a real cost. */
  const unitCostText = (i: Pick<MenuIngredient, "unitSize" | "unitType" | "price">) => {
    const uc = unitCost(i);
    return uc ? `${formatMoney(uc.cost, lang, { precise: true })} / ${t(`menuIngredients.unit_${uc.unit}`).toLowerCase()}` : notConfigured;
  };
  /** "150 g costs $18.00" style readout for a reference amount. */
  const sampleCostText = (i: Pick<MenuIngredient, "unitSize" | "unitType" | "price" | "conversion">) => {
    if (!i.unitType) return null;
    const sample: Quantity = i.unitType === "kg" ? { quantity: 150, unit: "g" } : i.unitType === "lt" ? { quantity: 250, unit: "ml" } : { quantity: 1, unit: "units" };
    const cost = costOfAmount(i, sample);
    return cost == null ? null : t("menuIngredients.costOf", { amount: formatQuantity(sample, lang), cost: formatMoney(cost, lang) });
  };
  const errorText = (key?: string) => (key ? <p className="text-xs text-destructive" role="alert">{t(key)}</p> : null);
  const selectClass =
    "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

  /** Form fields shared by the dialog (grid view) and the inline card editor (card view). */
  function renderFields(mode: "dialog" | "inline") {
    const id = (name: string) => `${fieldId}-${mode}-${name}`;
    return (
      <>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-2">
            <Label htmlFor={id("name")}>{t("menuIngredients.name")}</Label>
            <Input
              id={id("name")}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={t("menuIngredients.namePlaceholder")}
              autoFocus={mode === "inline"}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id("category")}>{t("menuIngredients.category")}</Label>
            <Input
              id={id("category")}
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              placeholder={t("menuIngredients.categoryPlaceholder")}
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-2">
            <Label htmlFor={id("unitSize")}>{t("menuIngredients.unitSize")}</Label>
            <Input
              id={id("unitSize")}
              inputMode="decimal"
              value={form.unitSize}
              onChange={(e) => {
                if (UNIT_SIZE_PATTERN.test(e.target.value)) setForm({ ...form, unitSize: e.target.value });
              }}
              placeholder={t("menuIngredients.unitSizePlaceholder")}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id("unitType")}>{t("menuIngredients.unitType")}</Label>
            <select
              id={id("unitType")}
              className={selectClass}
              value={form.unitType}
              onChange={(e) => setForm({ ...form, unitType: e.target.value as IngredientUnitType | "" })}
            >
              <option value="">{t("menuIngredients.unitTypeNone")}</option>
              {INGREDIENT_UNIT_TYPES.map((u) => (
                <option key={u} value={u}>{t(`menuIngredients.unit_${u}`)}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-2">
            <Label htmlFor={id("price")}>{t("menuIngredients.price")}</Label>
            <Input
              id={id("price")}
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={form.price ?? ""}
              onChange={(e) => setForm({ ...form, price: e.target.value === "" ? null : Number(e.target.value) })}
              placeholder={t("menuIngredients.pricePlaceholder")}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id("available")}>{t("menuIngredients.available")}</Label>
            <select
              id={id("available")}
              className={selectClass}
              value={form.available ? "yes" : "no"}
              onChange={(e) => setForm({ ...form, available: e.target.value === "yes" })}
            >
              <option value="yes">{t("menuIngredients.availableYes")}</option>
              <option value="no">{t("menuIngredients.availableNo")}</option>
            </select>
          </div>
        </div>
        {errorText(inventory.errors.unitSize)}
        {errorText(inventory.errors.price)}
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-2">
            <Label htmlFor={id("stockQty")}>{t("menuIngredients.stock")}</Label>
            <div className="flex gap-2">
              <Input
                id={id("stockQty")}
                inputMode="decimal"
                value={form.stockQty}
                onChange={(e) => { if (UNIT_SIZE_PATTERN.test(e.target.value)) setForm({ ...form, stockQty: e.target.value }); }}
                placeholder={notConfigured}
              />
              <select aria-label={t("menuIngredients.stock")} className={selectClass} value={form.stockUnit} onChange={(e) => setForm({ ...form, stockUnit: e.target.value })}>
                {unitOptions(form.unitType, !!inventory.conversion).map((u) => <option key={u} value={u}>{t(`menuIngredients.unit_${u}`)}</option>)}
              </select>
            </div>
            {errorText(inventory.errors.stock)}
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id("minQty")}>{t("menuIngredients.minimum")}</Label>
            <div className="flex gap-2">
              <Input
                id={id("minQty")}
                inputMode="decimal"
                value={form.minQty}
                onChange={(e) => { if (UNIT_SIZE_PATTERN.test(e.target.value)) setForm({ ...form, minQty: e.target.value }); }}
                placeholder={notConfigured}
              />
              <select aria-label={t("menuIngredients.minimum")} className={selectClass} value={form.minUnit} onChange={(e) => setForm({ ...form, minUnit: e.target.value })}>
                {unitOptions(form.unitType, !!inventory.conversion).map((u) => <option key={u} value={u}>{t(`menuIngredients.unit_${u}`)}</option>)}
              </select>
            </div>
            {errorText(inventory.errors.minimum)}
          </div>
        </div>
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">{t("menuIngredients.conversion")}</legend>
          <p className="text-xs text-[var(--text-muted)]">{t("menuIngredients.conversionHint")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label={t("menuIngredients.conversion")} className="w-20" inputMode="decimal" value={form.convQty} placeholder="1"
              onChange={(e) => { if (UNIT_SIZE_PATTERN.test(e.target.value)) setForm({ ...form, convQty: e.target.value }); }} />
            <select aria-label={t("menuIngredients.conversion")} className={`${selectClass} w-24`} value={form.convUnit} onChange={(e) => setForm({ ...form, convUnit: e.target.value })}>
              {ALL_UNITS.map((u) => <option key={u} value={u}>{t(`menuIngredients.unit_${u}`)}</option>)}
            </select>
            <span>=</span>
            <Input aria-label={t("menuIngredients.conversionEquals")} className="w-20" inputMode="decimal" value={form.convEqQty} placeholder="12"
              onChange={(e) => { if (UNIT_SIZE_PATTERN.test(e.target.value)) setForm({ ...form, convEqQty: e.target.value }); }} />
            <select aria-label={t("menuIngredients.conversionEquals")} className={`${selectClass} w-24`} value={form.convEqUnit} onChange={(e) => setForm({ ...form, convEqUnit: e.target.value })}>
              {ALL_UNITS.map((u) => <option key={u} value={u}>{t(`menuIngredients.unit_${u}`)}</option>)}
            </select>
          </div>
          {errorText(inventory.errors.conversion)}
        </fieldset>
        <p className="text-sm text-[var(--text-muted)]">
          {t("menuIngredients.unitCost")}:{" "}
          {unitCostText({ unitSize: inventory.unitSize, unitType: form.unitType, price: form.price })}
          {(() => {
            const sample = sampleCostText({ unitSize: inventory.unitSize, unitType: form.unitType, price: form.price, conversion: inventory.conversion });
            return sample && form.price != null && inventory.unitSize ? ` · ${sample}` : "";
          })()}
        </p>
        <div className="grid gap-2">
          <Label htmlFor={id("notes")}>{t("menuIngredients.notes")}</Label>
          <textarea
            id={id("notes")}
            className="w-full min-h-[80px] rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 resize-y"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </div>
      </>
    );
  }

  const columns: ColumnDef<MenuIngredient, unknown>[] = useMemo(() => {
    const cols: ColumnDef<MenuIngredient, unknown>[] = [
      { id: "name", accessorFn: (i) => capitalize(i.name), header: t("menuIngredients.name"), size: 220 },
      { accessorKey: "category", header: t("menuIngredients.category"), size: 160, meta: { filterVariant: "checkbox" } },
      {
        id: "unitSize",
        header: t("menuIngredients.unitSize"),
        size: 120,
        accessorFn: (i) => i.unitSize,
        sortUndefined: "last",
        cell: ({ row }) => formatUnitSize(row.original.unitSize) || "—",
      },
      {
        id: "unitType",
        header: t("menuIngredients.unitType"),
        size: 120,
        accessorFn: (i) => i.unitType,
        meta: { filterVariant: "checkbox", filterLabel: (v: string) => t(`menuIngredients.unit_${v}`) },
        cell: ({ row }) => (row.original.unitType ? t(`menuIngredients.unit_${row.original.unitType}`) : "—"),
      },
      {
        accessorKey: "price",
        header: t("menuIngredients.price"),
        size: 100,
        cell: ({ getValue }) => {
          const price = getValue() as number | null;
          return price == null ? "" : `$${price.toFixed(2)}`;
        },
      },
      {
        id: "unitCost",
        header: t("menuIngredients.unitCost"),
        size: 140,
        accessorFn: (i) => unitCost(i)?.cost ?? null,
        sortUndefined: "last",
        cell: ({ row }) => unitCostText(row.original),
      },
      {
        id: "stock",
        header: t("menuIngredients.stock"),
        size: 130,
        accessorFn: (i) => i.stock?.quantity ?? null,
        sortUndefined: "last",
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-2">
            {quantityText(row.original.stock)}
            {stockBadge(row.original)}
          </span>
        ),
      },
      {
        id: "minimum",
        header: t("menuIngredients.minimum"),
        size: 130,
        accessorFn: (i) => i.minimum?.quantity ?? null,
        sortUndefined: "last",
        cell: ({ row }) => quantityText(row.original.minimum),
      },
      {
        accessorKey: "available",
        header: t("menuIngredients.available"),
        size: 140,
        meta: { filterVariant: "checkbox", filterLabel: (v: string) => t(v === "true" ? "menuIngredients.availableYes" : "menuIngredients.availableNo") },
        cell: ({ getValue }) =>
          getValue() ? (
            <Badge variant="default">{t("menuIngredients.availableYes")}</Badge>
          ) : (
            <Badge variant="outline">{t("menuIngredients.availableNo")}</Badge>
          ),
      },
    ];

    if (isAdmin) {
      cols.push({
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
      });
    }

    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, lang, isAdmin]);

  return (
    <div className="page">
      <div className="page-header ingredients-page-header flex items-center justify-between">
        <div>
          <h1>{t("menuIngredients.title")}</h1>
          <p className="page-subtitle">
            {t("menuIngredients.subtitle")} — {items.length} {t("menuIngredients.records").toLowerCase()}
          </p>
        </div>
        {isAdmin && (
          <div className="ingredients-page-actions flex flex-row items-center gap-2" style={{ flexDirection: "row" }}>
            {SHOW_BULK_AVAILABILITY && (
              <Button
                variant="outline"
                size="icon"
                onClick={openAvailability}
                aria-label={t("menuIngredients.manageAvailability")}
                title={t("menuIngredients.manageAvailability")}
              >
                <ListChecks />
              </Button>
            )}
            <Button size="icon" onClick={openCreate} aria-label={t("menuIngredients.addItem")} title={t("menuIngredients.addItem")}>
              <Plus />
            </Button>
          </div>
        )}
      </div>

      <LowStockPanel items={items} loading={loading} />
      <div className="ingredients-desktop-grid">
        <CoralDataGrid
          data={items}
          columns={columns}
          loading={loading}
          height={700}
          defaultPageSize={100}
          defaultSorting={[{ id: "name", desc: false }]}
        />
      </div>

      <section className="ingredients-mobile-list" aria-label={t("menuIngredients.title")}>
        <div className="ingredients-mobile-filters">
          <Input
            type="search"
            value={mobileSearch}
            onChange={(e) => setMobileSearch(e.target.value)}
            placeholder={t("menuIngredients.search")}
            aria-label={t("menuIngredients.search")}
          />
          <select
            className={selectClass}
            value={mobileCategory}
            onChange={(e) => setMobileCategory(e.target.value)}
            aria-label={t("menuIngredients.category")}
          >
            <option value="all">{t("menuIngredients.allCategories")}</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        {loading ? (
          <p className="ingredients-mobile-empty">{t("menuIngredients.loading")}</p>
        ) : mobileItems.length === 0 ? (
          <p className="ingredients-mobile-empty">{t("menuIngredients.noItems")}</p>
        ) : (
          <div className="ingredients-mobile-cards">
            {mobileItems.map((item) =>
              isAdmin && inlineEditId === item.id ? (
                <form
                  className="ingredient-mobile-card ingredient-mobile-card-editing"
                  key={item.id}
                  aria-label={t("menuIngredients.editItem")}
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSave();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && !saving) cancelInlineEdit();
                  }}
                >
                  {renderFields("inline")}
                  <div className="ingredient-mobile-actions">
                    <Button type="button" variant="outline" onClick={cancelInlineEdit} disabled={saving}>
                      {t("menuIngredients.cancel")}
                    </Button>
                    <Button type="submit" disabled={saving || !form.name.trim() || formInvalid}>
                      {saving ? t("menuIngredients.saving") : t("menuIngredients.save")}
                    </Button>
                  </div>
                </form>
              ) : (
                <article className="ingredient-mobile-card" key={item.id}>
                  <div className="ingredient-mobile-card-head">
                    <h2>{capitalize(item.name)}</h2>
                    {item.available ? (
                      <Badge variant="default">{t("menuIngredients.availableYes")}</Badge>
                    ) : (
                      <Badge variant="outline">{t("menuIngredients.availableNo")}</Badge>
                    )}
                  </div>
                  <dl className="ingredient-mobile-details">
                    <div><dt>{t("menuIngredients.category")}</dt><dd>{item.category || "—"}</dd></div>
                    <div><dt>{t("menuIngredients.unitSize")}</dt><dd>{item.unitSize == null ? "—" : `${formatUnitSize(item.unitSize)}${item.unitType ? ` ${t(`menuIngredients.unit_${item.unitType}`)}` : ""}`}</dd></div>
                    <div><dt>{t("menuIngredients.price")}</dt><dd>{item.price == null ? "—" : `$${item.price.toFixed(2)}`}</dd></div>
                    <div><dt>{t("menuIngredients.unitCost")}</dt><dd>{unitCostText(item)}</dd></div>
                    <div><dt>{t("menuIngredients.stock")}</dt><dd className="flex flex-wrap items-center gap-2">{quantityText(item.stock)}{stockBadge(item)}</dd></div>
                    <div><dt>{t("menuIngredients.minimum")}</dt><dd>{quantityText(item.minimum)}</dd></div>
                    {item.notes && (
                      <div className="ingredient-mobile-wide"><dt>{t("menuIngredients.notes")}</dt><dd>{item.notes}</dd></div>
                    )}
                  </dl>
                  {isAdmin && (
                    <div className="ingredient-mobile-actions ingredient-mobile-icon-actions">
                      <Button
                        variant="outline"
                        size="icon-lg"
                        onClick={() => openInlineEdit(item)}
                        aria-label={`${t("menuIngredients.editItem")}: ${capitalize(item.name)}`}
                        title={t("menuIngredients.editItem")}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon-lg"
                        className="ingredient-mobile-delete"
                        onClick={() => handleDelete(item)}
                        aria-label={`${t("menuIngredients.delete")}: ${capitalize(item.name)}`}
                        title={t("menuIngredients.delete")}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  )}
                </article>
              )
            )}
          </div>
        )}
      </section>

      {/* Bulk availability dialog */}
      <Dialog open={showAvailability} onOpenChange={setShowAvailability}>
        <DialogContent className={isTouch ? "sm:max-w-2xl" : "sm:max-w-lg"}>
          <DialogHeader>
            <DialogTitle>{t("menuIngredients.availabilityTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-[var(--text-muted)]">{t("menuIngredients.availabilityHint")}</p>
          <IngredientPicker
            ingredients={items}
            selectedIds={inStockIds}
            onToggle={toggleInStock}
            searchable
            searchPlaceholder={t("menuIngredients.search")}
            selectedLabel={t("menuIngredients.inStockCount")}
            maxHeightClass={isTouch ? "max-h-[60vh]" : "max-h-[50vh]"}
            dimUnavailable={false}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAvailability(false)}>
              {t("menuIngredients.cancel")}
            </Button>
            <Button onClick={handleSaveAvailability} disabled={savingAvailability}>
              {savingAvailability ? t("menuIngredients.saving") : t("menuIngredients.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingItem ? t("menuIngredients.editItem") : t("menuIngredients.addItem")}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            {renderFields("dialog")}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowModal(false)}>
              {t("menuIngredients.cancel")}
            </Button>
            <Button onClick={handleSave} disabled={saving || !form.name.trim() || formInvalid}>
              {saving
                ? editingItem
                  ? t("menuIngredients.saving")
                  : t("menuIngredients.creating")
                : t("menuIngredients.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
