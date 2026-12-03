"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize2, MonitorUp, Shuffle, Tablet } from "lucide-react";
import es from "../locales/es.json";
import { fetchMenuItems } from "../lib/dynamodb";
import { parsePrice } from "../lib/orders";
import { Button } from "@/components/ui/button";
import { PRESETS, TabletOrderMock, buildRandomForm, type MockForm } from "./TabletOrderMock";

const tx = es.platformMock;

/** Desktop-only test harness: renders a platform tablet order built from the live menu. */
export function PlatformTicketMockPage() {
  const tabRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<MockForm>(PRESETS.uber);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function generateFromMenu() {
    setBusy(true); setError("");
    try {
      const menu = (await fetchMenuItems()).filter((m) => m.available && parsePrice(m.price) > 0);
      if (!menu.length) throw new Error(tx.noMenuItems);
      setForm(buildRandomForm(menu));
    } catch (e) {
      setError(e instanceof Error ? e.message : tx.generateFailed);
    } finally { setBusy(false); }
  }

  // Load a sample order from the menu when the page opens.
  useEffect(() => { void generateFromMenu(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="flex min-h-[calc(100vh-9rem)] flex-col gap-4">
      <div className="hero-row">
        <div>
          <h1>{tx.title}</h1>
          <p className="subhead">{tx.subtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void generateFromMenu()} disabled={busy}>
            <Shuffle size={16} /> {tx.generate}
          </Button>
          <Button variant="outline" onClick={() => void tabRef.current?.requestFullscreen()}>
            <Tablet size={16} /> {tx.tabletFullscreen}
          </Button>
          <Button onClick={() => void containerRef.current?.requestFullscreen()}>
            <Maximize2 size={16} /> {tx.fullscreen}
          </Button>
        </div>
      </div>
      <div className="rounded-xl border border-input bg-[var(--surface)] p-4 text-sm text-[var(--text-muted)]">
        <div className="flex items-start gap-2"><MonitorUp className="mt-0.5 shrink-0" size={18} /><p>{tx.instructions}</p></div>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div ref={containerRef} className="flex-1 overflow-auto rounded-xl border border-input bg-[var(--background)]">
        <TabletOrderMock form={form} setForm={setForm} tabRef={tabRef} />
      </div>
    </section>
  );
}
