"use client";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "../i18n/LanguageProvider";
import { Employee } from "../lib/dynamodb";
import { getObjectUrl } from "../lib/receipts";
import { renderBadgeBack, renderBadgeFront } from "../lib/badgeRender";
function download(href: string, filename: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.click();
}
/** Front and back of the employee's ID badge, drawn from the saved employee data. */
export function EmployeeBadge({ employee, active }: { employee: Employee; active: boolean }) {
  const { t } = useTranslation();
  const [images, setImages] = useState<{ front: string; back: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const { id, fullName, position, employeeNumber, badgeId, photoKey } = employee;
  const key = [id, fullName, position, employeeNumber, badgeId, photoKey].join("|");
  const [builtFor, setBuiltFor] = useState("");
  useEffect(() => {
    // Draw only once the tab is opened, and again when the saved data changes.
    if (!active || !photoKey || !badgeId || builtFor === key) return;
    let cancelled = false;
    (async () => {
      try {
        const photoUrl = await getObjectUrl(photoKey);
        const data = { fullName, position, employeeNumber: employeeNumber ?? "", badgeId, photoUrl };
        const [front, back] = await Promise.all([renderBadgeFront(data), renderBadgeBack(data)]);
        if (cancelled) return;
        setImages({ front, back });
        setFailed(false);
        setBuiltFor(key);
      } catch (err) {
        console.error("Failed to render badge:", err);
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, key, builtFor, photoKey, badgeId, fullName, position, employeeNumber]);
  const fileBase = `gafete-${employeeNumber || id}`;
  const sides = images
    ? [
        { src: images.front, label: t("employees.badgeFront"), file: `${fileBase}-frente.png` },
        { src: images.back, label: t("employees.badgeBack"), file: `${fileBase}-reverso.png` },
      ]
    : [];
  if (failed) return <p className="text-sm text-[#E48664]">{t("employees.badgeError")}</p>;
  if (!images) return <p className="text-sm text-[var(--text-muted)]">…</p>;
  return (
    <div className="flex flex-wrap items-start justify-center gap-8">
      {sides.map((side) => (
        <figure key={side.file} className="grid justify-items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={side.src} alt={side.label} className="h-[21rem] w-auto rounded-lg shadow-md" />
          <figcaption className="flex items-center gap-2 text-sm">
            {side.label}
            <Button type="button" variant="outline" size="sm" onClick={() => download(side.src, side.file)}>
              <Download data-icon="inline-start" />
              {t("employees.badgeDownload")}
            </Button>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
