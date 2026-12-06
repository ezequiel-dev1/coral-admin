"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useState } from "react";
import { ClipboardPaste, ImagePlus, Plus, Trash2, X } from "lucide-react";
import { uploadMenuItemImage } from "../lib/receipts";
import { MenuItemThumb } from "./MenuItemThumb";
import type { SelectionOption } from "../lib/dynamodb";

type T = (key: string, vars?: Record<string, string>) => string;

function uid(): string {
  return `s-${Math.random().toString(36).slice(2, 8)}`;
}

/** Drop blank rows so empty names never reach the database. */
export function cleanSelectionOptions(options: SelectionOption[]): SelectionOption[] {
  return options
    .map(({ imageKey, ...o }) => ({ ...o, name: o.name.trim(), available: o.available !== false, ...(imageKey ? { imageKey } : {}) }))
    .filter((o) => o.name);
}

/**
 * Edits the list of mutually exclusive choices for a dish (for example the soda
 * flavors Coke, Sprite, Coke Zero). Each choice can be marked unavailable.
 */
export function SelectionOptionsEditor({
  options,
  onChange,
  t,
}: {
  options: SelectionOption[];
  onChange: (options: SelectionOption[]) => void;
  t: T;
}) {
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function pickPhoto(id: string, file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError(t("menuItems.invalidImage"));
      return;
    }
    setError("");
    setUploading(id);
    try {
      const imageKey = await uploadMenuItemImage(file);
      patch(id, { imageKey });
    } catch (err) {
      console.error("Failed to upload image:", err);
      setError(t("menuItems.selectionPhotoFailed"));
    } finally {
      setUploading(null);
    }
  }
  /** Wrap a pasted blob in a File so it goes through the same upload path as a chosen file. */
  function blobToFile(blob: Blob): File {
    const ext = blob.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
    return new File([blob], `pasted.${ext}`, { type: blob.type });
  }
  /** Paste via Ctrl/Cmd+V while the photo box is focused. */
  function handlePaste(id: string, e: React.ClipboardEvent) {
    const file = Array.from(e.clipboardData.items)
      .find((i) => i.kind === "file" && i.type.startsWith("image/"))
      ?.getAsFile();
    if (!file) return;
    e.preventDefault();
    void pickPhoto(id, blobToFile(file));
  }
  /** Paste via the button, reading the system clipboard. */
  async function pasteFromClipboard(id: string) {
    setError("");
    try {
      for (const clip of await navigator.clipboard.read()) {
        const type = clip.types.find((tp) => tp.startsWith("image/"));
        if (type) {
          await pickPhoto(id, blobToFile(await clip.getType(type)));
          return;
        }
      }
      setError(t("menuItems.noClipboardImage"));
    } catch {
      setError(t("menuItems.noClipboardImage"));
    }
  }
  function patch(id: string, change: Partial<SelectionOption>) {
    onChange(options.map((o) => (o.id === id ? { ...o, ...change } : o)));
  }
  return (
    <div className="grid gap-2">
      {options.length === 0 && (
        <p className="text-sm text-[var(--text-muted)]">{t("menuItems.noSelections")}</p>
      )}
      {options.map((o) => (
        <div key={o.id} className="flex items-center gap-2">
          <label
            className="relative block w-14 shrink-0 cursor-pointer rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            tabIndex={0}
            onPaste={(e) => handlePaste(o.id, e)}
            title={t("menuItems.selectionPhoto")}
            aria-label={t("menuItems.selectionPhoto")}
          >
            {o.imageKey ? (
              <MenuItemThumb imageKey={o.imageKey} />
            ) : (
              <div className="flex aspect-[4/3] w-full items-center justify-center rounded-lg border border-dashed border-input text-[var(--text-muted)]">
                <ImagePlus size={16} aria-hidden="true" />
              </div>
            )}
            {uploading === o.id && (
              <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-background/70 text-xs">…</span>
            )}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => {
                void pickPhoto(o.id, e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("menuItems.pasteImage")}
            title={t("menuItems.pasteImage")}
            onClick={() => void pasteFromClipboard(o.id)}
          >
            <ClipboardPaste size={14} />
          </Button>
          {o.imageKey && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("menuItems.removeSelectionPhoto")}
              onClick={() => patch(o.id, { imageKey: undefined })}
            >
              <X size={14} />
            </Button>
          )}
          <Input
            value={o.name}
            placeholder={t("menuItems.selectionNamePlaceholder")}
            aria-label={t("menuItems.selectionName")}
            onChange={(e) => patch(o.id, { name: e.target.value })}
          />
          <label className="flex shrink-0 items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={o.available}
              onChange={(e) => patch(o.id, { available: e.target.checked })}
            />
            {t("menuItems.selectionAvailable")}
          </label>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("menuItems.removeSelection")}
            onClick={() => onChange(options.filter((x) => x.id !== o.id))}
          >
            <Trash2 size={14} />
          </Button>
        </div>
      ))}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button
        variant="outline"
        size="sm"
        className="w-fit"
        onClick={() => onChange([...options, { id: uid(), name: "", available: true }])}
      >
        <Plus size={14} /> {t("menuItems.addSelection")}
      </Button>
    </div>
  );
}
