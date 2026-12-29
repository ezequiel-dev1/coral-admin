"use client";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { useAuth } from "../auth/AuthProvider";
import { CoralDataGrid, ColumnDef } from "@/components/ui/data-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Ban, Check, Eye, Pencil, Plus, RotateCcw, X } from "lucide-react";
import {
  createPromotion,
  fetchMenuCategories,
  fetchMenuItems,
  fetchPromotions,
  isPromotionInEffect,
  localDateString,
  updatePromotion,
  type MenuCategory,
  type MenuItem,
  type Promotion,
  type PromotionStatus,
  type PromotionType,
} from "../lib/dynamodb";
const STATUS_KEY: Record<PromotionStatus, string> = {
  active: "promotions.statusActive",
  disabled: "promotions.statusDisabled",
  awaiting_approval: "promotions.statusAwaitingApproval",
  denied: "promotions.statusDenied",
};
const STATUS_VARIANT: Record<PromotionStatus, "default" | "secondary" | "outline" | "destructive"> = {
  active: "default",
  disabled: "outline",
  awaiting_approval: "secondary",
  denied: "destructive",
};
/** An approved promotion outside its dates shows as Not started / Expired instead of Active. */
type DisplayStatus = PromotionStatus | "not_started" | "expired";
function displayStatus(p: Pick<Promotion, "status" | "validFrom" | "validTo">): DisplayStatus {
  if (p.status !== "active") return p.status;
  const now = localDateString();
  return now < p.validFrom ? "not_started" : now > p.validTo ? "expired" : "active";
}
const DISPLAY_KEY: Record<DisplayStatus, string> = { ...STATUS_KEY, not_started: "promotions.statusNotStarted", expired: "promotions.statusExpired" };
const DISPLAY_VARIANT: Record<DisplayStatus, "default" | "secondary" | "outline" | "destructive"> = { ...STATUS_VARIANT, not_started: "secondary", expired: "outline" };
const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 [&>option]:bg-background [&>option]:text-foreground";
type PromotionForm = {
  notes: string;
  type: PromotionType;
  categoryId: string;
  dishId: string;
  validFrom: string;
  validTo: string;
};
const typeName = (type: PromotionType) => (type === "two_for_one" ? "2x1" : type);
/** Promotion names follow the selection, e.g. "2x1 Tacos de Pescado". */
const promotionName = (type: PromotionType, dishName: string) => `${typeName(type)} ${dishName}`.trim();
const today = () => localDateString();
const emptyForm = (): PromotionForm => ({
  notes: "",
  type: "two_for_one",
  categoryId: "",
  dishId: "",
  validFrom: today(),
  validTo: today(),
});
/**
 * Promotions page. Managers and Administrators create and edit promotions; every create or edit sends the promotion
 * to Awaiting Approval. Only an Administrator other than the creator can approve or deny it. An approved promotion
 * is in effect only between validFrom and validTo. These role checks run in the browser only.
 */
