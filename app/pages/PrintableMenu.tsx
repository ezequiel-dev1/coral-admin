"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, Printer, RefreshCw, TriangleAlert } from "lucide-react";
import { fetchMenuIngredients, fetchMenuItems, isMenuItemAvailable, MenuItem } from "../lib/dynamodb";

/**
 * Printable menu brochure in the Coral brand style, printed on US Letter landscape, double-sided
 * (flip on short edge) and folded:
 *
 *   bifold  (menu fits 2 panels)  outside: [back | cover]          inside: [1 | 2]
 *   trifold (menu fits 3 panels)  outside: [flap | back | cover]   inside: [1 | 2 | 3]
 *
 * Menu data is fetched live when the view opens and filtered with the same rule as the POS
 * (marked available and every linked ingredient in stock).
 */

/** Sections print in this order. Categories not listed follow, ordered by their items' menu order. */
const CATEGORY_ORDER = ["entradas y sopas", "tostadas", "tacos", "especialidades", "combos", "bebidas"];

/** Sheet = Letter landscape at 96 px/in. Keep in sync with .cm-sheet in globals.css. */
const PANEL_HEIGHT = 816;
type Format = "bifold" | "trifold";
const FORMATS: Record<Format, { panels: number; width: number; fontSize: number }> = {
  bifold: { panels: 2, width: 528, fontSize: 15 },
  trifold: { panels: 3, width: 352, fontSize: 11.5 },
};
/** Layouts tried in order: bifold, then trifold, then trifold with slightly smaller type. */
const ATTEMPTS: { format: Format; scale: number }[] = [
  { format: "bifold", scale: 1 },
  { format: "trifold", scale: 1 },
  { format: "trifold", scale: 0.94 },
  { format: "trifold", scale: 0.88 },
  { format: "trifold", scale: 0.82 },
];
/** Space kept clear above the bottom coral accent, in em of the panel font size. */
const ACCENT_CLEARANCE_EM = 2;

const keyOf = (value: string) =>
  value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLocaleLowerCase("es");

/** Spanish connectors left lowercase when they are typed lowercase ("Taco de Camarón con New York"). */
const SMALL_WORDS = new Set(["de", "del", "con", "al", "y", "a", "en", "la", "las", "los", "el", "o", "para", "sin"]);
/** Capitalizes lowercase words for print; words already capitalized in the menu (e.g. "El De Ley") are kept. */
function titleCase(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((word, i) => (i > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toLocaleUpperCase("es") + word.slice(1)))
    .join(" ");
}

