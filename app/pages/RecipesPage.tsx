"use client";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from "lucide-react";
import { CoralDataGrid, type ColumnDef } from "@/components/ui/data-grid";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslation } from "../i18n/LanguageProvider";
import {
  createMenuIngredient,
  createRecipe,
  deleteRecipe,
  fetchMenuIngredients,
  fetchMenuItems,
  fetchRecipes,
  updateRecipe,
  type MenuIngredient,
  type MenuItem,
  type Recipe,
  type RecipeInput,
} from "../lib/dynamodb";
import { capitalize } from "../lib/text";
const blank: RecipeInput = { name: "", category: "main", lines: [] };
const selectClass =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Selected supplements/ingredients while the dialog is open. Amounts stay as typed text until save. */
type DraftAmount = { quantity: string; unit: string };
type Draft = { ingredients: Record<string, DraftAmount>; supplements: Record<string, DraftAmount> };
const emptyDraft = (): Draft => ({ ingredients: {}, supplements: {} });
/** Decimals kept for recipe amounts. */
const AMOUNT_DECIMALS = 3;
/** Digits with an optional "." or "," and at most 3 decimals. */
const AMOUNT_PATTERN = /^\d*([.,]\d{0,3})?$/;
/** Up/down step per unit: whole units, tenths of a kilo. Shift multiplies by 10. */
const STEP: Record<string, number> = { units: 1, kg: 0.1 };
const parseAmount = (value: string): number => {
  const n = Number(value.trim().replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 10 ** AMOUNT_DECIMALS) / 10 ** AMOUNT_DECIMALS : NaN;
};
const formatAmount = (quantity: number | string | undefined): string =>
  quantity === undefined || quantity === "" ? "" : typeof quantity === "number" ? quantity.toFixed(AMOUNT_DECIMALS) : quantity;
/** Lowercase without accents, so "camaron" finds "Camarón". */
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
/** Units a recipe amount can be measured in (same codes as ingredient unit types). */
const UNITS = ["kg", "units"] as const;
/** Unit preselected when an item is ticked. */
const DEFAULT_UNIT = "kg";
/** Map older free-text units onto the supported ones; anything else must be picked again. */
const normalizeUnit = (unit: string | undefined): string => {
  const u = (unit ?? "").trim().toLowerCase();
  if (["kg", "kgs", "kilo", "kilos", "kilogramo", "kilogramos"].includes(u)) return "kg";
  // Pieces are units.
  if (["units", "unit", "unidad", "unidades", "u", "pz", "pza", "pzas", "pieza", "piezas", "pc", "pcs"].includes(u)) return "units";
  return "";
};
const isValidAmount = (a: DraftAmount) =>
  a.quantity.trim() !== "" && parseAmount(a.quantity) > 0 && UNITS.some((u) => u === a.unit);

