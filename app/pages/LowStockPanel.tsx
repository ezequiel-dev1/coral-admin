"use client";

import { useMemo } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import type { MenuIngredient } from "../lib/dynamodb";
import { formatQuantity } from "../lib/units";
import { buildLowStockLists } from "../lib/lowStock";
import { Badge } from "@/components/ui/badge";

/** Low stock and incomplete setup lists. Alerts never change manual availability. */
export function LowStockPanel({ items, loading = false }: { items: MenuIngredient[]; loading?: boolean }) {
  const { t, lang } = useTranslation();
  const { low, incomplete } = useMemo(() => buildLowStockLists(items), [items]);
  const qty = (q?: MenuIngredient["stock"]) => (q ? formatQuantity(q, lang) : t("menuIngredients.notConfigured"));

  return (
    <section
      className="low-stock-panel mb-4 rounded-lg border border-border bg-card p-4"
      aria-label={t("menuIngredients.lowStock.title")}
    >
      <h2 className="flex flex-wrap items-center gap-2 text-lg">
        {t("menuIngredients.lowStock.title")}
        {!loading && low.length > 0 && <Badge variant="destructive">{low.length}</Badge>}
      </h2>
      {loading ? (
        <p className="text-sm text-muted-foreground">{t("menuIngredients.loading")}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            {low.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("menuIngredients.lowStock.none")}</p>
            ) : (
              <ul className="grid gap-1 text-sm">
                {low.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <strong className="break-words">{i.name}</strong>
                    <span className="text-muted-foreground">
                      {t("menuIngredients.lowStock.line", { stock: qty(i.stock), minimum: qty(i.minimum) })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="mb-1 text-sm font-semibold">{t("menuIngredients.lowStock.incompleteTitle")}</h3>
            {incomplete.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("menuIngredients.lowStock.incompleteNone")}</p>
            ) : (
              <ul className="grid gap-1 text-sm">
                {incomplete.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <strong className="break-words">{i.name}</strong>
                    <span className="text-muted-foreground">
                      {i.stock ? t("menuIngredients.lowStock.unitsMismatch") : t("menuIngredients.lowStock.stockMissing")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