/** "$150.00" -> "$150", "12.5" -> "$12.50". */
function formatPrice(price: string): string {
  const n = Number(String(price ?? "").replace(/[$,\s]/g, ""));
  if (!String(price ?? "").trim() || !Number.isFinite(n)) return String(price ?? "").trim();
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

type Section = { key: string; title: string; items: MenuItem[] };

function buildSections(items: MenuItem[]): Section[] {
  const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
  const groups = new Map<string, Section>();
  for (const item of items) {
    const title = item.category?.trim() || "Otros";
    const key = keyOf(title);
    const group = groups.get(key) ?? { key, title, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const byOrder = (a: MenuItem, b: MenuItem) => (a.order ?? 0) - (b.order ?? 0) || collator.compare(a.name, b.name);
  const sections = [...groups.values()].map((s) => ({ ...s, items: s.items.sort(byOrder) }));
  const rank = (s: Section) => {
    const i = CATEGORY_ORDER.indexOf(s.key);
    return i === -1 ? CATEGORY_ORDER.length : i;
  };
  const firstOrder = (s: Section) => Math.min(...s.items.map((i) => i.order ?? 0));
  return sections.sort((a, b) => rank(a) - rank(b) || firstOrder(a) - firstOrder(b) || collator.compare(a.title, b.title));
}

function SectionBlock({ section }: { section: Section }) {
  return (
    <section className="cm-section">
      <h2 className="cm-section-title">
        <span>{section.title.toLocaleUpperCase("es")}</span>
      </h2>
      <ul className="cm-items">
        {section.items.map((item) => {
          const description = item.description?.trim();
          return (
            <li key={item.id} className={"cm-item" + (description ? " cm-item-featured" : "")}>
              <div className="cm-item-line">
                <span className="cm-item-name">{titleCase(item.name)}</span>
                <span className="cm-leader" aria-hidden />
                <span className="cm-item-price">{formatPrice(item.price)}</span>
              </div>
              {description && <p className="cm-item-desc">{description}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* eslint-disable @next/next/no-img-element */
const Watermark = () => <img src="/coral-sprig-white.png" alt="" aria-hidden className="cm-watermark" />;

function CoverPanel() {
  return (
    <div className="cm-panel cm-panel-cover">
      <Watermark />
      <img src="/coral-logo-vertical-light.png" alt="Coral Reef & Beef" className="cm-cover-logo" />
      <div className="cm-cover-title">MENÚ</div>
    </div>
  );
}

/** Back cover and trifold flap: the coral icon only (branding/CORAL LOGO/Sin Fondo/CORAL-ICONO.png). */
function BrandPanel() {
  return (
    <div className="cm-panel cm-panel-brand">
      <Watermark />
      <img src="/coral-icon.png" alt="Coral Reef & Beef" className="cm-brand-logo" />
    </div>
  );
}

function MenuPanel({ sections }: { sections: Section[] }) {
  return (
    <div className="cm-panel cm-panel-menu">
      <Watermark />
      <img src="/coral-logo-vertical-light.png" alt="Coral Reef & Beef" className="cm-header-logo" />
      {sections.map((s) => (
        <SectionBlock key={s.key} section={s} />
      ))}
      <img src="/coral-icon.png" alt="" aria-hidden className="cm-corner-sprig" />
    </div>
  );
}
/* eslint-enable @next/next/no-img-element */

type Layout = { format: Format; scale: number; pages: string[][]; overflow: boolean };

/**
 * Splits section heights, in order, into at most `panels` consecutive groups so the tallest group
 * is as short as possible. Menus have a handful of sections, so trying every split is cheap.
 */
function balancedPartition(heights: number[], panels: number): { groups: number[][]; maxHeight: number } {
  const n = heights.length;
  const k = Math.min(panels, n);
  let best: { groups: number[][]; maxHeight: number } = { groups: [heights.map((_, i) => i)], maxHeight: Infinity };
  const search = (start: number, left: number, groups: number[][], max: number) => {
    if (max >= best.maxHeight) return;
    if (left === 1) {
      const rest = heights.slice(start).reduce((a, b) => a + b, 0);
      const m = Math.max(max, rest);
      if (m < best.maxHeight) best = { groups: [...groups, Array.from({ length: n - start }, (_, i) => start + i)], maxHeight: m };
      return;
    }
    let sum = 0;
    // Leave at least one section for each remaining group.
    for (let end = start; end <= n - left; end++) {
      sum += heights[end];
      search(end + 1, left - 1, [...groups, Array.from({ length: end - start + 1 }, (_, i) => start + i)], Math.max(max, sum));
    }
  };
  if (n === 0) return { groups: [], maxHeight: 0 };
  search(0, k, [], 0);
  return best;
}

/** Fallback when nothing fits: fill panels top-down; an oversized section gets a panel of its own. */
function greedyPages(blocks: { key: string; height: number }[], budget: number): string[][] {
  const pages: string[][] = [];
  let current: string[] = [];
  let used = 0;
  for (const block of blocks) {
    if (current.length && used + block.height > budget) {
      pages.push(current);
      current = [];
      used = 0;
    }
    current.push(block.key);
    used += block.height;
  }
  if (current.length) pages.push(current);
  return pages;
}

/** Fetches the live menu (no offline cache) filtered with the POS availability rule. */
async function fetchPrintableItems(): Promise<MenuItem[]> {
  const [menuItems, ingredients] = await Promise.all([
    fetchMenuItems({ allowCache: false }),
    fetchMenuIngredients({ allowCache: false }),
  ]);
  return menuItems.filter((item) => isMenuItemAvailable(item, ingredients));
}

const panelStyle = (format: Format, scale: number) =>
  ({ width: FORMATS[format].width, fontSize: FORMATS[format].fontSize * scale }) as const;

/**
 * Measures the sections at each candidate size until one layout fits its panels, then renders
 * the sheets. Mounted with a new key for every data load, so it always starts from bifold.
 */
function BrochureSheets({ sections, onLayout }: { sections: Section[]; onLayout: (layout: Layout) => void }) {
  const sectionByKey = useMemo(() => new Map(sections.map((s) => [s.key, s])), [sections]);
  const measureRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [layout, setLayout] = useState<Layout | null>(null);

  useLayoutEffect(() => {
    const root = measureRef.current;
    if (layout || !root) return;
    const { format, scale } = ATTEMPTS[attempt];
    const measure = () => {
      const panel = getComputedStyle(root);
      const fontSize = parseFloat(panel.fontSize);
      const header = root.querySelector<HTMLElement>(".cm-header-logo");
      const headerHeight = header ? header.getBoundingClientRect().height + parseFloat(getComputedStyle(header).marginBottom) : 0;
      const budget =
        PANEL_HEIGHT - parseFloat(panel.paddingTop) - parseFloat(panel.paddingBottom) - headerHeight - ACCENT_CLEARANCE_EM * fontSize;
      const blocks = [...root.querySelectorAll<HTMLElement>("[data-section]")].map((block) => ({
        key: block.dataset.section!,
        height: block.getBoundingClientRect().height + parseFloat(getComputedStyle(block.firstElementChild as HTMLElement).marginBottom),
      }));
      // Spread the sections evenly over the format's panels (sections are never split).
      const balanced = balancedPartition(blocks.map((b) => b.height), FORMATS[format].panels);
      const fits = balanced.maxHeight <= budget;
      const pages = fits ? balanced.groups.map((g) => g.map((i) => blocks[i].key)) : greedyPages(blocks, budget);
      if (fits || attempt === ATTEMPTS.length - 1) {
        const result = { format, scale, pages, overflow: !fits };
        setLayout(result);
        onLayout(result);
      } else {
        setAttempt((a) => a + 1);
      }
    };
    const logo = root.querySelector<HTMLImageElement>(".cm-header-logo");
    if (logo && !logo.complete) {
      logo.addEventListener("load", measure, { once: true });
      return () => logo.removeEventListener("load", measure);
    }
    measure();
  }, [layout, attempt, onLayout]);

  if (!layout) {
    const measuring = ATTEMPTS[attempt];
    return (
      // Off-screen copy used only to measure section heights for the current attempt.
      <div className="cm-measure" aria-hidden>
        <div className="cm-panel cm-panel-menu" ref={measureRef} style={panelStyle(measuring.format, measuring.scale)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/coral-logo-vertical-light.png" alt="" className="cm-header-logo" />
          {sections.map((s) => (
            <div key={s.key} data-section={s.key}>
              <SectionBlock section={s} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Inside sheets hold the menu panels; extra panels (only when nothing fits) go on another sheet.
  const per = FORMATS[layout.format].panels;
  const insideSheets: string[][][] = [];
  for (let i = 0; i < Math.max(layout.pages.length, per); i += per) {
    insideSheets.push(Array.from({ length: per }, (_, j) => layout.pages[i + j] ?? []));
  }

  return (
    <div className="cm-scroll" style={{ fontSize: FORMATS[layout.format].fontSize * layout.scale }}>
      <div className="cm-sheet-label">Exterior</div>
      <div className={`cm-sheet cm-sheet-${layout.format}`}>
        {layout.format === "trifold" && <BrandPanel />}
        <BrandPanel />
        <CoverPanel />
      </div>
      {insideSheets.map((panels, i) => (
        <div key={i} className="cm-sheet-group">
          <div className="cm-sheet-label">Interior{i > 0 ? ` (hoja extra ${i})` : ""}</div>
          <div className={`cm-sheet cm-sheet-${layout.format}`}>
            {panels.map((keys, j) => (
              <MenuPanel key={j} sections={keys.map((k) => sectionByKey.get(k)).filter((x): x is Section => Boolean(x))} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function PrintableMenu({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  /** Bumped by "Actualizar"; each load remounts the pagination from scratch. */
  const [loadId, setLoadId] = useState(0);
  const [layout, setLayout] = useState<Layout | null>(null);

  useEffect(() => {
    let active = true;
    fetchPrintableItems()
      .then((live) => {
        if (!active) return;
        setItems(live);
        setLoadedAt(new Date());
        setStatus("ready");
      })
      .catch((err) => {
        console.error("Failed to load the live menu for printing:", err);
        if (active) setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [loadId]);

  const reload = () => {
    setStatus("loading");
    setLayout(null);
    setLoadId((n) => n + 1);
  };

  const sections = useMemo(() => buildSections(items), [items]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const overlay = (
    <div className="cm-overlay" role="dialog" aria-modal="true" aria-label="Menú imprimible">
      <div className="pm-toolbar cm-toolbar">
        <button type="button" className="pm-btn pm-btn-primary" onClick={() => window.print()} disabled={status !== "ready" || !layout}>
          <Printer size={16} />
          Imprimir
        </button>
        <button type="button" className="pm-btn" onClick={reload} disabled={status === "loading"}>
          <RefreshCw size={16} />
          Actualizar
        </button>
        <button type="button" className="pm-btn" onClick={onClose} aria-label="Cerrar">
          <X size={16} />
          Cerrar
        </button>
      </div>

      <div className="cm-info">
        {status === "loading" && <p>Cargando el menú en vivo...</p>}
        {status === "error" && <p className="cm-info-error">No se pudo cargar el menú en vivo. Revisa la conexión y presiona Actualizar.</p>}
        {status === "ready" && layout && (
          <p>
            {layout.format === "bifold" ? "Díptico" : "Tríptico"} · {items.length} platillos disponibles
            {loadedAt && ` · datos en vivo de las ${loadedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
            {" · "}Imprime en carta horizontal, a doble cara, volteando por el borde corto.
          </p>
        )}
        {status === "ready" && layout?.overflow && (
          <p className="cm-info-error">
            <TriangleAlert size={14} /> El menú no cabe en un tríptico; los paneles extra se imprimen en otra hoja.
          </p>
        )}
      </div>

      {status === "ready" && <BrochureSheets key={loadId} sections={sections} onLayout={setLayout} />}
    </div>
  );

  return createPortal(overlay, document.body);
}
