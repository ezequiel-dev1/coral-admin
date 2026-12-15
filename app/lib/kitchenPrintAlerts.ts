import type { KitchenPrintJob } from "./kitchenPrintJobs";
import { PENDING_ATTENTION_MS } from "./kitchenPrintQueueView";

/**
 * Operational alerts for the dashboard notifications. They are derived from the current queue on
 * every request, so an alert disappears by itself once its condition clears. Nothing is stored.
 */
export type PrintAlertKind = "aged-pending" | "expired-claim" | "recurring-failures" | "no-bridge" | "publish-errors";
export type PrintAlert = {
  kind: PrintAlertKind;
  /** Changes when the condition starts again, so a dismissed alert comes back only for a new incident. */
  key: string;
  count: number;
  /** Earliest timestamp that makes the alert true (for example the oldest waiting job's creation time). */
  since: string;
};
export type BridgeView = { health: "ready" | "reconnecting" | "error" | "paused" | "offline"; ageSeconds?: number } | null;

export const EXPIRED_CLAIM_MS = 5 * 60 * 1000;
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const FAILURE_THRESHOLD = 3;
/** The server marks the bridge offline after 90 s; alert only once it has been silent this long. */
export const BRIDGE_SILENT_SECONDS = 180;
export const PUBLISH_WINDOW_MS = 5 * 60 * 1000;
export const PUBLISH_THRESHOLD = 5;

const changedAt = (j: KitchenPrintJob) => j.statusChangedAt ?? j.updatedAt;
const earliest = (xs: string[]) => [...xs].sort()[0];
const alert = (kind: PrintAlertKind, times: string[]): PrintAlert => ({ kind, key: `${kind}:${earliest(times)}`, count: times.length, since: earliest(times) });

/** True when jobs waiting would not be picked up: no bridge, a silent one, or one reporting error/paused. */
export function bridgeUnavailable(bridge: BridgeView): boolean {
  if (!bridge) return true;
  if (bridge.health === "error" || bridge.health === "paused") return true;
  return bridge.health === "offline" && (bridge.ageSeconds ?? Infinity) >= BRIDGE_SILENT_SECONDS;
}

export function deriveAlerts(jobs: KitchenPrintJob[], bridge: BridgeView, now: Date): PrintAlert[] {
  const t = now.getTime(); const iso = now.toISOString();
  const ago = (ms: number) => new Date(t - ms).toISOString();
  const alerts: PrintAlert[] = [];

  const aged = jobs.filter((j) => j.status === "pending" && j.createdAt <= ago(PENDING_ATTENTION_MS)).map((j) => j.createdAt);
  if (aged.length) alerts.push(alert("aged-pending", aged));

  // Idle printers are expected outside service hours, so a missing bridge only matters while work is waiting.
  if (aged.length && bridgeUnavailable(bridge)) alerts.push(alert("no-bridge", aged));

  const expired = jobs.filter((j) => j.status === "claimed" && j.claimExpiresAt && j.claimExpiresAt <= ago(EXPIRED_CLAIM_MS)).map((j) => j.claimExpiresAt!);
  if (expired.length) alerts.push(alert("expired-claim", expired));

  const failures = jobs.filter((j) => (j.status === "failed" || j.status === "unknown-outcome") && changedAt(j) >= ago(FAILURE_WINDOW_MS) && changedAt(j) <= iso).map(changedAt);
  if (failures.length >= FAILURE_THRESHOLD) alerts.push(alert("recurring-failures", failures));

  const publish = jobs.filter((j) => j.publishFailedAt && j.publishFailedAt >= ago(PUBLISH_WINDOW_MS)).map((j) => j.publishFailedAt!);
  if (publish.length >= PUBLISH_THRESHOLD) alerts.push(alert("publish-errors", publish));

  return alerts;
}
