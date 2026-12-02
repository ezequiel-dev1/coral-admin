"use client";

import { useRef, useState } from "react";
import { ExternalLink, Maximize2, MonitorUp, Shuffle, Tablet } from "lucide-react";
import { useTranslation } from "../i18n/LanguageProvider";
import { fetchMenuItems, type MenuItem } from "../lib/dynamodb";
import { parsePrice } from "../lib/orders";
import { Button } from "@/components/ui/button";

const MOCK_URL = "/restaurant-tablet-multi-platform-mock.html";

const STYLES = ["uber", "didi", "rappi"] as const;
const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)];
const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));
const clock = (offsetMin: number, es: boolean) =>
  new Date(Date.now() + offsetMin * 60000).toLocaleTimeString(es ? "es-MX" : "en-US", es ? { hour: "2-digit", minute: "2-digit", hour12: false } : { hour: "numeric", minute: "2-digit" });

/** Builds a mock order (the iframe's JSON shape) from random available menu items. */
function buildRandomOrder(menu: MenuItem[]) {
  const style = pick([...STYLES]);
  const es = style !== "uber";
  const chosen = [...menu].sort(() => Math.random() - 0.5).slice(0, randInt(1, Math.min(4, menu.length)));
  const items = chosen.map((m) => ({
    qty: randInt(1, 3),
    name: (!es && m.englishName) || m.name,
    unit_price: parsePrice(m.price),
    modifiers: [] as string[],
  }));
  const subtotal = items.reduce((sum, i) => sum + i.qty * i.unit_price, 0);
  const round = (n: number) => (style === "rappi" ? Math.round(n) : Math.round(n * 100) / 100);
  return {
    platform_style: style,
    restaurant: "Coral",
    order_number: style === "uber" ? `${randInt(0, 9)}7F${randInt(0, 9)}` : String(randInt(10000, 999999)),
    order_type: pick(["delivery", "pickup"]),
    customer: pick(es ? ["Luis M.", "Fernanda S.", "Diego H.", "Camila O.", "Sofía V."] : ["Alex R.", "Priya S.", "Jordan T.", "Emma B."]),
    status: pick(["new", "prep", "ready"]),
    placed_at: clock(-randInt(0, 9), es),
    pickup_eta: clock(20, es),
    courier: pick(["Daniel K.", "Hannah P.", "Marcus V.", "Ines O."]),
    prep_minutes: randInt(5, 25),
    items,
    special_instructions: pick(es ? ["", "Incluir servilletas.", "Empacar salsas por separado."] : ["", "Extra napkins please.", "Pack sauces separately."]),
    allergy: "",
    tax: round(subtotal * 0.16),
    promo_discount: 0,
    currency: "$",
  };
}

/** Desktop-only test harness. The iframe deliberately has no app permissions. */
export function PlatformTicketMockPage() {
  const { t } = useTranslation();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function generateFromMenu() {
    setBusy(true); setError("");
    try {
      const menu = (await fetchMenuItems()).filter((m) => m.available && parsePrice(m.price) > 0);
      if (!menu.length) throw new Error(t("platformMock.noMenuItems"));
      frameRef.current?.contentWindow?.postMessage(buildRandomOrder(menu), window.location.origin);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("platformMock.generateFailed"));
    } finally { setBusy(false); }
  }

  function tabletFullscreen() {
    void frameRef.current?.contentDocument?.getElementById("tab")?.requestFullscreen();
  }

  return (
    <section className="flex min-h-[calc(100vh-9rem)] flex-col gap-4">
      <div className="hero-row">
        <div>
          <h1>{t("platformMock.title")}</h1>
          <p className="subhead">{t("platformMock.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void generateFromMenu()} disabled={busy}>
            <Shuffle size={16} /> {t("platformMock.generate")}
          </Button>
          <Button variant="outline" onClick={() => window.open(MOCK_URL, "platform-ticket-mock", "noopener,noreferrer")}>
            <ExternalLink size={16} /> {t("platformMock.openWindow")}
          </Button>
          <Button variant="outline" onClick={tabletFullscreen}>
            <Tablet size={16} /> {t("platformMock.tabletFullscreen")}
          </Button>
          <Button onClick={() => document.getElementById("platform-ticket-mock")?.requestFullscreen()}>
            <Maximize2 size={16} /> {t("platformMock.fullscreen")}
          </Button>
        </div>
      </div>
      <div className="rounded-xl border border-input bg-[var(--surface)] p-4 text-sm text-[var(--text-muted)]">
        <div className="flex items-start gap-2"><MonitorUp className="mt-0.5 shrink-0" size={18} /><p>{t("platformMock.instructions")}</p></div>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div id="platform-ticket-mock" className="min-h-[720px] flex-1 overflow-hidden rounded-xl border border-input bg-white">
        <iframe ref={frameRef} allowFullScreen onLoad={() => void generateFromMenu()} title={t("platformMock.frameTitle")} src={MOCK_URL} className="h-[calc(100vh-17rem)] min-h-[720px] w-full border-0" />
      </div>
    </section>
  );
}
