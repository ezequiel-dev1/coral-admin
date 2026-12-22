"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, ExternalLink, FileText } from "lucide-react";
import { EmployeeDocument } from "../lib/dynamodb";
import { getObjectUrl } from "../lib/receipts";

/** Slideshow of an employee's documents (images inline, PDFs embedded). */
export function EmployeeDocumentsViewer({ documents: docs, active = true }: { documents: EmployeeDocument[]; active?: boolean }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const doc = docs[Math.min(index, Math.max(docs.length - 1, 0))];

  // Pre-signed URLs expire after 5 minutes, so fetch lazily per slide.
  useEffect(() => {
    if (!active || !doc || urls[doc.key] || failed[doc.key]) return;
    let cancelled = false;
    getObjectUrl(doc.key)
      .then((url) => !cancelled && setUrls((u) => ({ ...u, [doc.key]: url })))
      .catch((err) => {
        console.error("Failed to load document:", err);
        if (!cancelled) setFailed((f) => ({ ...f, [doc.key]: true }));
      });
    return () => {
      cancelled = true;
    };
  }, [active, doc, urls, failed]);

  useEffect(() => {
    if (!active || docs.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowRight") setIndex((i) => (i + 1) % docs.length);
      if (e.key === "ArrowLeft") setIndex((i) => (i - 1 + docs.length) % docs.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, docs.length]);

  const url = doc ? urls[doc.key] : undefined;
  const isImage = !!doc && doc.contentType.startsWith("image/");
  const isPdf = !!doc && doc.contentType === "application/pdf";

  return (
    <div className="grid gap-3">
        {!doc ? (
          <p className="py-10 text-center text-sm text-[var(--text-muted)]">{t("employees.noDocuments")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2" style={{ flexDirection: "row" }}>
              <div className="min-w-0">
                <div className="font-medium">{t(`employees.doc_${doc.type}`)}</div>
                <div className="truncate text-xs text-[var(--text-muted)]">{doc.name}</div>
              </div>
              <div className="flex items-center gap-2" style={{ flexDirection: "row" }}>
                <span className="text-sm text-[var(--text-muted)]">
                  {Math.min(index, docs.length - 1) + 1} / {docs.length}
                </span>
                {url && (
                  <Button variant="outline" size="sm" onClick={() => window.open(url, "_blank", "noopener")}>
                    <ExternalLink data-icon="inline-start" />
                    {t("employees.open")}
                  </Button>
                )}
              </div>
            </div>

            <div className="relative flex h-[50vh] items-center justify-center overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--table-head)]">
              {failed[doc.key] ? (
                <p className="text-sm text-[#E48664]">{t("employees.loadError")}</p>
              ) : !url ? (
                <p className="text-sm text-[var(--text-muted)]">{t("employees.loading")}</p>
              ) : isImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt={doc.name} className="max-h-full max-w-full object-contain" />
              ) : isPdf ? (
                <iframe src={url} title={doc.name} className="h-full w-full border-0 bg-white" />
              ) : (
                <div className="flex flex-col items-center gap-2 text-sm text-[var(--text-muted)]">
                  <FileText size={40} />
                  {t("employees.noPreview")}
                </div>
              )}

              {docs.length > 1 && (
                <>
                  <Button
                    variant="secondary"
                    size="icon"
                    className="absolute left-2 top-1/2 -translate-y-1/2"
                    onClick={() => setIndex((i) => (i - 1 + docs.length) % docs.length)}
                    aria-label={t("employees.prevDoc")}
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    className="absolute right-2 top-1/2 -translate-y-1/2"
                    onClick={() => setIndex((i) => (i + 1) % docs.length)}
                    aria-label={t("employees.nextDoc")}
                  >
                    <ChevronRight />
                  </Button>
                </>
              )}
            </div>

            {docs.length > 1 && (
              <div className="flex shrink-0 flex-wrap justify-center gap-2" style={{ flexDirection: "row" }}>
                {docs.map((d, i) => (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => setIndex(i)}
                    aria-label={t(`employees.doc_${d.type}`)}
                    aria-current={i === index}
                    className={`rounded-full border px-3 py-1 text-xs cursor-pointer ${
                      i === index
                        ? "border-[#3D4F9B] bg-[#3D4F9B] text-white"
                        : "border-[var(--line)] bg-transparent text-[var(--ink)]"
                    }`}
                  >
                    {t(`employees.doc_${d.type}`)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
    </div>
  );
}
