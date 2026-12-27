"use client";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ImagePlus, Link2, Link2Off, Minus, Pencil, Plus } from "lucide-react";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Label } from "@/components/ui/label";
import { MenuItemImage } from "./MenuItemsPage";
import { useTranslation } from "../i18n/LanguageProvider";
import {
  createMenuIngredient,
  createRecipe,
  fetchMenuCategories,
  fetchMenuIngredients,
  fetchMenuItems,
  fetchRecipes,
  updateRecipe,
  type MenuCategory,
  type MenuIngredient,
  type MenuItem,
  type Recipe,
  type RecipeInput,
} from "../lib/dynamodb";
import { capitalize } from "../lib/text";
import { useIsAdmin } from "../hooks/useIsAdmin";
import { computeDishCost, formatCost, type CostRecipe, type DishCost } from "../lib/dishCost";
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
/** Up/down step per unit: 10 grams, tenths of a kilo, whole units. Shift multiplies by 10. */
const STEP: Record<string, number> = { g: 10, kg: 0.1, units: 1 };
const parseAmount = (value: string): number => {
  const n = Number(value.trim().replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 10 ** AMOUNT_DECIMALS) / 10 ** AMOUNT_DECIMALS : NaN;
};
/** Rounds to 3 decimals without padding zeros: 1 -> "1", 0.05 -> "0.05". */
const trimNumber = (n: number): string => String(Number(n.toFixed(AMOUNT_DECIMALS)));
/** Grams are whole numbers; kilos and units show decimals only when needed. */
const formatNumber = (n: number, unit: string): string => (unit === "g" ? String(Math.round(n)) : trimNumber(n));
const formatAmount = (quantity: number | string | undefined, unit = ""): string =>
  quantity === undefined || quantity === "" ? "" : typeof quantity === "number" ? formatNumber(quantity, unit) : quantity;
/** Formats the amount for its unit: whole grams, trimmed decimals for kilos and units. Empty or invalid text is left alone. */
const settleAmount = (a: { quantity: string; unit: string }): { quantity: string; unit: string } => {
  if (a.quantity.trim() === "") return a;
  const n = Number(a.quantity.trim().replace(",", "."));
  if (!Number.isFinite(n)) return a;
  return { quantity: formatNumber(n, a.unit), unit: a.unit };
};
/** Switching between Gr and Kg converts the amount (0.5 Kg -> 500 Gr). */
const convertAmount = (a: { quantity: string; unit: string }, unit: string): { quantity: string; unit: string } => {
  const n = Number(a.quantity.trim().replace(",", "."));
  if (a.quantity.trim() === "" || !Number.isFinite(n)) return { ...a, unit };
  if (a.unit === "kg" && unit === "g") return { quantity: formatNumber(n * 1000, "g"), unit };
  if (a.unit === "g" && unit === "kg") return { quantity: formatNumber(n / 1000, "kg"), unit };
  return settleAmount({ ...a, unit });
};
/** Fallback for dishes not yet linked to a category record: these names never need a recipe (ignoring case and accents). */
const NO_RECIPE_CATEGORIES = ["combo", "combos", "drink", "drinks", "bebida", "bebidas"];
/** Lowercase without accents, so "camaron" finds "Camarón". */
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
/** Units a recipe amount can be measured in (same codes as ingredient unit types). */
const UNITS = ["g", "kg", "units"] as const;
/** Unit preselected when an item is ticked. */
const DEFAULT_UNIT = "g";
/** Map older free-text units onto the supported ones; anything else must be picked again. */
const normalizeUnit = (unit: string | undefined): string => {
  const u = (unit ?? "").trim().toLowerCase();
  if (["kg", "kgs", "kilo", "kilos", "kilogramo", "kilogramos"].includes(u)) return "kg";
  if (["g", "gr", "grs", "gramo", "gramos"].includes(u)) return "g";
  // Pieces are units.
  if (["units", "unit", "unidad", "unidades", "u", "pz", "pza", "pzas", "pieza", "piezas", "pc", "pcs"].includes(u)) return "units";
  return "";
};
/** "0.500 kg Camarón" for each recipe line, joined with commas. */
const formatLines = (lines: Recipe["lines"], unitLabel: (unit: string) => string): string =>
  lines
    .map((l) => [formatAmount(l.quantity, l.unit), unitLabel(l.unit), capitalize(l.ingredientName)].filter(Boolean).join(" "))
    .join(", ");
const isValidAmount = (a: DraftAmount) =>
  a.quantity.trim() !== "" && parseAmount(a.quantity) > 0 && UNITS.some((u) => u === a.unit);

