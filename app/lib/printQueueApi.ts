import { authedFetch } from "./apiFetch";
import type { QueueRow, QueueSummary } from "./kitchenPrintQueueView";
import type { PrintAuditEvent } from "./kitchenPrintAudit";
import type { PrinterHealthState } from "./kitchenPrinterStatus";
import type { PrintAlert } from "./kitchenPrintAlerts";

export type { QueueRow, QueueSummary, PrintAlert };
export type QueueResponse = { now: string; summary: QueueSummary; items: QueueRow[]; nextCursor?: string };
export type PrinterStatusView =
  | { health: "offline"; reason: "no-heartbeat" }
  | { health: PrinterHealthState; bridgeState: string; printerState: string; printerName?: string; errorCode?: string; bridgeId: string; lastHeartbeatAt: string; lastSuccessfulPrintAt?: string; ageSeconds: number };
export type JobDetail = {
  job: QueueRow & { resolvedBy?: string; resolvedAt?: string; completedAt?: string; failedAt?: string; cancelledAt?: string; destination: string };
  events: Pick<PrintAuditEvent, "eventId" | "occurredAt" | "eventType" | "summary" | "actor" | "details">[];
};
export type QueueQuery = { statuses: string[]; orderId: string; requester: string; bridge: string; from?: string; to?: string; attention: boolean; cursor?: string };

/** `detail` is the server's own description of an unexpected failure, when it sent one. */
export class PrintQueueError extends Error {
  constructor(public status: number, public detail?: string) { super(`Print queue request failed (${status})`); }
}
async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await authedFetch(url, { cache: "no-store", signal });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { detail?: unknown; error?: unknown };
    throw new PrintQueueError(res.status, typeof body.detail === "string" ? body.detail : typeof body.error === "string" ? body.error : undefined);
  }
  return res.json() as Promise<T>;
}
export function queueUrl(q: QueueQuery): string {
  const p = new URLSearchParams();
  if (q.statuses.length) p.set("status", q.statuses.join(","));
  for (const [k, v] of [["orderId", q.orderId], ["requester", q.requester], ["bridge", q.bridge], ["from", q.from], ["to", q.to], ["cursor", q.cursor]] as const) {
    if (v?.trim()) p.set(k, v.trim());
  }
  if (q.attention) p.set("attention", "true");
  p.set("limit", "25");
  return `/api/admin/v1/print-queue?${p}`;
}
export const fetchQueue = (q: QueueQuery, signal?: AbortSignal) => getJson<QueueResponse>(queueUrl(q), signal);
export const fetchPrinterStatus = (signal?: AbortSignal) => getJson<{ status: PrinterStatusView }>("/api/admin/v1/print-queue/printer-status", signal).then((r) => r.status);
export const fetchJobDetail = (id: string, signal?: AbortSignal) => getJson<JobDetail>(`/api/admin/v1/print-queue/${encodeURIComponent(id)}`, signal);

export type ActionKind = "retry" | "cancel" | "resolve";
export type ActionPayload = { reason: string; expectedVersion: number; decision?: "printed" | "retry"; acknowledgeDuplicateRisk?: boolean };

/** `current` is the job's state on the server when the action lost a race (HTTP 409). */
export class ActionError extends Error {
  constructor(public status: number, public current?: QueueRow, public detail?: string) { super(`Print queue action failed (${status})`); }
}

/** Which actions the dashboard offers for a row. The server re-checks every precondition. */
export function availableActions(row: Pick<QueueRow, "status" | "leaseExpired">): ActionKind[] {
  if (row.status === "failed") return ["retry"];
  if (row.status === "unknown-outcome") return ["resolve"];
  if (row.status === "pending" || (row.status === "claimed" && row.leaseExpired)) return ["cancel"];
  return [];
}

export async function postAction(id: string, kind: ActionKind, payload: ActionPayload): Promise<QueueRow> {
  const res = await authedFetch(`/api/admin/v1/print-queue/${encodeURIComponent(id)}/${kind}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  if (res.ok) return ((await res.json()) as { job: QueueRow }).job;
  const body = (await res.json().catch(() => ({}))) as { current?: QueueRow; detail?: string };
  throw new ActionError(res.status, body.current, body.detail);
}

export const fetchPrintAlerts = (signal?: AbortSignal) => getJson<{ alerts: PrintAlert[] }>("/api/admin/v1/print-queue/alerts", signal).then((r) => r.alerts);
