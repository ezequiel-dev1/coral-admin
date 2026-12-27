"use client";

import { useState, useEffect, useMemo, useRef } from "react";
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
import { CurrencyInput } from "@/components/ui/currency-input";
import { Plus, Pencil, Trash2, ImageOff, ImagePlus, Carrot, ClipboardPaste, UploadCloud, CloudOff, CircleCheck, TriangleAlert, Ellipsis, Printer } from "lucide-react";
import { PrintableMenu } from "./PrintableMenu";
import { authedFetch } from "../lib/apiFetch";
import { APP_ENV } from "../lib/tables";
import { UBER_FEATURES_ENABLED } from "../lib/features";
import { formatPlatformPrice, PLATFORM_MARKUP_PERCENT } from "../lib/pricing";
import { uberFingerprint } from "../lib/uber-eats-menu";
import {
  fetchMenuItems,
  fetchMenuCategories,
  MenuCategory,
  fetchMenuIngredients,
  getUnavailableIngredients,
  MenuIngredient,
  createMenuItem,
  updateMenuItem,
  updateMenuItemIngredients,
  updateMenuItemImage,
  deleteMenuItem,
  MenuItem,
  MenuItemInput,
} from "../lib/dynamodb";
import { getObjectUrl, uploadMenuItemImage } from "../lib/receipts";
import { IngredientPicker, useIsTouchDevice } from "./IngredientPicker";
import { ModifierGroupsEditor, cleanModifierGroups } from "./ModifierGroupsEditor";
import { SelectionOptionsEditor, cleanSelectionOptions } from "./SelectionOptionsEditor";

const emptyForm: MenuItemInput = {
  name: "",
  englishName: "",
  description: "",
  englishDescription: "",
  category: "",
  price: "",
  available: true,
  imageKey: "",
  notes: "",
  order: 0,
  ingredientIds: [],
  modifierGroups: [],
  selectionOptions: [],
};

type UberStatus = "none" | "current" | "stale";

/**
 * Whether Uber has this item and is up to date with it. Items synced before change
 * tracking existed have no fingerprint, so they count as out of date until re-synced.
 */
function uberStatusOf(item: MenuItem, ingredients: MenuIngredient[]): UberStatus {
  if (!item.uberSyncedAt) return "none";
  return item.uberSyncHash === uberFingerprint(item, ingredients) ? "current" : "stale";
}

// Pre-signed image links last 5 minutes. Cached per key (4 minutes) because the grid
// remounts its cells whenever the columns change (e.g. ticking a checkbox), which
// would otherwise blank every image while it re-fetches.
const IMAGE_URL_TTL_MS = 4 * 60 * 1000;
const imageUrlCache = new Map<string, { url: string; at: number }>();

function cachedImageUrl(key: string): string {
  const hit = imageUrlCache.get(key);
  return hit && Date.now() - hit.at < IMAGE_URL_TTL_MS ? hit.url : "";
}

export function MenuItemImage({
  imageKey,
  onPreview,
  size = 40,
}: {
  imageKey: string;
  onPreview?: (url: string) => void;
  size?: number;
}) {
  const [url, setUrl] = useState(() => cachedImageUrl(imageKey));

  useEffect(() => {
    if (!imageKey || cachedImageUrl(imageKey)) return;
    let active = true;
    getObjectUrl(imageKey)
      .then((u) => {
        imageUrlCache.set(imageKey, { url: u, at: Date.now() });
        if (active) setUrl(u);
      })
      .catch((err) => console.error("Failed to load image:", err));
    return () => {
      active = false;
    };
  }, [imageKey]);

  if (!imageKey || !url) {
    return (
      <div style={{ width: size, height: size }} className="flex shrink-0 items-center justify-center rounded-md bg-[var(--surface-muted)] text-[var(--text-muted)]">
        <ImageOff size={16} />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onPreview?.(url)}
      className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      aria-label="View image full size"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        style={{ width: size, height: size }}
        className="cursor-pointer rounded-md object-cover transition-transform hover:scale-105"
      />
    </button>
  );
}