/** Line-by-line cost of a recipe, nested for supplements, with reasons when it is incomplete. */
function CostBreakdown({ cost, lang, t, unitLabel }: {
  cost: DishCost | null;
  lang: string;
  t: (key: string, vars?: Record<string, string>) => string;
  unitLabel: (unit: string) => string;
}) {
  if (!cost) return null;
  const rows = (c: DishCost, depth: number): React.ReactNode[] =>
    c.lines.flatMap((l, i) => [
      <li key={`${depth}-${i}-${l.name}`} className="flex flex-wrap items-baseline justify-between gap-x-4" style={{ paddingLeft: depth * 16 }}>
        <span>
          {capitalize(l.name)}
          {l.quantity !== undefined && l.quantity !== "" && <span className="text-[var(--text-muted)]"> · {formatAmount(l.quantity, l.unit)} {unitLabel(l.unit)}</span>}
        </span>
        <span className={l.cost == null ? "text-amber-700" : "font-semibold"}>
          {l.cost == null ? t(`recipes.issue_${l.issue}`) : formatCost(l.cost, lang)}
        </span>
      </li>,
      ...(l.supplement ? rows(l.supplement, depth + 1) : []),
    ]);
  return (
    <section className="rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-4 py-3" aria-label={t("recipes.costBreakdown")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm font-bold">{t("recipes.costBreakdown")}</strong>
        {!cost.complete && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{t("recipes.incomplete")}</span>}
      </div>
      {cost.lines.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--text-muted)]">{t("recipes.noCostLines")}</p>
      ) : (
        <ul className="m-0 mt-2 grid list-none gap-1 p-0 text-sm">{rows(cost, 0)}</ul>
      )}
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-t border-[var(--line)] pt-2 text-sm">
        <span className="font-bold">{cost.complete ? t("recipes.ingredientCost") : t("recipes.partialCost")}</span>
        <span className="font-bold">{formatCost(cost.total, lang)}</span>
      </div>
      {cost.sellingPrice != null && (
        <div className="mt-1 grid gap-0.5 text-sm text-[var(--text-muted)]">
          <div className="flex justify-between gap-2"><span>{t("recipes.sellingPrice")}</span><span>{formatCost(cost.sellingPrice, lang)}</span></div>
          {cost.foodCostPercent != null && <div className="flex justify-between gap-2"><span>{t("recipes.foodCostPercent")}</span><span>{cost.foodCostPercent.toFixed(1)}%</span></div>}
          {cost.difference != null && <div className="flex justify-between gap-2"><span>{t("recipes.priceDifference")}</span><span>{formatCost(cost.difference, lang)}</span></div>}
        </div>
      )}
      {cost.sellingPrice == null && <p className="mt-1 text-xs text-[var(--text-muted)]">{t("recipes.noSellingPrice")}</p>}
      <p className="mt-1 text-xs text-[var(--text-muted)]">{t("recipes.costNote")}</p>
    </section>
  );
}
export function RecipesPage() {
  const { t, lang } = useTranslation();
  const isAdmin = useIsAdmin();
  /** Translated unit name ("Kg", "Unidades"); unknown legacy units are shown as saved. */
  const unitLabel = (unit: string) => (UNITS.some((u) => u === unit) ? t(`recipes.unit_${unit}`) : unit);
  const [recipes, setRecipes] = useState<Recipe[]>([]),
    [ingredients, setIngredients] = useState<MenuIngredient[]>([]),
    [items, setItems] = useState<MenuItem[]>([]),
    [form, setForm] = useState<RecipeInput>(blank),
    [editing, setEditing] = useState<Recipe | null>(null),
    [open, setOpen] = useState(false),
    [category, setCategory] = useState<Recipe["category"]>("main"),
    [mobileSearch, setMobileSearch] = useState(""),
    [draft, setDraft] = useState<Draft>(emptyDraft()),
    /** Item whose amount form is shown in the third column. */
    [active, setActive] = useState<{ kind: keyof Draft; id: string } | null>(null),
    [categories, setCategories] = useState<MenuCategory[]>([]),
    [summaryOpen, setSummaryOpen] = useState(true),
    [missingOpen, setMissingOpen] = useState(false),
    [justSelected, setJustSelected] = useState<string | null>(null),
    [pickerSearch, setPickerSearch] = useState<Record<keyof Draft, string>>({ supplements: "", ingredients: "" }),
    /** "Add on the go" dialog opened from a picker's search row. */
    [quickAdd, setQuickAdd] = useState<{ kind: keyof Draft; name: string } | null>(null),
    [quickAddSaving, setQuickAddSaving] = useState(false),
    [quickAddError, setQuickAddError] = useState(""),
    /** Supplement yield amount as typed. */
    [yieldText, setYieldText] = useState("");
  const load = async () => {
    const [r, i, m, c] = await Promise.all([
      fetchRecipes(),
      fetchMenuIngredients(),
      fetchMenuItems(),
      fetchMenuCategories().catch(() => [] as MenuCategory[]),
    ]);
    setCategories(c);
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
    if (selecting) setActive({ kind, id });
  };
  const updateDraft = (kind: keyof Draft, id: string, field: keyof DraftAmount, value: string) => {
    if (field === "quantity" && !AMOUNT_PATTERN.test(value)) return;
    setDraft((d) => {
      if (!d[kind][id]) return d;
      const cur = d[kind][id];
      return { ...d, [kind]: { ...d[kind], [id]: field === "unit" ? convertAmount(cur, value) : { ...cur, [field]: value } } };
    });
  };
  /** Increase/decrease by the unit's step (never below 0), rounding to the kept decimals. */
  const stepDraft = (kind: keyof Draft, id: string, direction: 1 | -1, big = false) =>
    setDraft((d) => {
      const a = d[kind][id];
      if (!a) return d;
      const current = a.quantity.trim() === "" ? 0 : parseAmount(a.quantity);
      const step = (STEP[a.unit] ?? STEP[DEFAULT_UNIT]) * (big ? 10 : 1);
      const next = Math.max(0, parseAmount(String((Number.isFinite(current) ? current : 0) + direction * step)));
      return { ...d, [kind]: { ...d[kind], [id]: settleAmount({ ...a, quantity: String(next) }) } };
    });
  /** Show the amount with 3 decimals once the field loses focus. */
  const formatOnBlur = (kind: keyof Draft, id: string) =>
    setDraft((d) => {
      const a = d[kind][id];
      if (!a || a.quantity.trim() === "") return d;
      return { ...d, [kind]: { ...d[kind], [id]: settleAmount(a) } };
    });
  const openCreate = () => {
    setEditing(null);
    setForm({ ...blank, category });
    setYieldText("");
    setDraft(emptyDraft());
    setJustSelected(null);
    setActive(null);
    setPickerSearch({ supplements: "", ingredients: "" });
    setOpen(true);
  };
  const edit = (r: Recipe) => {
    setEditing(r);
    setForm({ ...r, supplementRecipeIds: r.supplementRecipeIds ?? [] });
    setYieldText(r.yieldQuantity == null ? "" : trimNumber(r.yieldQuantity));
    setDraft({
      ingredients: Object.fromEntries(
        r.lines
          .filter((l) => l.ingredientId)
          .map((l) => [l.ingredientId!, { quantity: formatAmount(l.quantity, normalizeUnit(l.unit)), unit: normalizeUnit(l.unit) }]),
      ),
      supplements: Object.fromEntries(
        (r.supplementRecipeIds ?? []).map((id) => [
          id,
          { quantity: formatAmount(r.supplementAmounts?.[id]?.quantity, normalizeUnit(r.supplementAmounts?.[id]?.unit)), unit: normalizeUnit(r.supplementAmounts?.[id]?.unit) },
        ]),
      ),
    });
    setJustSelected(null);
    setActive(null);
    setPickerSearch({ supplements: "", ingredients: "" });
    setOpen(true);
  };
  const selectedAmounts = [
    ...Object.values(draft.ingredients),
    ...(form.category === "main" ? Object.values(draft.supplements) : []),
  ];
  const amountsValid = selectedAmounts.every(isValidAmount);
  const yieldUnit = form.yieldUnit ?? DEFAULT_UNIT;
  const yieldValid = yieldText.trim() === "" || (AMOUNT_PATTERN.test(yieldText.trim()) && parseAmount(yieldText) > 0);
  const canSave = form.name.trim() !== "" && amountsValid && (form.category !== "supplement" || yieldValid);
  /** Recipe whose card is choosing a menu item to link, and the picker's search text. */
  const [linkingRecipe, setLinkingRecipe] = useState<Recipe | null>(null);
  const [linkSearch, setLinkSearch] = useState("");
  const linkMenuItem = async (menuItemId: string) => {
    if (!linkingRecipe) return;
    const { id, ...rest } = linkingRecipe;
    await updateRecipe(id, { ...rest, menuItemId });
    setLinkingRecipe(null);
    load();
  };
  const save = async () => {
    if (!canSave) return;
    const supplementIds = form.category === "main" ? Object.keys(draft.supplements) : [];
    // Lines saved without an ingredient id (older free-text lines) are kept as they were.
    const unlinkedLines = (editing?.lines ?? []).filter((l) => !l.ingredientId);
    // Yield is numeric and only for supplements. Legacy text `yield` is carried through untouched.
    const { yieldQuantity: _yq, yieldUnit: _yu, ...formRest } = form;
    void _yq; void _yu;
    const yieldNumber = form.category === "supplement" && yieldText.trim() !== "" ? parseAmount(yieldText) : NaN;
    const hasYield = yieldNumber > 0;
    const payload: RecipeInput = {
      ...formRest,
      ...(hasYield ? { yieldQuantity: yieldNumber, yieldUnit } : {}),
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
      setActive({ kind, id });
      setPickerSearch((s) => ({ ...s, [kind]: name }));
      setQuickAdd(null);
    } catch (err) {
      console.error("Failed to quick-add:", err);
      setQuickAddError(err instanceof Error && err.message === "Forbidden" ? t("recipes.quickAddForbidden") : t("recipes.quickAddError"));
    } finally {
      setQuickAddSaving(false);
    }
  };
  /** Searchable list of rows to tick; amounts are entered in the form column. */
  const renderList = (kind: keyof Draft, options: { id: string; name: string }[]) => {
    const query = normalize(pickerSearch[kind].trim());
    const shown = query ? options.filter((o) => normalize(o.name).includes(query)) : options;
    const searchLabel = t(kind === "supplements" ? "recipes.searchSupplements" : "recipes.searchIngredients");
    const addLabel = t(kind === "supplements" ? "recipes.quickAddSupplement" : "recipes.quickAddIngredient");
    return (
      <>
        <div className="flex items-center gap-2">
          <Input
            type="search"
            className="h-12 min-w-0 flex-1 text-base"
            value={pickerSearch[kind]}
            onChange={(e) => setPickerSearch((s) => ({ ...s, [kind]: e.target.value }))}
            placeholder={searchLabel}
            aria-label={searchLabel}
          />
          <Button type="button" variant="outline" size="icon" className="size-12" onClick={() => openQuickAdd(kind)} aria-label={addLabel} title={addLabel}>
            <Plus />
          </Button>
        </div>
        <div className="recipe-editor-list">
          {shown.length === 0 && <p className="recipe-picker-empty">{t("recipes.noMatches")}</p>}
          {shown.map((o) => {
            const label = capitalize(o.name);
            const amount = draft[kind][o.id];
            const isActive = active?.kind === kind && active.id === o.id;
            return (
              <div key={o.id} className={"recipe-miller-row" + (isActive ? " is-active" : "")}>
                <label className="recipe-miller-check">
                  <input
                    type="checkbox"
                    checked={Boolean(amount)}
                    onChange={() => toggleDraft(kind, o.id)}
                    aria-label={label}
                  />
                </label>
                <button type="button" className="recipe-miller-name" onClick={() => setActive({ kind, id: o.id })}>
                  <span title={label}>{label}</span>
                  {amount?.quantity && <small>{amount.quantity} {unitLabel(amount.unit)}</small>}
                  <ChevronRight size={14} />
                </button>
              </div>
            );
          })}
        </div>
      </>
    );
  };
  /** Amount and unit form for the item picked in the first two columns. */
  const renderForm = (nameOf: (kind: keyof Draft, id: string) => string) => {
    if (!active) return <p className="recipe-picker-empty">{t("recipes.selectToSetAmounts")}</p>;
    const { kind, id } = active;
    const label = capitalize(nameOf(kind, id));
    const amount = draft[kind][id];
    if (!amount) {
      return (
        <div className="grid content-start gap-3">
          <h3 className="m-0 text-xl font-semibold">{label}</h3>
          <Button type="button" className="h-14 text-base" onClick={() => toggleDraft(kind, id)}>{t("recipes.addToRecipe")}</Button>
        </div>
      );
    }
    const quantityInvalid = !(amount.quantity.trim() !== "" && parseAmount(amount.quantity) > 0);
    const unitMissing = !UNITS.some((u) => u === amount.unit);
    return (
      <div className="grid content-start gap-4">
        <h3 className="m-0 text-xl font-semibold">{label}</h3>
        <div className="grid gap-2">
          <Label className="text-base">{t("recipes.amount")}</Label>
          <div className="recipe-amount-big">
            <button type="button" aria-label={`${t("recipes.decrease")}: ${label}`} onClick={() => stepDraft(kind, id, -1)}>
              <Minus size={24} />
            </button>
            <Input
              className="h-14 text-center text-2xl"
              inputMode="decimal"
              placeholder={amount.unit === "g" ? "0" : "0.000"}
              role="spinbutton"
              aria-valuemin={0}
              aria-valuenow={amount.quantity.trim() === "" ? undefined : parseAmount(amount.quantity)}
              aria-label={`${t("recipes.amount")}: ${label}`}
              aria-invalid={quantityInvalid || undefined}
              value={amount.quantity}
              onChange={(e) => updateDraft(kind, id, "quantity", e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                stepDraft(kind, id, e.key === "ArrowUp" ? 1 : -1, e.shiftKey);
              }}
              onBlur={() => formatOnBlur(kind, id)}
              autoFocus={justSelected === `${kind}:${id}`}
            />
            <button type="button" aria-label={`${t("recipes.increase")}: ${label}`} onClick={() => stepDraft(kind, id, 1)}>
              <Plus size={24} />
            </button>
          </div>
        </div>
        <div className="grid gap-2">
          <Label className="text-base">{t("recipes.unit")}</Label>
          <div role="radiogroup" aria-label={`${t("recipes.unit")}: ${label}`} aria-invalid={unitMissing || undefined} className="recipe-unit-group recipe-unit-group-big">
            {UNITS.map((u) => {
              const checked = amount.unit === u;
              return (
                <label key={u} className={"recipe-unit-option" + (checked ? " is-checked" : "")}>
                  <input type="radio" name={`${kind}-${id}-unit`} value={u} checked={checked} onChange={() => updateDraft(kind, id, "unit", u)} />
                  {unitLabel(u)}
                </label>
              );
            })}
          </div>
        </div>
        <Button type="button" variant="outline" className="h-14 text-base" onClick={() => toggleDraft(kind, id)}>{t("recipes.removeFromRecipe")}</Button>
      </div>
    );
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

  /** Cost breakdown per saved recipe, recomputed whenever recipes, prices or selling prices change. */
  const costs = useMemo(() => {
    const map = new Map<string, DishCost>();
    for (const r of recipes) {
      const price = r.category === "main" ? items.find((i) => i.id === r.menuItemId)?.price : undefined;
      map.set(r.id, computeDishCost(r as CostRecipe, recipes as CostRecipe[], ingredients, price));
    }
    return map;
  }, [recipes, ingredients, items]);
  /** Cost text for a grid cell or card, with an incomplete badge. */
  const costBadge = (c: DishCost | undefined) =>
    !c ? "—" : (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span>{c.complete || c.total > 0 ? formatCost(c.total, lang) : "—"}</span>
        {!c.complete && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800" title={c.issues.map((i) => `${i.line}: ${t(`recipes.issue_${i.code}`)}`).join("\n")}>
            {t("recipes.incomplete")}
          </span>
        )}
      </span>
    );
  const cols = useMemo<ColumnDef<Recipe, unknown>[]>(
    () => [
      {
        id: "actions",
        header: "",
        size: 53,
        enableResizing: false,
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
          </div>
        ),
      },
      {
        id: "name",
        accessorFn: (r) => capitalize(r.name),
        header: t("recipes.recipe"),
        cell: ({ row }) => {
          const r = row.original;
          if (category !== "main") return capitalize(r.name);
          const linked = Boolean(r.menuItemId && items.some((i) => i.id === r.menuItemId));
          const label = linked ? t("recipes.menuItem") : t("recipes.noLinkedMenuItem");
          const Icon = linked ? Link2 : Link2Off;
          return (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">{capitalize(r.name)}</span>
              <Icon size={16} className={linked ? "shrink-0 text-green-600" : "shrink-0 text-muted-foreground"} aria-label={label}>
                <title>{label}</title>
              </Icon>
            </div>
          );
        },
      },
      ...(category === "main"
        ? []
        : [{
            id: "usedIn",
            header: t("recipes.usedIn"),
            accessorFn: (r: Recipe) => (usedIn.get(r.id) ?? []).join(", ") || "—",
          } as ColumnDef<Recipe, unknown>]),
      {
        id: "ingredients",
        header: t("recipes.ingredients"),
        enableSorting: false,
        enableColumnFilter: false,
        cell: ({ row }) => {
          const r = row.original;
          const supplementEntries = (r.supplementRecipeIds ?? []).map((id) => {
            const a = r.supplementAmounts?.[id];
            const unit = normalizeUnit(a?.unit);
            return [formatAmount(a?.quantity, unit), unitLabel(unit), capitalize(recipes.find((x) => x.id === id)?.name ?? id)].filter(Boolean).join(" ");
          });
          const entries = [...supplementEntries, ...r.lines.map((l) => formatLines([l], unitLabel))];
          if (entries.length === 0) return "—";
          return (
            <Tooltip>
              <TooltipTrigger render={<span className="block truncate" />}>{entries.join(", ")}</TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-sm">
                <ul className="m-0 grid list-none gap-0.5 p-0">
                  {entries.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </TooltipContent>
            </Tooltip>
          );
        },
      },
      {
        id: "cost",
        header: t("recipes.cost"),
        accessorFn: (r) => costs.get(r.id)?.total ?? 0,
        enableColumnFilter: false,
        cell: ({ row }) => costBadge(costs.get(row.original.id)),
      },
      ...(category === "main"
        ? [{
            id: "foodCost",
            header: t("recipes.foodCost"),
            accessorFn: (r: Recipe) => costs.get(r.id)?.foodCostPercent ?? -1,
            enableColumnFilter: false,
            cell: ({ row }: { row: { original: Recipe } }) => {
              const p = costs.get(row.original.id)?.foodCostPercent;
              return p == null ? "—" : `${p.toFixed(1)}%`;
            },
          } as ColumnDef<Recipe, unknown>]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, t, category, usedIn, recipes, costs, lang],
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
  // A dish needs no recipe when its category says so (the category list is the source of truth).
  const skipsRecipe = (i: MenuItem) => {
    const name = normalize(i.category ?? "").trim();
    const category = categories.find((c) => c.id === i.categoryId) ?? categories.find((c) => normalize(c.name).trim() === name);
    return category ? category.requiresRecipe === false : NO_RECIPE_CATEGORIES.includes(name);
  };
  const itemsMissingRecipe = items.filter(
    (i) => !linkedItemIds.has(i.id) && !skipsRecipe(i),
  );
  const itemsWithoutRecipe = itemsMissingRecipe.length;
  const recipesWithoutItem = mainRecipes.filter((r) => !r.menuItemId || !itemIds.has(r.menuItemId)).length;
  const unusedSupplements = recipes.filter((r) => r.category === "supplement" && !usedIn.has(r.id)).length;
  const footerSummary = () =>
    category === "main" ? (
      <>
        <button
          type="button"
          className="border-0 bg-transparent p-0 text-inherit underline-offset-2 hover:underline"
          style={{ cursor: itemsWithoutRecipe > 0 ? "pointer" : "default" }}
          disabled={itemsWithoutRecipe === 0}
          onClick={() => setMissingOpen(true)}
        >
          {t("recipes.itemsWithoutRecipe", { count: String(itemsWithoutRecipe) })}
        </button>
        <span>{t("recipes.recipesWithoutItem", { count: String(recipesWithoutItem) })}</span>
      </>
    ) : (
      <span>{t("recipes.unusedSupplements", { count: String(unusedSupplements) })}</span>
    );
  const quickAddDialog = (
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
  );
  /** Live cost of the recipe being edited, from what is currently typed (not yet saved). */
  const draftRecipe: CostRecipe = {
    id: editing?.id ?? "draft",
    name: form.name,
    yield: form.yield,
    yieldQuantity: form.category === "supplement" && yieldValid && yieldText.trim() !== "" ? parseAmount(yieldText) : undefined,
    yieldUnit: form.category === "supplement" && yieldText.trim() !== "" ? yieldUnit : undefined,
    supplementRecipeIds: form.category === "main" ? Object.keys(draft.supplements) : [],
    supplementAmounts: Object.fromEntries(
      Object.entries(draft.supplements).map(([id, a]) => [id, { quantity: a.quantity.trim() === "" ? "" : parseAmount(a.quantity), unit: a.unit }]),
    ),
    lines: [
      ...(editing?.lines ?? []).filter((l) => !l.ingredientId),
      ...Object.entries(draft.ingredients).map(([id, a]) => ({
        ingredientId: id,
        ingredientName: ingredients.find((i) => i.id === id)?.name ?? id,
        quantity: a.quantity.trim() === "" ? "" : parseAmount(a.quantity),
        unit: a.unit,
      })),
    ],
  };
  const draftCost = open
    ? computeDishCost(
        draftRecipe,
        [...recipes.filter((r) => r.id !== draftRecipe.id), draftRecipe] as CostRecipe[],
        ingredients,
        form.category === "main" ? items.find((i) => i.id === form.menuItemId)?.price : undefined,
      )
    : null;
  if (open) {
    const supplementName = (id: string) => recipes.find((r) => r.id === id)?.name ?? id;
    const ingredientName = (id: string) =>
      ingredients.find((i) => i.id === id)?.name ?? editing?.lines.find((l) => l.ingredientId === id)?.ingredientName ?? id;
    const isMain = form.category === "main";
    const summaryOf = (kind: keyof Draft, nameOf: (id: string) => string) =>
      Object.entries(draft[kind]).map(([id, a]) => ({
        id,
        amount: a.quantity ? `${a.quantity} ${unitLabel(a.unit)}`.trim() : "",
        name: capitalize(nameOf(id)),
      }));
    const summaryGroups = [
      ...(isMain ? [{ key: "supplements", label: t("recipes.supplements"), entries: summaryOf("supplements", supplementName) }] : []),
      { key: "ingredients", label: t("recipes.ingredients"), entries: summaryOf("ingredients", ingredientName) },
    ];
    return (
      <div className="page recipe-editor">
        <div className="page-header">
          <div>
            <h1>{editing ? t(isMain ? "recipes.editTitle" : "recipes.editSupplementTitle") : t(isMain ? "recipes.addTitle" : "recipes.addSupplementTitle")}</h1>
          </div>
          <div style={{ flexDirection: "row", gap: 12 }}>
            <Button variant="outline" className="h-12 px-6 text-base" onClick={() => setOpen(false)}>{t("recipes.cancel")}</Button>
            <Button className="h-12 px-6 text-base" onClick={save} disabled={!canSave}>{t("recipes.save")}</Button>
          </div>
        </div>
        <div className="grid gap-4">
          <div className={"grid gap-3 " + (isMain ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="recipe-name">{t("recipes.recipe")}</Label>
              <Input id="recipe-name" className="h-12 text-base" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="recipe-category">{t("recipes.category")}</Label>
              <select
                id="recipe-category"
                className={selectClass}
                style={{ height: 48, fontSize: 16 }}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as Recipe["category"] })}
              >
                <option value="main">{t("recipes.main")}</option>
                <option value="supplement">{t("recipes.supplement")}</option>
              </select>
            </div>
            {isMain && (
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="recipe-menu-item">{t("recipes.menuItem")}</Label>
                <select
                  id="recipe-menu-item"
                  className={selectClass}
                  style={{ height: 48, fontSize: 16 }}
                  value={form.menuItemId ?? ""}
                  onChange={(e) => setForm({ ...form, menuItemId: e.target.value || undefined })}
                >
                  <option value="">{t("recipes.noLinkedMenuItem")}</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>{capitalize(i.name)}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {!isMain && (
            <div className="grid gap-2 sm:max-w-md">
              <Label htmlFor="recipe-yield">{t("recipes.yield")}</Label>
              <div className="flex gap-2">
                <Input
                  id="recipe-yield"
                  inputMode="decimal"
                  className="h-12 text-base"
                  value={yieldText}
                  disabled={!isAdmin}
                  placeholder="1"
                  onChange={(e) => { if (AMOUNT_PATTERN.test(e.target.value)) setYieldText(e.target.value); }}
                />
                <select
                  className={selectClass}
                  style={{ height: 48, fontSize: 16, maxWidth: 140 }}
                  aria-label={t("recipes.yieldUnit")}
                  value={yieldUnit}
                  disabled={!isAdmin}
                  onChange={(e) => setForm({ ...form, yieldUnit: e.target.value })}
                >
                  {UNITS.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}
                </select>
              </div>
              {form.yield?.trim() && (
                <p className="text-xs text-amber-700">{t("recipes.yieldNeedsReview", { text: form.yield })}</p>
              )}
              {!isAdmin && <p className="text-xs text-[var(--text-muted)]">{t("recipes.yieldAdminOnly")}</p>}
            </div>
          )}
          <div className="rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-4 py-3">
            <button
              type="button"
              className="flex w-full items-center gap-2 border-0 bg-transparent p-0 text-left text-sm font-bold text-inherit"
              style={{ cursor: "pointer" }}
              aria-expanded={summaryOpen}
              onClick={() => setSummaryOpen((o) => !o)}
            >
              {summaryOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              {summaryGroups.map((g) => `${g.label} (${g.entries.length})`).join(" · ")}
            </button>
            {summaryOpen && (
          <div className="mt-3 grid gap-x-8 gap-y-3" aria-live="polite" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
            {(
              summaryGroups.map((g) => (
                <div key={g.key}>
                  <strong className="text-sm font-bold">{g.label}</strong>
                  <ul className="m-0 mt-1 list-disc space-y-0.5 pl-6 text-sm">
                    {g.entries.length === 0 && <li className="list-none text-[var(--text-muted)]">{t("recipes.noSelections")}</li>}
                    {g.entries.map((e) => (
                      <li key={e.id}>
                        {e.amount && <><span className="font-semibold">{e.amount}</span>{"\u00a0\u00a0"}</>}
                        {e.name}
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </div>
            )}
          </div>
          <div className="recipe-editor-panel">
            <section className="recipe-editor-col">
              {isMain && (
                <div className="recipe-editor-section">
                  <strong>{t("recipes.supplements")} ({Object.keys(draft.supplements).length})</strong>
                  {renderList("supplements", supplements)}
                </div>
              )}
              <div className="recipe-editor-section">
                <strong>{t("recipes.ingredients")} ({Object.keys(draft.ingredients).length})</strong>
                {renderList("ingredients", ingredients)}
              </div>
            </section>
            <section className="recipe-editor-col">
              <strong>{t("recipes.amountsTitle")}</strong>
              {renderForm((kind, id) => (kind === "supplements" ? supplementName(id) : ingredientName(id)))}
            </section>
          </div>
          {!amountsValid && <p className="text-sm text-destructive">{t("recipes.amountRequired")}</p>}
          {!yieldValid && <p className="text-sm text-destructive">{t("recipes.yieldInvalid")}</p>}
          <CostBreakdown cost={draftCost} lang={lang} t={t} unitLabel={unitLabel} />
        </div>
        {quickAddDialog}
      </div>
    );
  }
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
              const linkedItem = r.menuItemId ? items.find((i) => i.id === r.menuItemId) : undefined;
              const supplementNames = (r.supplementRecipeIds ?? [])
                .map((id) => recipes.find((x) => x.id === id)?.name)
                .filter((n): n is string => Boolean(n))
                .map(capitalize);
              return (
                <article className="recipe-mobile-card" key={r.id}>
                  <div className="recipe-mobile-head" style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                    <div style={{ flex: 1, minWidth: 0, display: "grid", gap: 14 }}>
<h2>{capitalize(r.name)}</h2>
                  <dl className="recipe-mobile-details">
                    {category !== "main" && (
                      <div className="recipe-mobile-wide"><dt>{t("recipes.usedIn")}</dt><dd>{(usedIn.get(r.id) ?? []).join(", ") || "—"}</dd></div>
                    )}
                    {category === "main" && (
                      <div className="recipe-mobile-wide"><dt>{t("recipes.supplements")}</dt><dd>{supplementNames.join(", ") || "—"}</dd></div>
                    )}
                    <div className="recipe-mobile-wide">
                      <dt>{t("recipes.ingredients")}</dt>
                      <dd>{formatLines(r.lines, unitLabel) || "—"}</dd>
                    </div>
                    <div className="recipe-mobile-wide">
                      <dt>{t("recipes.cost")}</dt>
                      <dd>{costBadge(costs.get(r.id))}</dd>
                    </div>
                  </dl>
</div>
                    {category === "main" && (linkedItem ? (
                      <MenuItemImage imageKey={linkedItem.imageKey} size={120} />
                    ) : (
                      <button
                        type="button"
                        onClick={() => { setLinkSearch(""); setLinkingRecipe(r); }}
                        aria-label={t("recipes.linkMenuItem")}
                        title={t("recipes.linkMenuItem")}
                        className="flex shrink-0 items-center justify-center rounded-md border border-dashed border-[var(--line)] bg-[var(--surface-muted)] text-[var(--text-muted)]"
                        style={{ width: 120, height: 120 }}
                      >
                        <ImagePlus size={32} />
                      </button>
                    ))}
                  </div>
                  <div className="recipe-mobile-actions">
                    <Button variant="outline" onClick={() => edit(r)}>
                      <Pencil data-icon="inline-start" />
                      {t("recipes.edit")}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
      <Dialog open={missingOpen} onOpenChange={setMissingOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("recipes.itemsWithoutRecipe", { count: String(itemsWithoutRecipe) })}</DialogTitle>
          </DialogHeader>
          <ul className="m-0 max-h-80 list-disc space-y-1 overflow-y-auto pl-6 text-sm">
            {[...itemsMissingRecipe]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((i) => (
                <li key={i.id}>{capitalize(i.name)}</li>
              ))}
          </ul>
        </DialogContent>
      </Dialog>
      <Dialog open={linkingRecipe !== null} onOpenChange={(o) => { if (!o) setLinkingRecipe(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("recipes.linkMenuItem")}</DialogTitle>
          </DialogHeader>
          <Input value={linkSearch} onChange={(e) => setLinkSearch(e.target.value)} placeholder={t("recipes.searchMenuItems")} aria-label={t("recipes.searchMenuItems")} />
          <div className="max-h-72 overflow-y-auto">
            {items
              .filter((i) => normalize(i.name).includes(normalize(linkSearch.trim())))
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((i) => (
                <button key={i.id} type="button" onClick={() => linkMenuItem(i.id)} className="block w-full rounded px-2 py-2 text-left text-sm hover:bg-[var(--row-hover)]">
                  {capitalize(i.name)}
                </button>
              ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
