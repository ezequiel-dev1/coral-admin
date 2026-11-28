"use client";

import { useState, useEffect, useMemo, useId } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { useIsAdmin } from "../hooks/useIsAdmin";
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
import { Plus, Pencil, Trash2, ListChecks } from "lucide-react";
import { IngredientPicker, useIsTouchDevice } from "./IngredientPicker";
import {
  fetchMenuIngredients,
  createMenuIngredient,
  updateMenuIngredient,
  deleteMenuIngredient,
  setMenuIngredientAvailability,
  MenuIngredient,
  MenuIngredientInput,
  INGREDIENT_UNIT_TYPES,
  IngredientUnitType,
} from "../lib/dynamodb";
import { capitalize } from "../lib/text";

/** Bulk "Manage availability" is hidden for now; the dialog and its logic stay in place. */
const SHOW_BULK_AVAILABILITY = false;

/** Form state: unit size is kept as typed text (so "1." survives) and parsed on save. */
type IngredientForm = Omit<MenuIngredientInput, "unitSize"> & { unitSize: string };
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
};

export function MenuIngredientsPage() {
  const { t } = useTranslation();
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
      const payload: MenuIngredientInput = { ...form, name: form.name.trim(), unitSize: parseUnitSize(form.unitSize) };
      if (editingItem) {
        await updateMenuIngredient(editingItem.id, payload);
      } else {
        await createMenuIngredient(payload);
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

  const fieldId = useId();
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
  }, [t, isAdmin]);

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
                    <Button type="submit" disabled={saving || !form.name.trim()}>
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
            <Button onClick={handleSave} disabled={saving || !form.name.trim()}>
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
