"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Site-wide screensaver: after IDLE_MS without user input, covers the page with the Coral
 * brand (blue background, vertical logo). Any mouse movement, tap, key press or scroll dismisses it.
 *
 * The overlay stays mounted (fading out) for a moment after the dismissing tap, so that tap's
 * click lands on the overlay instead of pressing whatever button is underneath.
 */
const IDLE_MS = 60_000;
const FADE_MS = 400;
/** After a manual start, ignore input briefly so the click (or a small mouse move) doesn't dismiss it at once. */
const MANUAL_GRACE_MS = 1000;
/** Window event that starts the screensaver immediately (see `startScreensaver`). */
const START_EVENT = "coral:screensaver-start";
export function startScreensaver() {
  window.dispatchEvent(new Event(START_EVENT));
}
const ACTIVITY_EVENTS = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;

export function Screensaver() {
  const [state, setState] = useState<"hidden" | "shown" | "leaving">("hidden");
  const lastActivity = useRef(0);

  useEffect(() => {
    lastActivity.current = Date.now();
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;
    let ignoreUntil = 0;
    const onStart = () => {
      ignoreUntil = Date.now() + MANUAL_GRACE_MS;
      clearTimeout(leaveTimer);
      setState("shown");
    };
    const onActivity = () => {
      if (Date.now() < ignoreUntil) return;
      lastActivity.current = Date.now();
      setState((current) => {
        if (current !== "shown") return current;
        clearTimeout(leaveTimer);
        leaveTimer = setTimeout(() => setState("hidden"), FADE_MS);
        return "leaving";
      });
    };
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { capture: true, passive: true });
    window.addEventListener(START_EVENT, onStart);
    const check = setInterval(() => {
      if (Date.now() - lastActivity.current >= IDLE_MS) setState((current) => (current === "hidden" ? "shown" : current));
    }, 1000);
    return () => {
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity, { capture: true });
      window.removeEventListener(START_EVENT, onStart);
      clearInterval(check);
      clearTimeout(leaveTimer);
    };
  }, []);

  if (state === "hidden") return null;
  // Read the saved UI language directly: some routes (checkout, self-checkout) render outside the LanguageProvider.
  const hint = window.localStorage.getItem("lang")?.startsWith("es") ? "Toca para continuar" : "Tap to continue";
  return (
    <div
      className={`screensaver ${state === "leaving" ? "screensaver-leaving" : ""}`}
      aria-hidden="true"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="screensaver-glow" />
      <div className="screensaver-logo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/coral-logo-vertical-light.png" alt="" draggable={false} />
        <p>{hint}</p>
      </div>
    </div>
  );
}