export function RecipesPage() {
  const { t } = useTranslation();
  const [recipes, setRecipes] = useState<Recipe[]>([]),
    [ingredients, setIngredients] = useState<MenuIngredient[]>([]),
    [items, setItems] = useState<MenuItem[]>([]),
    [form, setForm] = useState<RecipeInput>(blank),
    [editing, setEditing] = useState<Recipe | null>(null),
    [open, setOpen] = useState(false),
    [category, setCategory] = useState<Recipe["category"]>("main"),
    [mobileSearch, setMobileSearch] = useState(""),
    [draft, setDraft] = useState<Draft>(emptyDraft()),
    [justSelected, setJustSelected] = useState<string | null>(null),
    [pickerSearch, setPickerSearch] = useState<Record<keyof Draft, string>>({ supplements: "", ingredients: "" }),
    /** "Add on the go" dialog opened from a picker's search row. */
    [quickAdd, setQuickAdd] = useState<{ kind: keyof Draft; name: string } | null>(null),
    [quickAddSaving, setQuickAddSaving] = useState(false),
    [quickAddError, setQuickAddError] = useState("");
  const load = async () => {
    const [r, i, m] = await Promise.all([
      fetchRecipes(),
      fetchMenuIngredients(),
      fetchMenuItems(),
    ]);
    setRecipes(r);
    setIngredients(i);
    setItems(m);
  };
  useEffect(() => {
    load();
  }, []);
  const toggleDraft = (kind: keyof Draft, id: string) => {
    const selecting = !draft[kind][id];
    setDraft((d) => {
      const next = { ...d[kind] };
      if (next[id]) delete next[id];
      else next[id] = { quantity: "", unit: DEFAULT_UNIT };
      return { ...d, [kind]: next };
    });
    setJustSelected(selecting ? `${kind}:${id}` : null);
  };
  const updateDraft = (kind: keyof Draft, id: string, field: keyof DraftAmount, value: string) => {
    if (field === "quantity" && !AMOUNT_PATTERN.test(value)) return;
    setDraft((d) => (d[kind][id] ? { ...d, [kind]: { ...d[kind], [id]: { ...d[kind][id], [field]: value } } } : d));
  };
  /** Increase/decrease by the unit's step (never below 0), rounding to the kept decimals. */
  const stepDraft = (kind: keyof Draft, id: string, direction: 1 | -1, big = false) =>
    setDraft((d) => {
      const a = d[kind][id];
      if (!a) return d;
      const current = a.quantity.trim() === "" ? 0 : parseAmount(a.quantity);
      const step = (STEP[a.unit] ?? STEP[DEFAULT_UNIT]) * (big ? 10 : 1);
      const next = Math.max(0, parseAmount(String((Number.isFinite(current) ? current : 0) + direction * step)));
      return { ...d, [kind]: { ...d[kind], [id]: { ...a, quantity: next.toFixed(AMOUNT_DECIMALS) } } };
    });
  /** Show the amount with 3 decimals once the field loses focus. */
  const formatOnBlur = (kind: keyof Draft, id: string) =>
    setDraft((d) => {
      const a = d[kind][id];
      if (!a || a.quantity.trim() === "") return d;
      const n = parseAmount(a.quantity);
      return Number.isFinite(n) ? { ...d, [kind]: { ...d[kind], [id]: { ...a, quantity: n.toFixed(AMOUNT_DECIMALS) } } } : d;
    });
  const openCreate = () => {
    setEditing(null);
    setForm({ ...blank, category });
    setDraft(emptyDraft());
    setJustSelected(null);
    setPickerSearch({ supplements: "", ingredients: "" });
    setOpen(true);
  };
  const edit = (r: Recipe) => {
    setEditing(r);
    setForm({ ...r, supplementRecipeIds: r.supplementRecipeIds ?? [] });
    setDraft({
      ingredients: Object.fromEntries(
        r.lines
          .filter((l) => l.ingredientId)
          .map((l) => [l.ingredientId!, { quantity: formatAmount(l.quantity), unit: normalizeUnit(l.unit) }]),
      ),
      supplements: Object.fromEntries(
        (r.supplementRecipeIds ?? []).map((id) => [
          id,
          { quantity: formatAmount(r.supplementAmounts?.[id]?.quantity), unit: normalizeUnit(r.supplementAmounts?.[id]?.unit) },
        ]),
      ),
    });
    setJustSelected(null);
    setPickerSearch({ supplements: "", ingredients: "" });
    setOpen(true);
  };
  const selectedAmounts = [
    ...Object.values(draft.ingredients),
    ...(form.category === "main" ? Object.values(draft.supplements) : []),
  ];
  const amountsValid = selectedAmounts.every(isValidAmount);
  const canSave = form.name.trim() !== "" && amountsValid;
  const save = async () => {
    if (!canSave) return;
    const supplementIds = form.category === "main" ? Object.keys(draft.supplements) : [];
    // Lines saved without an ingredient id (older free-text lines) are kept as they were.
    const unlinkedLines = (editing?.lines ?? []).filter((l) => !l.ingredientId);
    const payload: RecipeInput = {
      ...form,
      name: form.name.trim(),
      lines: [
        ...unlinkedLines,
        ...Object.entries(draft.ingredients).map(([id, a]) => ({
          ingredientId: id,
          ingredientName:
            ingredients.find((i) => i.id === id)?.name ?? editing?.lines.find((l) => l.ingredientId === id)?.ingredientName ?? id,
          quantity: parseAmount(a.quantity),
          unit: a.unit.trim(),
        })),
      ],
      supplementRecipeIds: supplementIds,
      supplementAmounts: Object.fromEntries(
        supplementIds.map((id) => [id, { quantity: parseAmount(draft.supplements[id].quantity), unit: draft.supplements[id].unit.trim() }]),
      ),
    };
    editing ? await updateRecipe(editing.id, payload) : await createRecipe(payload);
    setOpen(false);
    setEditing(null);
    setForm(blank);
    setDraft(emptyDraft());
    load();
  };
  /** Checklist where each selected row asks for an amount (2 decimals) and a unit. */
  const openQuickAdd = (kind: keyof Draft) => {
    setQuickAddError("");
    setQuickAdd({ kind, name: pickerSearch[kind].trim() });
  };
  /**
   * Creates a supplement recipe or an ingredient from just its name (other fields use defaults),
   * then selects it in the open recipe with the default unit so only the amount is left to fill.
   */
  const saveQuickAdd = async () => {
    if (!quickAdd) return;
    const name = quickAdd.name.trim();
    if (!name) return;
    const existing = quickAdd.kind === "supplements" ? recipes.filter((r) => r.category === "supplement") : ingredients;
    if (existing.some((x) => normalize(x.name) === normalize(name))) {
      setQuickAddError(t("recipes.quickAddExists"));
      return;
    }
    setQuickAddSaving(true);
    setQuickAddError("");
    try {
      let id: string;
      if (quickAdd.kind === "supplements") {
        const created = await createRecipe({ name, category: "supplement", lines: [] });
        setRecipes((list) => [...list, created]);
        id = created.id;
      } else {
        const created = await createMenuIngredient({ name, category: "", unitSize: null, unitType: "", price: null, available: true, notes: "" });
        setIngredients((list) => [...list, created].sort((a, b) => a.name.localeCompare(b.name)));
        id = created.id;
      }
      const kind = quickAdd.kind;
      setDraft((d) => ({ ...d, [kind]: { ...d[kind], [id]: { quantity: "", unit: DEFAULT_UNIT } } }));
      setJustSelected(`${kind}:${id}`);
      setPickerSearch((s) => ({ ...s, [kind]: name }));
      setQuickAdd(null);
    } catch (err) {
      console.error("Failed to quick-add:", err);
      setQuickAddError(t("recipes.quickAddError"));
    } finally {
      setQuickAddSaving(false);
    }
  };
  const renderPicker = (kind: keyof Draft, options: { id: string; name: string }[]) => {
    const query = normalize(pickerSearch[kind].trim());
    const shown = query ? options.filter((o) => normalize(o.name).includes(query)) : options;
    const searchLabel = t(kind === "supplements" ? "recipes.searchSupplements" : "recipes.searchIngredients");
    const addLabel = t(kind === "supplements" ? "recipes.quickAddSupplement" : "recipes.quickAddIngredient");
    return (
    <div className="grid gap-2">
    <div className="flex items-center gap-2" style={{ flexDirection: "row" }}>
      <Input
        type="search"
        className="min-w-0 flex-1"
        value={pickerSearch[kind]}
        onChange={(e) => setPickerSearch((s) => ({ ...s, [kind]: e.target.value }))}
        placeholder={searchLabel}
        aria-label={searchLabel}
      />
      <Button type="button" variant="outline" size="icon" onClick={() => openQuickAdd(kind)} aria-label={addLabel} title={addLabel}>
        <Plus />
      </Button>
    </div>
    <div className="recipe-picker">
      {shown.length === 0 && <p className="recipe-picker-empty">{t("recipes.noMatches")}</p>}
      {shown.map((o) => {
        const amount = draft[kind][o.id];
        const label = capitalize(o.name);
        const quantityInvalid = Boolean(amount) && !(amount.quantity.trim() !== "" && parseAmount(amount.quantity) > 0);
        const unitMissing = Boolean(amount) && !UNITS.some((u) => u === amount.unit);
        return (
          <div key={o.id} className={"recipe-picker-row" + (amount ? " is-selected" : "")}>
            <label className="recipe-picker-name">
              <input type="checkbox" checked={Boolean(amount)} onChange={() => toggleDraft(kind, o.id)} />
              <span title={label}>{label}</span>
            </label>
            {amount && (
              <>
                <div className="recipe-amount">
                  <Input
                    className="h-8"
                    inputMode="decimal"
                    placeholder="0.000"
                    role="spinbutton"
                    aria-valuemin={0}
                    aria-valuenow={amount.quantity.trim() === "" ? undefined : parseAmount(amount.quantity)}
                    aria-label={`${t("recipes.amount")}: ${label}`}
                    aria-invalid={quantityInvalid || undefined}
                    value={amount.quantity}
                    onChange={(e) => updateDraft(kind, o.id, "quantity", e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                      e.preventDefault();
                      stepDraft(kind, o.id, e.key === "ArrowUp" ? 1 : -1, e.shiftKey);
                    }}
                    onBlur={() => formatOnBlur(kind, o.id)}
                    autoFocus={justSelected === `${kind}:${o.id}`}
                  />
                  <div className="recipe-amount-steps">
                    <button type="button" tabIndex={-1} aria-label={`${t("recipes.increase")}: ${label}`} onClick={() => stepDraft(kind, o.id, 1)}>
                      <ChevronUp size={12} />
                    </button>
                    <button type="button" tabIndex={-1} aria-label={`${t("recipes.decrease")}: ${label}`} onClick={() => stepDraft(kind, o.id, -1)}>
                      <ChevronDown size={12} />
                    </button>
                  </div>
                </div>
                <div
                  role="radiogroup"
                  aria-label={`${t("recipes.unit")}: ${label}`}
                  aria-invalid={unitMissing || undefined}
                  className="recipe-unit-group"
                >
                  {UNITS.map((u) => (
                    <label key={u} className={"recipe-unit-option" + (amount.unit === u ? " is-checked" : "")}>
                      <input
                        type="radio"
                        name={`${kind}-${o.id}-unit`}
                        value={u}
                        checked={amount.unit === u}
                        onChange={() => updateDraft(kind, o.id, "unit", u)}
                      />
                      {t(`recipes.unit_${u}`)}
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
    </div>
    );
  };
  const remove = async (r: Recipe) => {
    if (!confirm(t("recipes.confirmDelete", { name: capitalize(r.name) }))) return;
    await deleteRecipe(r.id);
    load();
  };
  // Main dishes that use each supplement, for the supplements grid.
  const usedIn = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const r of recipes) {
      if (r.category !== "main") continue;
      for (const id of r.supplementRecipeIds ?? []) map.set(id, [...(map.get(id) ?? []), capitalize(r.name)]);
    }
    for (const names of map.values()) names.sort((a, b) => a.localeCompare(b));
    return map;
  }, [recipes]);

  const cols = useMemo<ColumnDef<Recipe, unknown>[]>(
    () => [
      { id: "name", accessorFn: (r) => capitalize(r.name), header: t("recipes.recipe") },
      category === "main"
        ? {
            id: "menu",
            header: t("recipes.menuItem"),
            accessorFn: (r) => {
              const name = items.find((i) => i.id === r.menuItemId)?.name;
              return name ? capitalize(name) : "—";
            },
          }
        : {
            id: "usedIn",
            header: t("recipes.usedIn"),
            accessorFn: (r) => (usedIn.get(r.id) ?? []).join(", ") || "—",
          },
      {
        id: "ingredients",
        header: t("recipes.ingredients"),
        enableSorting: false,
        enableColumnFilter: false,
        cell: ({ row }) => row.original.lines.length,
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        enableColumnFilter: false,
        cell: ({ row }) => (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => edit(row.original)}
              aria-label={t("recipes.edit")}
            >
              <Pencil />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => remove(row.original)}
              aria-label={t("recipes.delete")}
            >
              <Trash2 />
            </Button>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, t, category, usedIn],
  );
  const visible = recipes.filter((r) => r.category === category),
    supplements = recipes.filter(
      (r) => r.category === "supplement" && r.id !== editing?.id,
    );

  const mobileQuery = mobileSearch.trim().toLocaleLowerCase();
  const mobileRecipes = visible
    .filter((r) => !mobileQuery || r.name.toLocaleLowerCase().includes(mobileQuery))
    .sort((a, b) => a.name.localeCompare(b.name));

  // Coverage figures for the grid footer.
  const mainRecipes = recipes.filter((r) => r.category === "main");
  const itemIds = new Set(items.map((i) => i.id));
  const linkedItemIds = new Set(mainRecipes.map((r) => r.menuItemId).filter((id): id is string => Boolean(id)));
  const itemsWithoutRecipe = items.filter((i) => !linkedItemIds.has(i.id)).length;
  const recipesWithoutItem = mainRecipes.filter((r) => !r.menuItemId || !itemIds.has(r.menuItemId)).length;
  const unusedSupplements = recipes.filter((r) => r.category === "supplement" && !usedIn.has(r.id)).length;
  const footerSummary = () =>
    category === "main" ? (
      <>
        <span>{t("recipes.itemsWithoutRecipe", { count: String(itemsWithoutRecipe) })}</span>
        <span>{t("recipes.recipesWithoutItem", { count: String(recipesWithoutItem) })}</span>
      </>
    ) : (
      <span>{t("recipes.unusedSupplements", { count: String(unusedSupplements) })}</span>
    );
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t("recipes.title")}</h1>
          <p className="page-subtitle">{t("recipes.subtitle")}</p>
        </div>
        <Button
          onClick={openCreate}
        >
          {t("recipes.add")}
        </Button>
      </div>
      <div className="mb-3 flex gap-2">
        {(["main", "supplement"] as const).map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            className={
              "rounded-full border px-3 py-1 text-sm " +
              (category === c
                ? "border-transparent bg-primary text-primary-foreground"
                : "border-input text-[var(--text-muted)]")
            }
          >
            {t(`recipes.${c}`)}
          </button>
        ))}
      </div>
      <div className="recipes-desktop-grid">
        <CoralDataGrid data={visible} columns={cols} footerSummary={footerSummary} storageKey={`recipes-${category}`} />
      </div>
      <section className="recipes-mobile-list" aria-label={t("recipes.title")}>
        <Input
          type="search"
          value={mobileSearch}
          onChange={(e) => setMobileSearch(e.target.value)}
          placeholder={t("recipes.search")}
          aria-label={t("recipes.search")}
        />
        <p className="recipes-mobile-summary">{footerSummary()}</p>
        {mobileRecipes.length === 0 ? (
          <p className="recipes-mobile-empty">{t("recipes.noRecipes")}</p>
        ) : (
          <div className="recipes-mobile-cards">
            {mobileRecipes.map((r) => {
              const menuName = items.find((i) => i.id === r.menuItemId)?.name;
              const supplementNames = (r.supplementRecipeIds ?? [])
                .map((id) => recipes.find((x) => x.id === id)?.name)
                .filter((n): n is string => Boolean(n))
                .map(capitalize);
              const ingredientNames = r.lines.map((l) => capitalize(l.ingredientName));
              return (
                <article className="recipe-mobile-card" key={r.id}>
                  <h2>{capitalize(r.name)}</h2>
                  <dl className="recipe-mobile-details">
                    {category === "main" ? (
                      <div><dt>{t("recipes.menuItem")}</dt><dd>{menuName ? capitalize(menuName) : "—"}</dd></div>
                    ) : (
                      <div><dt>{t("recipes.usedIn")}</dt><dd>{(usedIn.get(r.id) ?? []).join(", ") || "—"}</dd></div>
                    )}
                    {category === "main" && (
                      <div><dt>{t("recipes.supplements")}</dt><dd>{supplementNames.join(", ") || "—"}</dd></div>
                    )}
                    <div className="recipe-mobile-wide">
                      <dt>{t("recipes.ingredients")} ({r.lines.length})</dt>
                      <dd>{ingredientNames.join(", ") || "—"}</dd>
                    </div>
                  </dl>
                  <div className="recipe-mobile-actions">
                    <Button variant="outline" onClick={() => edit(r)}>
                      <Pencil data-icon="inline-start" />
                      {t("recipes.edit")}
                    </Button>
                    <Button variant="outline" className="recipe-mobile-delete" onClick={() => remove(r)}>
                      <Trash2 data-icon="inline-start" />
                      {t("recipes.delete")}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing ? t("recipes.editTitle") : t("recipes.addTitle")}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="recipe-name">{t("recipes.recipe")}</Label>
                <Input
                  id="recipe-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="recipe-category">{t("recipes.category")}</Label>
                <select
                  id="recipe-category"
                  className={selectClass}
                  value={form.category}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      category: e.target.value as Recipe["category"],
                    })
                  }
                >
                  <option value="main">{t("recipes.main")}</option>
                  <option value="supplement">{t("recipes.supplement")}</option>
                </select>
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="recipe-menu-item">{t("recipes.menuItem")}</Label>
                <select
                  id="recipe-menu-item"
                  className={selectClass}
                  value={form.menuItemId ?? ""}
                  onChange={(e) =>
                    setForm({ ...form, menuItemId: e.target.value || undefined })
                  }
                >
                  <option value="">{t("recipes.noLinkedMenuItem")}</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {capitalize(i.name)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {form.category === "main" && (
              <details open>
                <summary className="cursor-pointer font-medium">
                  {t("recipes.supplements")} ({Object.keys(draft.supplements).length})
                </summary>
                <div className="mt-2">{renderPicker("supplements", supplements)}</div>
              </details>
            )}
            <details open>
              <summary className="cursor-pointer font-medium">
                {t("recipes.ingredients")} ({Object.keys(draft.ingredients).length})
              </summary>
              <div className="mt-2">{renderPicker("ingredients", ingredients)}</div>
            </details>
            {!amountsValid && <p className="text-sm text-destructive">{t("recipes.amountRequired")}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("recipes.cancel")}
            </Button>
            <Button onClick={save} disabled={!canSave}>{t("recipes.save")}</Button>
          </DialogFooter>
          {/* Nested so Base UI treats it as a child dialog: closing it never closes the recipe dialog. */}
          <Dialog open={quickAdd !== null} onOpenChange={(o) => { if (!o && !quickAddSaving) setQuickAdd(null); }}>
            <DialogContent className="sm:max-w-sm">
              <DialogHeader>
                <DialogTitle>
                  {quickAdd?.kind === "supplements" ? t("recipes.quickAddSupplement") : t("recipes.quickAddIngredient")}
                </DialogTitle>
              </DialogHeader>
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveQuickAdd();
                }}
              >
                <div className="grid gap-2">
                  <Label htmlFor="quick-add-name">{t("recipes.quickAddName")}</Label>
                  <Input
                    id="quick-add-name"
                    autoFocus
                    value={quickAdd?.name ?? ""}
                    onChange={(e) => setQuickAdd((q) => (q ? { ...q, name: e.target.value } : q))}
                  />
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  {quickAdd?.kind === "supplements" ? t("recipes.quickAddSupplementHint") : t("recipes.quickAddIngredientHint")}
                </p>
                {quickAddError && <p className="text-sm text-destructive">{quickAddError}</p>}
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setQuickAdd(null)} disabled={quickAddSaving}>
                    {t("recipes.cancel")}
                  </Button>
                  <Button type="submit" disabled={quickAddSaving || !quickAdd?.name.trim()}>
                    {quickAddSaving ? t("recipes.quickAddSaving") : t("recipes.quickAddConfirm")}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </DialogContent>
      </Dialog>
    </div>
  );
}