export function MenuItemsPage() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const [items, setItems] = useState<MenuItem[]>([]);
  const [ingredients, setIngredients] = useState<MenuIngredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [mobileSearch, setMobileSearch] = useState("");
  const [mobileActionsItem, setMobileActionsItem] = useState<MenuItem | null>(null);
  const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false);

  // CRUD state
  const [showModal, setShowModal] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [form, setForm] = useState<MenuItemInput>(emptyForm);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [saving, setSaving] = useState(false);

  // Image picker state
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");

  // Picture-only dialog state
  const [pictureItem, setPictureItem] = useState<MenuItem | null>(null);
  const [pictureFile, setPictureFile] = useState<File | null>(null);
  const [picturePreview, setPicturePreview] = useState("");
  const [pictureError, setPictureError] = useState("");
  const [savingPicture, setSavingPicture] = useState(false);
  const pictureInputRef = useRef<HTMLInputElement>(null);

  // Ingredient assignment dialog state
  const [ingredientItem, setIngredientItem] = useState<MenuItem | null>(null);
  const [selectedIngredientIds, setSelectedIngredientIds] = useState<string[]>([]);
  const isTouch = useIsTouchDevice();
  const [savingIngredients, setSavingIngredients] = useState(false);

  // Full-size image preview state
  const [fullImageUrl, setFullImageUrl] = useState("");

  // Uber Eats menu sync (sandbox/UAT only, admins only)
  const showUber = UBER_FEATURES_ENABLED && isAdmin && APP_ENV !== "production";
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [uberStoreId, setUberStoreId] = useState(() =>
    typeof window === "undefined" ? "" : localStorage.getItem("coral.uberStoreId") ?? ""
  );
  const [uberBusy, setUberBusy] = useState(false);
  const storeSelectRef = useRef<HTMLSelectElement>(null);
  const [uberStores, setUberStores] = useState<{ id: string; name: string; address: string }[]>([]);
  const [storesState, setStoresState] = useState<"idle" | "loading" | "error">("idle");
  const [storesReload, setStoresReload] = useState(0);
  const [uberMessage, setUberMessage] = useState<{ ok: boolean; text: string } | null>(null);


  useEffect(() => {
    loadItems();
  }, []);

  // Stores the Uber app can publish to, for the picker.
  useEffect(() => {
    if (!showUber) return;
    let active = true;
    Promise.resolve()
      .then(() => {
        if (active) setStoresState("loading");
        return authedFetch("/api/uber-eats/stores");
      })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { stores?: { id: string; name: string; address: string }[] };
        if (!active) return;
        if (!res.ok) throw new Error(`Stores request failed (${res.status})`);
        const stores = data.stores ?? [];
        setUberStores(stores);
        setStoresState("idle");
        // Nothing sensible to choose between: pick the only store, drop a stale saved one.
        setUberStoreId((cur) => (stores.some((s) => s.id === cur) ? cur : stores.length === 1 ? stores[0].id : ""));
      })
      .catch((err) => {
        console.error("Failed to load Uber stores:", err);
        if (active) setStoresState("error");
      });
    return () => {
      active = false;
    };
  }, [showUber, storesReload]);

  async function loadItems() {
    setLoading(true);
    try {
      const [data, ingredientData, categoryData] = await Promise.all([
        fetchMenuItems(),
        fetchMenuIngredients(),
        fetchMenuCategories().catch(() => [] as MenuCategory[]),
      ]);
      setCategories(categoryData);
      setItems(data);
      setIngredients(ingredientData);
    } catch (err) {
      console.error("Failed to fetch menu items:", err);
    } finally {
      setLoading(false);
    }
  }

  const [showPrintMenu, setShowPrintMenu] = useState(false);

  function openCreate() {
    setEditingItem(null);
    setForm(emptyForm);
    setImageFile(null);
    setPreviewUrl("");
    setShowModal(true);
  }

  async function openEdit(item: MenuItem) {
    setEditingItem(item);
    setForm({
      name: item.name,
      englishName: item.englishName ?? "",
      description: item.description,
      englishDescription: item.englishDescription ?? "",
      category: item.category,
      // Dishes saved before categories were a list are matched to a category by name.
      categoryId:
        item.categoryId ||
        categories.find((c) => c.name.trim().toLocaleLowerCase() === item.category?.trim().toLocaleLowerCase())?.id ||
        "",
      price: item.price,
      available: item.available,
      imageKey: item.imageKey,
      notes: item.notes,
      order: item.order ?? 0,
      ingredientIds: item.ingredientIds ?? [],
      modifierGroups: item.modifierGroups ?? [],
      selectionOptions: item.selectionOptions ?? [],
    });
    setImageFile(null);
    setPreviewUrl("");
    setShowModal(true);
    if (item.imageKey) {
      try {
        setPreviewUrl(await getObjectUrl(item.imageKey));
      } catch (err) {
        console.error("Failed to load image:", err);
      }
    }
  }

  function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  }

  async function handleSave() {
    setSaving(true);
    try {
      let imageKey = form.imageKey;
      if (imageFile) {
        imageKey = await uploadMenuItemImage(imageFile);
      }
      const payload: MenuItemInput = {
        ...form,
        imageKey,
        modifierGroups: cleanModifierGroups(form.modifierGroups ?? []),
        selectionOptions: cleanSelectionOptions(form.selectionOptions ?? []),
      };
      if (editingItem) {
        await updateMenuItem(editingItem.id, payload);
      } else {
        await createMenuItem(payload);
      }
      setShowModal(false);
      await loadItems();
    } catch (err) {
      console.error("Failed to save menu item:", err);
    } finally {
      setSaving(false);
    }
  }

  async function openPicture(item: MenuItem) {
    setPictureItem(item);
    setPictureFile(null);
    setPicturePreview("");
    setPictureError("");
    if (item.imageKey) {
      try {
        setPicturePreview(await getObjectUrl(item.imageKey));
      } catch (err) {
        console.error("Failed to load image:", err);
      }
    }
  }

  function closePicture() {
    setPictureItem(null);
    setPictureFile(null);
    setPicturePreview("");
    setPictureError("");
  }

  function selectPictureFile(file: File | undefined | null) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setPictureError(t("menuItems.invalidImage"));
      return;
    }
    setPictureError("");
    setPictureFile(file);
    setPicturePreview((prev) => {
      if (prev.startsWith("blob:")) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
  }

  function selectPastedImage(blob: Blob) {
    const ext = blob.type.split("/")[1]?.split("+")[0] || "png";
    selectPictureFile(new File([blob], `pasted-${Date.now()}.${ext}`, { type: blob.type }));
  }

  // Button-based paste (works on mobile where Ctrl/Cmd+V isn't available)
  async function handlePasteButton() {
    setPictureError("");
    try {
      const clipboardItems = await navigator.clipboard.read();
      for (const clipItem of clipboardItems) {
        const type = clipItem.types.find((tp) => tp.startsWith("image/"));
        if (type) {
          selectPastedImage(await clipItem.getType(type));
          return;
        }
      }
      setPictureError(t("menuItems.noClipboardImage"));
    } catch (err) {
      console.error("Failed to read clipboard:", err);
      setPictureError(t("menuItems.pasteFailed"));
    }
  }

  // Paste an image from the clipboard while the picture dialog is open
  useEffect(() => {
    if (!pictureItem) return;
    function onPaste(e: ClipboardEvent) {
      const file = Array.from(e.clipboardData?.items ?? [])
        .find((i) => i.kind === "file" && i.type.startsWith("image/"))
        ?.getAsFile();
      if (!file) return;
      e.preventDefault();
      selectPastedImage(file);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pictureItem]);

  async function handleSavePicture() {
    if (!pictureItem || !pictureFile) return;
    setSavingPicture(true);
    setPictureError("");
    try {
      const key = await uploadMenuItemImage(pictureFile);
      await updateMenuItemImage(pictureItem.id, key);
      closePicture();
      await loadItems();
    } catch (err) {
      console.error("Failed to save menu item picture:", err);
      setPictureError(t("menuItems.saveFailed"));
    } finally {
      setSavingPicture(false);
    }
  }

  function openIngredients(item: MenuItem) {
    setIngredientItem(item);
    setSelectedIngredientIds(item.ingredientIds ?? []);
  }

  function toggleIngredient(id: string) {
    setSelectedIngredientIds((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    );
  }

  async function handleSaveIngredients() {
    if (!ingredientItem) return;
    setSavingIngredients(true);
    try {
      await updateMenuItemIngredients(ingredientItem.id, selectedIngredientIds);
      setIngredientItem(null);
      await loadItems();
    } catch (err) {
      console.error("Failed to save menu item ingredients:", err);
    } finally {
      setSavingIngredients(false);
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function changeStoreId(value: string) {
    const clean = value.trim();
    setUberStoreId(clean);
    localStorage.setItem("coral.uberStoreId", clean);
  }

  const syncedSelectedIds = items.filter((i) => selectedIds.has(i.id) && i.uberSyncedAt).map((i) => i.id);

  function syncToUber(ids: string[]) {
    return callUber(ids, "itemIds", t("menuItems.uberSyncConfirm", { count: String(ids.length) }));
  }

  function removeFromUber(ids: string[]) {
    return callUber(ids, "removeIds", t("menuItems.uberRemoveConfirm", { count: String(ids.length) }));
  }

  async function callUber(ids: string[], field: "itemIds" | "removeIds", confirmText: string) {
    if (ids.length === 0 || uberBusy) return;
    if (!uberStoreId) {
      setUberMessage({ ok: false, text: t("menuItems.uberStoreIdRequired") });
      storeSelectRef.current?.focus();
      return;
    }
    if (!confirm(confirmText)) return;
    setUberBusy(true);
    setUberMessage(null);
    try {
      const res = await authedFetch("/api/uber-eats/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: uberStoreId, [field]: ids }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        summary?: { items: number; withImages: number; matchedExisting?: number };
        skipped?: { name: string; reason: string }[];
      };
      if (!res.ok || !data.ok) {
        setUberMessage({
          ok: false,
          text: t("menuItems.uberSyncFailed", { status: String(res.status), detail: data.error ?? "" }),
        });
        return;
      }
      const skipped = data.skipped ?? [];
      setUberMessage({
        ok: true,
        text:
          (field === "removeIds" ? t("menuItems.uberRemoveDone", { count: String(ids.length) }) + " " : "") +
          t("menuItems.uberSyncDone", { count: String(data.summary?.items ?? 0), images: String(data.summary?.withImages ?? 0) }) +
          (data.summary?.matchedExisting
            ? " " + t("menuItems.uberSyncMatched", { count: String(data.summary.matchedExisting) })
            : "") +
          (skipped.length
            ? " " + t("menuItems.uberSyncSkipped", { list: skipped.map((s) => `${s.name} (${s.reason})`).join("; ") })
            : ""),
      });
      setSelectedIds(new Set());
      await loadItems();
    } catch (err) {
      console.error("Uber menu sync failed:", err);
      setUberMessage({ ok: false, text: t("menuItems.uberSyncFailed", { status: "-", detail: "" }) });
    } finally {
      setUberBusy(false);
    }
  }

  async function handleDelete(item: MenuItem) {
    if (!confirm(t("menuItems.confirmDelete"))) return;
    try {
      await deleteMenuItem(item.id);
      await loadItems();
    } catch (err) {
      console.error("Failed to delete menu item:", err);
    }
  }

  const columns: ColumnDef<MenuItem, unknown>[] = useMemo(() => {
    const cols: ColumnDef<MenuItem, unknown>[] = [
      ...(showUber
        ? [
            {
              id: "uberSelect",
              size: 44,
              enableSorting: false,
              header: () => (
                <input
                  type="checkbox"
                  aria-label={t("menuItems.uberSelectAll")}
                  checked={items.length > 0 && selectedIds.size === items.length}
                  onChange={(e) => setSelectedIds(e.target.checked ? new Set(items.map((i) => i.id)) : new Set())}
                />
              ),
              cell: ({ row }) => (
                <input
                  type="checkbox"
                  aria-label={`${t("menuItems.uberSelectItem")}: ${row.original.name}`}
                  checked={selectedIds.has(row.original.id)}
                  onChange={() => toggleSelected(row.original.id)}
                />
              ),
            } as ColumnDef<MenuItem, unknown>,
          ]
        : []),
      {
        accessorKey: "imageKey",
        header: t("menuItems.image"),
        size: 70,
        cell: ({ getValue }) => (
          <MenuItemImage imageKey={(getValue() as string) || ""} onPreview={setFullImageUrl} />
        ),
      },
      {
        accessorKey: "order",
        header: t("menuItems.order"),
        size: 90,
        cell: ({ getValue }) => <span>{(getValue() as number) ?? 0}</span>,
      },
      { accessorKey: "name", header: t("menuItems.name"), size: 180 },
      { accessorKey: "englishName", header: t("menuItems.englishName"), size: 180 },
      { accessorKey: "category", header: t("menuItems.category"), size: 150, meta: { filterVariant: "checkbox" } },
      { accessorKey: "description", header: t("menuItems.description"), size: 280 },
      { accessorKey: "englishDescription", header: t("menuItems.englishDescription"), size: 280 },
      {
        accessorKey: "price",
        header: t("menuItems.price"),
        size: 120,
        cell: ({ getValue }) => <span className="font-medium">{getValue() as string}</span>,
      },
      {
        id: "platformPrice",
        header: t("menuItems.platformPrice"),
        size: 140,
        // Items saved before the field existed have none stored; show what a sync would send.
        accessorFn: (row) => row.platformPrice || formatPlatformPrice(row.price),
        cell: ({ getValue }) => <span className="font-medium">{getValue() as string}</span>,
      },
      {
        accessorKey: "available",
        header: t("menuItems.available"),
        size: 120,
        meta: { filterVariant: "checkbox", filterLabel: (v: string) => t(v === "true" ? "menuItems.availableYes" : "menuItems.availableNo") },
        cell: ({ row }) => {
          if (!row.original.available) {
            return <Badge variant="outline">{t("menuItems.availableNo")}</Badge>;
          }
          const missing = getUnavailableIngredients(row.original, ingredients);
          if (missing.length > 0) {
            return (
              <Badge variant="outline" title={missing.map((m) => m.name).join(", ")}>
                {t("menuItems.missingIngredients")}
              </Badge>
            );
          }
          return <Badge variant="default">{t("menuItems.availableYes")}</Badge>;
        },
      },
      ...(showUber
        ? [
            {
              id: "uberStatus",
              header: "Uber",
              size: 130,
              meta: { filterVariant: "checkbox" },
              // Text value so the column can be sorted and filtered ("Out of date").
              accessorFn: (row) => t(`menuItems.uberStatus_${uberStatusOf(row, ingredients)}`),
              cell: ({ row }) => {
                const status = uberStatusOf(row.original, ingredients);
                const date = row.original.uberSyncedAt ? new Date(row.original.uberSyncedAt).toLocaleString() : "";
                if (status === "none") {
                  return <Badge variant="outline">{t("menuItems.uberStatus_none")}</Badge>;
                }
                if (status === "current") {
                  return (
                    <Badge variant="default" title={t("menuItems.uberStatusHint_current", { date })}>
                      <CircleCheck data-icon="inline-start" />
                      {t("menuItems.uberStatus_current")}
                    </Badge>
                  );
                }
                return (
                  <Badge variant="destructive" title={t("menuItems.uberStatusHint_stale", { date })}>
                    <TriangleAlert data-icon="inline-start" />
                    {t("menuItems.uberStatus_stale")}
                  </Badge>
                );
              },
            } as ColumnDef<MenuItem, unknown>,
          ]
        : []),
      {
        id: "ingredients",
        header: t("menuItems.ingredients"),
        size: 220,
        cell: ({ row }) => {
          const byId = new Map(ingredients.map((i) => [i.id, i]));
          const names = (row.original.ingredientIds ?? [])
            .map((id) => byId.get(id)?.name)
            .filter(Boolean);
          return <span>{names.join(", ")}</span>;
        },
      },
      { accessorKey: "notes", header: t("menuItems.notes"), size: 200 },
    ];

    if (isAdmin) {
      cols.push({
        id: "actions",
        header: "",
        size: showUber ? 190 : 150,
        cell: ({ row }) => (
          <div className="flex gap-1">
            {showUber && (
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={uberBusy}
                onClick={() => syncToUber([row.original.id])}
                aria-label={`${t("menuItems.uberSyncItem")}: ${row.original.name}`}
                title={t("menuItems.uberSyncItem")}
              >
                <UploadCloud />
              </Button>
            )}
            {showUber && row.original.uberSyncedAt && (
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={uberBusy}
                onClick={() => removeFromUber([row.original.id])}
                aria-label={`${t("menuItems.uberRemoveItem")}: ${row.original.name}`}
                title={t("menuItems.uberRemoveItem")}
              >
                <CloudOff />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => openPicture(row.original)}
              aria-label={t("menuItems.changeImage")}
              title={t("menuItems.changeImage")}
            >
              <ImagePlus />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => openIngredients(row.original)}
              aria-label={t("menuItems.assignIngredients")}
              title={t("menuItems.assignIngredients")}
            >
              <Carrot />
            </Button>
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
  }, [t, isAdmin, ingredients, items, showUber, selectedIds, uberBusy, uberStoreId]);

  const mobileItems = items.filter((item) => {
    const query = mobileSearch.trim().toLocaleLowerCase();
    return !query || [item.name, item.category, item.description, item.price]
      .some((value) => value.toLocaleLowerCase().includes(query));
  });

  return (
    <div className="page">
      <div className="page-header menu-items-page-header flex items-center justify-between">
        <div>
          <h1>{t("menuItems.title")}</h1>
        </div>
        <div className="menu-items-desktop-toolbar ml-auto flex flex-row items-center gap-2" style={{ flexDirection: "row" }}>
          {showUber && (
            <>
              <select
                ref={storeSelectRef}
                aria-label={t("menuItems.uberStore")}
                className="h-8 w-64 rounded-lg border border-input bg-white px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                value={uberStores.some((s) => s.id === uberStoreId) ? uberStoreId : ""}
                onChange={(e) => changeStoreId(e.target.value)}
                disabled={storesState === "loading"}
              >
                <option value="">
                  {storesState === "loading"
                    ? t("menuItems.uberStoresLoading")
                    : uberStores.length === 0
                      ? t("menuItems.uberNoStores")
                      : t("menuItems.uberChooseStore")}
                </option>
                {uberStores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.address ? ` - ${s.address}` : ""}
                  </option>
                ))}
              </select>
              {storesState === "error" && (
                <Button variant="outline" onClick={() => setStoresReload((n) => n + 1)}>
                  {t("menuItems.uberStoresRetry")}
                </Button>
              )}
              <Button
                variant="outline"
                disabled={uberBusy || selectedIds.size === 0}
                onClick={() => syncToUber([...selectedIds])}
              >
                <UploadCloud data-icon="inline-start" />
                {t("menuItems.uberSyncSelected")} ({selectedIds.size})
              </Button>
              <Button
                variant="outline"
                disabled={uberBusy || syncedSelectedIds.length === 0}
                onClick={() => removeFromUber(syncedSelectedIds)}
              >
                <CloudOff data-icon="inline-start" />
                {t("menuItems.uberRemoveSelected")} ({syncedSelectedIds.length})
              </Button>
            </>
          )}
          <Button
            variant="outline"
            size="icon"
            onClick={() => setShowPrintMenu(true)}
            disabled={loading}
            aria-label={t("menuItems.printMenu")}
            title={t("menuItems.printMenu")}
          >
            <Printer />
          </Button>
          {isAdmin && (
            <Button onClick={openCreate}>
              <Plus data-icon="inline-start" />
              {t("menuItems.addItem")}
            </Button>
          )}
        </div>
        <div className="menu-items-mobile-toolbar">
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => setMobileToolbarOpen(true)}
            aria-label={t("menuItems.actions")}
          >
            <Ellipsis />
          </Button>
        </div>
      </div>

      <div aria-live="polite">
        {uberMessage && (
          <p role={uberMessage.ok ? "status" : "alert"} className={`mb-2 text-sm ${uberMessage.ok ? "" : "text-red-600"}`}>
            {uberMessage.text}
          </p>
        )}
      </div>

      <div className="menu-items-desktop-grid">
        <CoralDataGrid
          data={items}
          columns={columns}
          loading={loading}
          height={700}
          defaultPageSize={100}
          defaultSorting={[{ id: "order", desc: false }]}
        />
      </div>

      <section className="menu-items-mobile-list" aria-label={t("menuItems.title")}>
        <Input
          type="search"
          value={mobileSearch}
          onChange={(event) => setMobileSearch(event.target.value)}
          placeholder={t("menuItems.search")}
          aria-label={t("menuItems.search")}
        />
        {loading ? (
          <p className="menu-items-mobile-empty">{t("menuItems.loading")}</p>
        ) : mobileItems.length === 0 ? (
          <p className="menu-items-mobile-empty">{t("menuItems.noItems")}</p>
        ) : (
          <div className="menu-items-mobile-cards">
            {mobileItems.map((item) => {
              const ingredientNames = (item.ingredientIds ?? [])
                .map((id) => ingredients.find((ingredient) => ingredient.id === id)?.name)
                .filter(Boolean);
              const missingIngredients = getUnavailableIngredients(item, ingredients);
              const status = uberStatusOf(item, ingredients);

              return (
                <article key={item.id} className="menu-item-mobile-card">
                  <div className="menu-item-mobile-card-head">
                    <MenuItemImage imageKey={item.imageKey || ""} onPreview={setFullImageUrl} />
                    <div className="menu-item-mobile-title">
                      <div>
                        <h2>{item.name}</h2>
                        {item.englishName && <p className="menu-item-mobile-english-name">{item.englishName}</p>}
                        <p>{item.category || "—"}</p>
                      </div>
                      <span className="menu-item-mobile-price">{item.price}</span>
                    </div>
                    {isAdmin && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setMobileActionsItem(item)}
                        aria-label={`${t("menuItems.actions")}: ${item.name}`}
                      >
                        <Ellipsis />
                      </Button>
                    )}
                  </div>
                  {item.description && <p className="menu-item-mobile-description">{item.description}</p>}
                  {item.englishDescription && <p className="menu-item-mobile-english-description">{item.englishDescription}</p>}
                  <div className="menu-item-mobile-badges">
                    {!item.available ? (
                      <Badge variant="outline">{t("menuItems.availableNo")}</Badge>
                    ) : missingIngredients.length > 0 ? (
                      <Badge variant="outline" title={missingIngredients.map((ingredient) => ingredient.name).join(", ")}>
                        {t("menuItems.missingIngredients")}
                      </Badge>
                    ) : (
                      <Badge variant="default">{t("menuItems.availableYes")}</Badge>
                    )}
                    {showUber && <Badge variant={status === "current" ? "default" : "outline"}>{t(`menuItems.uberStatus_${status}`)}</Badge>}
                  </div>
                  <dl className="menu-item-mobile-details">
                    <div><dt>{t("menuItems.platformPrice")}</dt><dd>{item.platformPrice || formatPlatformPrice(item.price)}</dd></div>
                    <div><dt>{t("menuItems.order")}</dt><dd>{item.order ?? 0}</dd></div>
                    <div className="menu-item-mobile-ingredients"><dt>{t("menuItems.ingredients")}</dt><dd>{ingredientNames.join(", ") || "—"}</dd></div>
                  </dl>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <Dialog open={!!mobileActionsItem} onOpenChange={(open) => !open && setMobileActionsItem(null)}>
        <DialogContent className="menu-item-mobile-actions-dialog">
          <DialogHeader>
            <DialogTitle>{mobileActionsItem?.name}</DialogTitle>
          </DialogHeader>
          {mobileActionsItem && (
            <div className="menu-item-mobile-action-list">
              {showUber && (
                <Button variant="outline" disabled={uberBusy} onClick={() => { setMobileActionsItem(null); syncToUber([mobileActionsItem.id]); }}>
                  <UploadCloud data-icon="inline-start" />
                  {t("menuItems.uberSyncSelected")}
                </Button>
              )}
              {showUber && mobileActionsItem.uberSyncedAt && (
                <Button variant="outline" disabled={uberBusy} onClick={() => { setMobileActionsItem(null); removeFromUber([mobileActionsItem.id]); }}>
                  <CloudOff data-icon="inline-start" />
                  {t("menuItems.uberRemoveItem")}
                </Button>
              )}
              <Button variant="outline" onClick={() => { setMobileActionsItem(null); openPicture(mobileActionsItem); }}>
                <ImagePlus data-icon="inline-start" />
                {t("menuItems.changeImage")}
              </Button>
              <Button variant="outline" onClick={() => { setMobileActionsItem(null); openIngredients(mobileActionsItem); }}>
                <Carrot data-icon="inline-start" />
                {t("menuItems.assignIngredients")}
              </Button>
              <Button variant="outline" onClick={() => { setMobileActionsItem(null); openEdit(mobileActionsItem); }}>
                <Pencil data-icon="inline-start" />
                {t("menuItems.editItem")}
              </Button>
              <Button variant="outline" className="menu-item-mobile-delete" onClick={() => { setMobileActionsItem(null); handleDelete(mobileActionsItem); }}>
                <Trash2 data-icon="inline-start" />
                {t("menuItems.delete")}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={mobileToolbarOpen} onOpenChange={setMobileToolbarOpen}>
        <DialogContent className="menu-item-mobile-actions-dialog">
          <DialogHeader>
            <DialogTitle>{t("menuItems.actions")}</DialogTitle>
          </DialogHeader>
          <div className="menu-item-mobile-action-list">
            {showUber && (
              <>
                <select
                  aria-label={t("menuItems.uberStore")}
                  className="menu-items-mobile-store-select"
                  value={uberStores.some((store) => store.id === uberStoreId) ? uberStoreId : ""}
                  onChange={(event) => changeStoreId(event.target.value)}
                  disabled={storesState === "loading"}
                >
                  <option value="">
                    {storesState === "loading"
                      ? t("menuItems.uberStoresLoading")
                      : uberStores.length === 0
                        ? t("menuItems.uberNoStores")
                        : t("menuItems.uberChooseStore")}
                  </option>
                  {uberStores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}{store.address ? ` - ${store.address}` : ""}
                    </option>
                  ))}
                </select>
                {storesState === "error" && (
                  <Button variant="outline" onClick={() => setStoresReload((count) => count + 1)}>
                    {t("menuItems.uberStoresRetry")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={uberBusy || selectedIds.size === 0}
                  onClick={() => { setMobileToolbarOpen(false); syncToUber([...selectedIds]); }}
                >
                  <UploadCloud data-icon="inline-start" />
                  {t("menuItems.uberSyncSelected")} ({selectedIds.size})
                </Button>
                <Button
                  variant="outline"
                  disabled={uberBusy || syncedSelectedIds.length === 0}
                  onClick={() => { setMobileToolbarOpen(false); removeFromUber(syncedSelectedIds); }}
                >
                  <CloudOff data-icon="inline-start" />
                  {t("menuItems.uberRemoveSelected")} ({syncedSelectedIds.length})
                </Button>
              </>
            )}
            <Button variant="outline" disabled={loading} onClick={() => { setMobileToolbarOpen(false); setShowPrintMenu(true); }}>
              <Printer data-icon="inline-start" />
              {t("menuItems.printMenu")}
            </Button>
            {isAdmin && (
              <Button onClick={() => { setMobileToolbarOpen(false); openCreate(); }}>
                <Plus data-icon="inline-start" />
                {t("menuItems.addItem")}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Loads its own live menu data, so the print never uses this page's possibly stale list. */}
      {showPrintMenu && <PrintableMenu onClose={() => setShowPrintMenu(false)} />}

      {/* Create / Edit Dialog */}
      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingItem ? t("menuItems.editItem") : t("menuItems.addItem")}</DialogTitle>
          </DialogHeader>
          <div className="grid max-h-[70vh] gap-4 overflow-y-auto py-2 pr-1">
            <div className="grid gap-2">
              <Label>{t("menuItems.image")}</Label>
              <div className="flex items-center gap-3">
                {previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewUrl} alt="" className="h-16 w-16 rounded-md object-cover" />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-md bg-[var(--surface-muted)] text-[var(--text-muted)]">
                    <ImageOff size={20} />
                  </div>
                )}
                <Input type="file" accept="image/*" onChange={handleImageChange} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>{t("menuItems.name")}</Label>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t("menuItems.namePlaceholder")} />
              </div>
              <div className="grid gap-2">
                <Label>{t("menuItems.englishName")}</Label>
                <Input value={form.englishName ?? ""} onChange={(e) => setForm({ ...form, englishName: e.target.value })} placeholder={t("menuItems.englishNamePlaceholder")} />
              </div>
            </div>
            <div className="grid gap-2">
              <Label>{t("menuItems.category")}</Label>
              <select
                className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                value={form.categoryId ?? ""}
                onChange={(e) => {
                  const picked = categories.find((c) => c.id === e.target.value);
                  setForm({ ...form, categoryId: picked?.id ?? "", category: picked?.name ?? "" });
                }}
              >
                <option value="">{t("menuItems.noCategory")}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              {!form.categoryId && form.category && (
                <p className="m-0 text-xs text-[var(--text-muted)]">{t("menuItems.categoryNotInList", { name: form.category })}</p>
              )}
            </div>
            <div className="grid gap-2">
              <Label>{t("menuItems.description")}</Label>
              <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t("menuItems.descriptionPlaceholder")} />
            </div>
            <div className="grid gap-2">
              <Label>{t("menuItems.englishDescription")}</Label>
              <Input value={form.englishDescription ?? ""} onChange={(e) => setForm({ ...form, englishDescription: e.target.value })} placeholder={t("menuItems.englishDescriptionPlaceholder")} />
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="grid gap-2">
                <Label>{t("menuItems.price")}</Label>
                <CurrencyInput value={form.price} onChange={(v) => setForm({ ...form, price: v })} placeholder="0" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="platform-price">{t("menuItems.platformPrice")}</Label>
                <Input
                  id="platform-price"
                  readOnly
                  value={formatPlatformPrice(form.price)}
                  aria-describedby="platform-price-hint"
                  className="bg-[var(--surface-muted)]"
                />
              </div>
              <div className="grid gap-2">
                <Label>{t("menuItems.order")}</Label>
                <Input
                  type="number"
                  value={form.order}
                  onChange={(e) => setForm({ ...form, order: e.target.value === "" ? 0 : Number(e.target.value) })}
                  placeholder="0"
                />
              </div>
              <div className="grid gap-2">
                <Label>{t("menuItems.available")}</Label>
                <select
                  className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  value={form.available ? "yes" : "no"}
                  onChange={(e) => setForm({ ...form, available: e.target.value === "yes" })}
                >
                  <option value="yes">{t("menuItems.availableYes")}</option>
                  <option value="no">{t("menuItems.availableNo")}</option>
                </select>
              </div>
              {/* Own full-width row so it can't change the height of the field cells above. */}
              <p id="platform-price-hint" className="col-span-full -mt-2 text-xs text-[var(--text-muted)]">
                {t("menuItems.platformPriceHint", { pct: String(PLATFORM_MARKUP_PERCENT) })}
              </p>
            </div>
            <div className="grid gap-2">
              <Label>{t("menuItems.ingredients")}</Label>
              {ingredients.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">{t("menuItems.noIngredients")}</p>
              ) : (
                <IngredientPicker
                  ingredients={ingredients}
                  selectedIds={form.ingredientIds ?? []}
                  maxHeightClass="max-h-48"
                  onToggle={(id) => {
                    const current = form.ingredientIds ?? [];
                    setForm({
                      ...form,
                      ingredientIds: current.includes(id)
                        ? current.filter((x) => x !== id)
                        : [...current, id],
                    });
                  }}
                />
              )}
            </div>
            <div className="grid gap-2">
              <Label>{t("menuItems.variants")}</Label>
              <p className="text-xs text-[var(--text-muted)]">{t("menuItems.variantsHint")}</p>
              <ModifierGroupsEditor
                groups={form.modifierGroups ?? []}
                onChange={(modifierGroups) => setForm({ ...form, modifierGroups })}
                t={t}
              />
            </div>
            <div className="grid gap-2">
              <Label>{t("menuItems.selection")}</Label>
              <p className="text-xs text-[var(--text-muted)]">{t("menuItems.selectionHint")}</p>
              <SelectionOptionsEditor
                options={form.selectionOptions ?? []}
                onChange={(selectionOptions) => setForm({ ...form, selectionOptions })}
                t={t}
              />
            </div>
            <div className="grid gap-2">
              <Label>{t("menuItems.notes")}</Label>
              <textarea
                className="w-full min-h-[80px] rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 resize-y"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowModal(false)}>{t("menuItems.cancel")}</Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving
                ? (editingItem ? t("menuItems.saving") : t("menuItems.creating"))
                : t("menuItems.save")
              }
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / change picture dialog */}
      <Dialog open={!!pictureItem} onOpenChange={(open) => !open && closePicture()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("menuItems.imageDialogTitle")}
              {pictureItem ? `: ${pictureItem.name}` : ""}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div
              tabIndex={0}
              className="flex min-h-48 items-center justify-center rounded-lg border-2 border-dashed border-input p-2 text-center text-sm text-[var(--text-muted)] outline-none focus-visible:border-ring"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                selectPictureFile(e.dataTransfer.files?.[0]);
              }}
            >
              {picturePreview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={picturePreview} alt="" className="max-h-64 rounded-md object-contain" />
              ) : (
                <span className="flex flex-col items-center gap-2">
                  <ImageOff size={28} />
                  {t("menuItems.pasteZone")}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)]">{t("menuItems.pasteHint")}</p>
            <input
              ref={pictureInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                selectPictureFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button variant="outline" onClick={() => pictureInputRef.current?.click()}>
              <ImagePlus data-icon="inline-start" />
              {t("menuItems.chooseImage")}
            </Button>
            <Button variant="outline" onClick={handlePasteButton}>
              <ClipboardPaste data-icon="inline-start" />
              {t("menuItems.pasteImage")}
            </Button>
            {pictureError && <p role="alert" className="text-sm text-red-600">{pictureError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closePicture}>{t("menuItems.cancel")}</Button>
            <Button onClick={handleSavePicture} disabled={!pictureFile || savingPicture}>
              {savingPicture ? t("menuItems.saving") : t("menuItems.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign ingredients dialog */}
      <Dialog open={!!ingredientItem} onOpenChange={(open) => !open && setIngredientItem(null)}>
        <DialogContent className={isTouch ? "sm:max-w-2xl" : "sm:max-w-lg"}>
          <DialogHeader>
            <DialogTitle>
              {t("menuItems.assignIngredients")}
              {ingredientItem ? `: ${ingredientItem.name}` : ""}
            </DialogTitle>
          </DialogHeader>
          {ingredients.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">{t("menuItems.noIngredients")}</p>
          ) : (
            <IngredientPicker
              ingredients={ingredients}
              selectedIds={selectedIngredientIds}
              onToggle={toggleIngredient}
              searchable
              searchPlaceholder={t("menuItems.searchIngredients")}
              selectedLabel={t("menuItems.selected")}
              maxHeightClass={isTouch ? "max-h-[60vh]" : "max-h-[50vh]"}
            />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setIngredientItem(null)}>{t("menuItems.cancel")}</Button>
            <Button onClick={handleSaveIngredients} disabled={savingIngredients}>
              {savingIngredients ? t("menuItems.saving") : t("menuItems.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Full-size image preview */}
      <Dialog open={!!fullImageUrl} onOpenChange={(open) => !open && setFullImageUrl("")}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("menuItems.image")}</DialogTitle>
          </DialogHeader>
          {fullImageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={fullImageUrl}
              alt=""
              className="max-h-[75vh] w-full rounded-md object-contain"
            />
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}
