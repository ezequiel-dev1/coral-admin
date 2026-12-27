"use client";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { CoralDataGrid, ColumnDef } from "@/components/ui/data-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Download, Pencil, Plus, Trash2 } from "lucide-react";
import {
  createMenuCategory,
  deleteMenuCategory,
  fetchMenuCategories,
  fetchMenuItems,
  importMenuCategoriesFromDishes,
  updateMenuCategory,
  type MenuCategory,
  type MenuItem,
} from "../lib/dynamodb";

type CategoryForm = { name: string; order: string; requiresRecipe: boolean };
const emptyForm: CategoryForm = { name: "", order: "", requiresRecipe: true };

/** Admin page for the list of menu categories that dishes pick from. */
export function MenuCategoriesPage() {
  const { t } = useTranslation();
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [dishes, setDishes] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<MenuCategory | null>(null);
  const [form, setForm] = useState<CategoryForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const [c, d] = await Promise.all([fetchMenuCategories({ allowCache: false }), fetchMenuItems({ allowCache: false })]);
      setCategories(c);
      setDishes(d);
    } catch (err) {
      console.error("Failed to load menu categories:", err);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, []);

  const dishCount = (id: string) => dishes.filter((d) => d.categoryId === id).length;
  const unlinkedCount = dishes.filter((d) => !d.categoryId && d.category?.trim()).length;
  const nameTaken = categories.some(
    (c) => c.id !== editing?.id && c.name.trim().toLocaleLowerCase() === form.name.trim().toLocaleLowerCase(),
  );
  const canSave = form.name.trim() !== "" && !nameTaken && !saving;

  const openCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm, order: String(categories.reduce((m, c) => Math.max(m, c.order ?? 0), 0) + 1) });
    setError("");
    setShowModal(true);
  };
  const openEdit = (c: MenuCategory) => {
    setEditing(c);
    setForm({ name: c.name, order: String(c.order ?? 0), requiresRecipe: c.requiresRecipe !== false });
    setError("");
    setShowModal(true);
  };
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      const input = { name: form.name.trim(), order: Number(form.order) || 0, requiresRecipe: form.requiresRecipe };
      if (editing) await updateMenuCategory(editing.id, input);
      else await createMenuCategory(input);
      setShowModal(false);
      await load();
    } catch (err) {
      console.error("Failed to save menu category:", err);
      setError(t("menuCategories.saveError"));
    } finally {
      setSaving(false);
    }
  };
  const remove = async (c: MenuCategory) => {
    if (!confirm(t("menuCategories.confirmDelete", { name: c.name }))) return;
    try {
      await deleteMenuCategory(c.id);
      await load();
    } catch (err) {
      if (err instanceof Error && err.message === "CATEGORY_IN_USE") alert(t("menuCategories.inUse"));
      else console.error("Failed to delete menu category:", err);
    }
  };
  const importFromDishes = async () => {
    setImporting(true);
    try {
      await importMenuCategoriesFromDishes();
      await load();
    } catch (err) {
      console.error("Failed to import menu categories:", err);
    } finally {
      setImporting(false);
    }
  };

  const cols = useMemo<ColumnDef<MenuCategory, unknown>[]>(
    () => [
      {
        id: "actions",
        header: "",
        size: 80,
        enableResizing: false,
        enableSorting: false,
        enableColumnFilter: false,
        cell: ({ row }) => (
          <div className="flex gap-1">
            <Button variant="ghost" size="icon-sm" onClick={() => openEdit(row.original)} aria-label={t("menuCategories.edit")}>
              <Pencil />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => remove(row.original)} aria-label={t("menuCategories.delete")}>
              <Trash2 />
            </Button>
          </div>
        ),
      },
      { accessorKey: "name", header: t("menuCategories.name"), size: 260 },
      { accessorKey: "order", header: t("menuCategories.order"), size: 100 },
      {
        id: "dishes",
        header: t("menuCategories.dishes"),
        size: 100,
        accessorFn: (c) => dishCount(c.id),
      },
      {
        id: "requiresRecipe",
        header: t("menuCategories.requiresRecipe"),
        size: 160,
        accessorFn: (c) => (c.requiresRecipe === false ? t("menuCategories.no") : t("menuCategories.yes")),
        cell: ({ row }) =>
          row.original.requiresRecipe === false ? (
            <Badge variant="outline">{t("menuCategories.no")}</Badge>
          ) : (
            <Badge variant="default">{t("menuCategories.yes")}</Badge>
          ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, dishes, categories],
  );

  return (
    <div className="page">
      <div className="page-header flex items-center justify-between">
        <div>
          <h1>{t("menuCategories.title")}</h1>
          <p className="page-subtitle">{t("menuCategories.subtitle")}</p>
        </div>
        <div className="flex gap-2">
          {unlinkedCount > 0 && (
            <Button variant="outline" onClick={importFromDishes} disabled={importing}>
              <Download />
              {t("menuCategories.importFromDishes", { count: String(unlinkedCount) })}
            </Button>
          )}
          <Button onClick={openCreate}>
            <Plus />
            {t("menuCategories.add")}
          </Button>
        </div>
      </div>
      {loading ? (
        <p>{t("menuCategories.loading")}</p>
      ) : (
        <CoralDataGrid data={categories} columns={cols} storageKey="menu-categories" />
      )}
      <Dialog open={showModal} onOpenChange={(o) => { if (!saving) setShowModal(o); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{editing ? t("menuCategories.editTitle") : t("menuCategories.addTitle")}</DialogTitle>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="category-name">{t("menuCategories.name")}</Label>
              <Input
                id="category-name"
                autoFocus
                value={form.name}
                aria-invalid={nameTaken || undefined}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={t("menuCategories.namePlaceholder")}
              />
              {nameTaken && <p className="m-0 text-xs text-destructive">{t("menuCategories.nameTaken")}</p>}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="category-order">{t("menuCategories.order")}</Label>
              <Input
                id="category-order"
                inputMode="numeric"
                value={form.order}
                onChange={(e) => /^\d*$/.test(e.target.value) && setForm({ ...form, order: e.target.value })}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.requiresRecipe}
                onChange={(e) => setForm({ ...form, requiresRecipe: e.target.checked })}
              />
              {t("menuCategories.requiresRecipeLabel")}
            </label>
            {editing && editing.name !== form.name.trim() && dishCount(editing.id) > 0 && (
              <p className="m-0 text-xs text-[var(--text-muted)]">{t("menuCategories.renameNote", { count: String(dishCount(editing.id)) })}</p>
            )}
            {error && <p className="m-0 text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setShowModal(false)} disabled={saving}>
                {t("menuCategories.cancel")}
              </Button>
              <Button type="submit" disabled={!canSave}>
                {t("menuCategories.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