export function PromotionsPage() {
  const { t, lang } = useTranslation();
  const { user } = useAuth();
  const actor = user?.name || user?.email || "";
  const isAdmin = user?.groups?.includes("Administrator") ?? false;
  const isOverlord = user?.groups?.includes("Overlord") ?? false;
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [dishes, setDishes] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  /** Which decision the viewer is writing notes for, and the notes typed so far. */
  const [pendingDecision, setPendingDecision] = useState<"approve" | "reject" | null>(null);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [deciding, setDeciding] = useState(false);
  /** Dates being edited in the detail dialog, or null when not editing. */
  const [editingDates, setEditingDates] = useState<{ from: string; to: string } | null>(null);
  const [form, setForm] = useState<PromotionForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const load = async () => {
    setLoading(true);
    try {
      const [p, c, d] = await Promise.all([fetchPromotions(), fetchMenuCategories({ allowCache: false }), fetchMenuItems({ allowCache: false })]);
      setPromotions(p);
      setCategories(c);
      setDishes(d);
    } catch (err) {
      console.error("Failed to load promotions:", err);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, []);
  const selectedDish = dishes.find((d) => d.id === form.dishId);
  const categoryDishes = dishes.filter((d) => d.categoryId === form.categoryId);
  const datesValid = form.validFrom !== "" && form.validTo !== "" && form.validTo >= form.validFrom;
  const canSave = form.categoryId !== "" && form.dishId !== "" && datesValid && !saving;
  const openCreate = () => {
    setForm(emptyForm());
    setError("");
    setShowModal(true);
  };
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      const base = {
        name: promotionName(form.type, selectedDish?.name ?? ""),
        notes: form.notes.trim(),
        type: form.type,
        categoryId: form.categoryId,
        dishId: form.dishId,
        validFrom: form.validFrom,
        validTo: form.validTo,
        updatedBy: actor,
        // Any create or edit needs a fresh approval.
        status: "awaiting_approval" as PromotionStatus,
        approvedBy: "",
        decisionNotes: "",
      };
      await createPromotion({ ...base, createdBy: actor });
      setShowModal(false);
      await load();
    } catch (err) {
      console.error("Failed to save promotion:", err);
      setError(t("promotions.saveError"));
    } finally {
      setSaving(false);
    }
  };
  /** Approve, deny, disable or re-enable. Approving or denying records the Administrator who decided. */
  const setStatus = async (p: Promotion, status: PromotionStatus, notes?: string) => {
    const decision = status === "active" && p.status === "awaiting_approval" || status === "denied";
    const { id, ...rest } = p;
    try {
      await updatePromotion(id, {
        ...rest,
        status,
        updatedBy: actor,
        approvedBy: decision ? actor : p.approvedBy,
        decisionNotes: decision ? (notes ?? "").trim() : p.decisionNotes ?? "",
      });
      await load();
    } catch (err) {
      console.error("Failed to update promotion status:", err);
    }
  };
  /** Administrators (and Overlord) see the decision buttons. Nobody but Overlord can decide on their own promotion. */
  const canSeeDecision = isAdmin || isOverlord;
  const isOwn = (p: Promotion) => p.createdBy === actor;
  /** Dates can change only while the promotion awaits approval, and only by the user who created it. */
  const canEditDates = (p: Promotion) => p.status === "awaiting_approval" && isOwn(p);
  const saveDates = async (p: Promotion) => {
    if (!editingDates || !canEditDates(p) || editingDates.to < editingDates.from || deciding) return;
    setDeciding(true);
    const { id, ...rest } = p;
    try {
      await updatePromotion(id, { ...rest, validFrom: editingDates.from, validTo: editingDates.to, updatedBy: actor });
      setEditingDates(null);
      await load();
    } catch (err) {
      console.error("Failed to update promotion dates:", err);
    } finally {
      setDeciding(false);
    }
  };
  const canDecide = (p: Promotion) => canSeeDecision && (isOverlord || !isOwn(p));
  const closeView = () => {
    setViewingId(null);
    setPendingDecision(null);
    setDecisionNotes("");
    setEditingDates(null);
  };
  const confirmDecision = async (p: Promotion) => {
    if (!pendingDecision || deciding) return;
    if (pendingDecision === "reject" && decisionNotes.trim() === "") return;
    setDeciding(true);
    await setStatus(p, pendingDecision === "approve" ? "active" : "denied", decisionNotes);
    setDeciding(false);
    closeView();
  };
  const viewing = promotions.find((p) => p.id === viewingId) ?? null;
  const typeLabel = (type: PromotionType) => (type === "two_for_one" ? t("promotions.typeTwoForOne") : type);
  const cols = useMemo<ColumnDef<Promotion, unknown>[]>(
    () => [
      {
        id: "actions",
        header: "",
        size: 56,
        enableResizing: false,
        enableSorting: false,
        enableColumnFilter: false,
        cell: ({ row }) => (
          <Button variant="ghost" size="icon-sm" onClick={() => setViewingId(row.original.id)} aria-label={t("promotions.view")} title={t("promotions.view")}>
            <Eye />
          </Button>
        ),
      },
      { accessorKey: "name", header: t("promotions.name"), size: 200 },
      {
        id: "status",
        header: t("promotions.status"),
        size: 170,
        accessorFn: (p) => t(DISPLAY_KEY[displayStatus(p)]),
        cell: ({ row }) => <Badge variant={DISPLAY_VARIANT[displayStatus(row.original)]}>{t(DISPLAY_KEY[displayStatus(row.original)])}</Badge>,
      },
      {
        id: "inEffect",
        header: t("promotions.inEffect"),
        size: 110,
        accessorFn: (p) => (isPromotionInEffect(p) ? t("promotions.yes") : t("promotions.no")),
      },
      { accessorKey: "createdBy", header: t("promotions.createdBy"), size: 150 },
      { accessorKey: "approvedBy", header: t("promotions.approvedBy"), size: 150 },
      { accessorKey: "notes", header: t("promotions.notes"), size: 260 },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, promotions],
  );
  return (
    <div className="page">
      <div className="page-header flex items-center justify-between">
        <div>
          <h1>{t("promotions.title")}</h1>
          <p className="page-subtitle">{t("promotions.subtitle")}</p>
        </div>
        <Button onClick={openCreate}>
          <Plus />
          {t("promotions.add")}
        </Button>
      </div>
      {loading ? <p>{t("promotions.loading")}</p> : <CoralDataGrid data={promotions} columns={cols} storageKey="promotions" />}
      <Dialog open={showModal} onOpenChange={(o) => { if (!saving) setShowModal(o); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("promotions.addTitle")}</DialogTitle>
          </DialogHeader>
          {selectedDish && <p className="m-0 text-base font-semibold">{promotionName(form.type, selectedDish.name)}</p>}
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="promotion-type">{t("promotions.type")}</Label>
                <select id="promotion-type" className={selectClass} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as PromotionType })}>
                  <option value="two_for_one">{t("promotions.typeTwoForOne")}</option>
                </select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="promotion-dates">{t("promotions.validity")}</Label>
                <DateRangePicker
                  id="promotion-dates"
                  lang={lang}
                  from={form.validFrom}
                  to={form.validTo}
                  onChange={({ from, to }) => setForm({ ...form, validFrom: from, validTo: to })}
                />
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="promotion-category">{t("promotions.category")}</Label>
              <select
                id="promotion-category"
                className={selectClass}
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value, dishId: "" })}
              >
                <option value="">{t("promotions.chooseCategory")}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            {form.categoryId && (
              <div className="grid gap-2">
                <Label>{t("promotions.dish")}</Label>
                <p className="m-0 text-xs text-[var(--text-muted)]">{t("promotions.dishesHint")}</p>
                {categoryDishes.length === 0 ? (
                  <p className="m-0 text-sm">{t("promotions.noDishes")}</p>
                ) : (
                  <div className="grid max-h-48 gap-1 overflow-y-auto rounded-lg border border-input p-2">
                    {categoryDishes.map((d) => (
                      <label key={d.id} className="flex items-center gap-2 text-sm">
                        <input type="radio" name="promotion-dish" checked={form.dishId === d.id} onChange={() => setForm({ ...form, dishId: d.id })} />
                        {d.name}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="promotion-notes">{t("promotions.notes")}</Label>
              <textarea
                id="promotion-notes"
                rows={3}
                className="w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </div>
            {error && <p className="m-0 text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setShowModal(false)} disabled={saving}>
                {t("promotions.cancel")}
              </Button>
              <Button type="submit" disabled={!canSave}>
                {t("promotions.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={viewing !== null} onOpenChange={(o) => { if (!o) closeView(); }}>
        <DialogContent className="sm:max-w-lg">
          {viewing && (
            <>
              <DialogHeader>
                <DialogTitle>{viewing.name}</DialogTitle>
              </DialogHeader>
              <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                {[
                  [t("promotions.status"), <Badge key="s" variant={DISPLAY_VARIANT[displayStatus(viewing)]}>{t(DISPLAY_KEY[displayStatus(viewing)])}</Badge>],
                  [t("promotions.inEffect"), isPromotionInEffect(viewing) ? t("promotions.yes") : t("promotions.no")],
                  [t("promotions.type"), typeLabel(viewing.type)],
                  [t("promotions.category"), categories.find((c) => c.id === viewing.categoryId)?.name ?? "-"],
                  [t("promotions.dish"), dishes.find((d) => d.id === viewing.dishId)?.name ?? "-"],
                  [t("promotions.validity"), editingDates && canEditDates(viewing) ? (
                    <DateRangePicker key="dates" id="promotion-edit-dates" lang={lang} from={editingDates.from} to={editingDates.to} onChange={setEditingDates} />
                  ) : viewing.validFrom === viewing.validTo ? viewing.validFrom : `${viewing.validFrom} – ${viewing.validTo}`],
                  [t("promotions.createdBy"), viewing.createdBy || "-"],
                  [t("promotions.updatedBy"), viewing.updatedBy || "-"],
                  [t("promotions.approvedBy"), viewing.approvedBy || "-"],
                  [t("promotions.notes"), viewing.notes || "-"],
                  ...(viewing.approvedBy ? [[t("promotions.decisionNotes"), viewing.decisionNotes || "-"]] : []),
                ].map(([label, value], i) => (
                  <div key={i} className="contents">
                    <dt className="font-medium text-[var(--text-muted)]">{label}</dt>
                    <dd className="m-0 whitespace-pre-wrap">{value}</dd>
                  </div>
                ))}
              </dl>
              {pendingDecision !== null && viewing.status === "awaiting_approval" && (
                <div className="grid gap-2">
                  <Label htmlFor="promotion-decision-notes">
                    {pendingDecision === "reject" ? t("promotions.rejectNotesRequired") : t("promotions.approveNotesOptional")}
                  </Label>
                  <textarea
                    id="promotion-decision-notes"
                    autoFocus
                    rows={3}
                    className="w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
                    value={decisionNotes}
                    onChange={(e) => setDecisionNotes(e.target.value)}
                  />
                </div>
              )}
              <DialogFooter>
                {canEditDates(viewing) && pendingDecision === null && (editingDates ? (
                  <>
                    <Button variant="outline" disabled={deciding} onClick={() => setEditingDates(null)}>{t("promotions.cancel")}</Button>
                    <Button disabled={deciding || editingDates.from === "" || editingDates.to < editingDates.from} onClick={() => saveDates(viewing)}>{t("promotions.save")}</Button>
                  </>
                ) : (
                  <Button variant="outline" onClick={() => setEditingDates({ from: viewing.validFrom, to: viewing.validTo })}>
                    <Pencil />
                    {t("promotions.editDates")}
                  </Button>
                ))}
                {pendingDecision !== null && viewing.status === "awaiting_approval" && (
                  <>
                    <Button variant="outline" disabled={deciding} onClick={() => { setPendingDecision(null); setDecisionNotes(""); }}>
                      {t("promotions.cancel")}
                    </Button>
                    <Button
                      disabled={deciding || (pendingDecision === "reject" && decisionNotes.trim() === "")}
                      onClick={() => confirmDecision(viewing)}
                    >
                      {pendingDecision === "reject" ? t("promotions.reject") : t("promotions.approve")}
                    </Button>
                  </>
                )}
                {viewing.status === "awaiting_approval" && canSeeDecision && pendingDecision === null && (
                  <>
                    <Button variant="outline" disabled={!canDecide(viewing)} title={!canDecide(viewing) ? t("promotions.ownPromotion") : undefined} onClick={() => setPendingDecision("reject")}>
                      <X />
                      {t("promotions.reject")}
                    </Button>
                    <Button disabled={!canDecide(viewing)} title={!canDecide(viewing) ? t("promotions.ownPromotion") : undefined} onClick={() => setPendingDecision("approve")}>
                      <Check />
                      {t("promotions.approve")}
                    </Button>
                  </>
                )}
                {isAdmin && viewing.status === "active" && (
                  <Button variant="outline" onClick={() => setStatus(viewing, "disabled")}>
                    <Ban />
                    {t("promotions.disable")}
                  </Button>
                )}
                {isAdmin && viewing.status === "disabled" && (
                  <Button variant="outline" onClick={() => setStatus(viewing, "active")}>
                    <RotateCcw />
                    {t("promotions.enable")}
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
