import type { KitchenPrintJob, KitchenPrintJobStatus } from "./kitchenPrintJobs";

/** Pure view logic for the admin print queue: filtering, summary, keyset pagination. No AWS access. */
export const QUEUE_STATUSES: KitchenPrintJobStatus[] = ["pending", "claimed", "printed", "failed", "unknown-outcome", "cancelled"];
/** Shown when no status filter is given: work that has not reached a final result. */
export const DEFAULT_STATUSES: KitchenPrintJobStatus[] = ["pending", "claimed", "unknown-outcome"];
export const DEFAULT_RANGE_MS = 60 * 60 * 1000;
/** A pending job older than this is flagged as needing attention. */
export const PENDING_ATTENTION_MS = 2 * 60 * 1000;
export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 100;

export type QueueFilters = {
  statuses: KitchenPrintJobStatus[]; statusesGiven: boolean;
  from?: string; to?: string; orderId?: string; requester?: string; bridge?: string; attention: boolean;
  limit: number; cursor?: { at: string; id: string };
};
export type QueueRow = {
  id: string; orderId: string; status: KitchenPrintJobStatus; leaseExpired: boolean; needsAttention: boolean;
  createdAt: string; statusChangedAt: string; lastAttemptAt?: string; requestedBy: string; claimedBy?: string;
  claimExpiresAt?: string; attemptCount: number; outcomeDetail?: string; resolution?: string; version: number;
};
export type QueueSummary = {
  pending: { count: number; oldestCreatedAt?: string };
  claimed: { count: number; oldestClaimedAt?: string };
  failed: number; unknownOutcome: number;
  rangeFrom: string; rangeTo: string;
};

const changedAt = (j: KitchenPrintJob) => j.statusChangedAt ?? j.updatedAt;
const isoOrUndefined = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);
const text = (v: string | null) => { const t = v?.trim(); return t ? t.slice(0, 80) : undefined; };

export function encodeCursor(row: { statusChangedAt: string; id: string }): string {
  return Buffer.from(JSON.stringify({ at: row.statusChangedAt, id: row.id })).toString("base64url");
}
/** A forged cursor can only move the page position: location and filters are re-applied server-side. */
function decodeCursor(raw: string): { at: string; id: string } | null {
  try {
    const v = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    return typeof v?.at === "string" && typeof v?.id === "string" && v.at.length <= 40 && v.id.length <= 80 ? { at: v.at, id: v.id } : null;
  } catch { return null; }
}

/** Returns filters, or an error message for the caller to send as a 400. */
export function parseQueueFilters(params: URLSearchParams): QueueFilters | { error: string } {
  const rawStatuses = params.getAll("status").flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean);
  if (rawStatuses.some((s) => !QUEUE_STATUSES.includes(s as KitchenPrintJobStatus))) return { error: "Invalid status" };
  const limitRaw = params.get("limit");
  const limit = limitRaw === null ? DEFAULT_LIMIT : Number(limitRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return { error: `limit must be 1-${MAX_LIMIT}` };
  const from = isoOrUndefined(params.get("from")); const to = isoOrUndefined(params.get("to"));
  if ((params.get("from") && !from) || (params.get("to") && !to)) return { error: "Invalid date range" };
  if (from && to && from > to) return { error: "from must not be after to" };
  const cursorRaw = params.get("cursor"); const cursor = cursorRaw ? decodeCursor(cursorRaw) : undefined;
  if (cursorRaw && !cursor) return { error: "Invalid cursor" };
  return {
    statuses: rawStatuses.length ? (rawStatuses as KitchenPrintJobStatus[]) : DEFAULT_STATUSES, statusesGiven: rawStatuses.length > 0,
    from, to, orderId: text(params.get("orderId")), requester: text(params.get("requester")), bridge: text(params.get("bridge")),
    attention: params.get("attention") === "true", limit, cursor: cursor ?? undefined,
  };
}

export function toRow(job: KitchenPrintJob, now: Date): QueueRow {
  const iso = now.toISOString();
  const leaseExpired = job.status === "claimed" && !!job.claimExpiresAt && job.claimExpiresAt <= iso;
  const stalePending = job.status === "pending" && now.getTime() - Date.parse(job.createdAt) > PENDING_ATTENTION_MS;
  return {
    id: job.id, orderId: job.orderId, status: job.status, leaseExpired,
    needsAttention: job.status === "failed" || job.status === "unknown-outcome" || leaseExpired || stalePending,
    createdAt: job.createdAt, statusChangedAt: changedAt(job), lastAttemptAt: job.lastAttemptAt, requestedBy: job.requestedBy,
    claimedBy: job.claimedBy, claimExpiresAt: job.claimExpiresAt, attemptCount: job.attemptCount,
    outcomeDetail: job.outcomeDetail ?? job.failureReason, resolution: job.resolution, version: job.version ?? 0,
  };
}

const ACTIVE = new Set<KitchenPrintJobStatus>(["pending", "claimed", "unknown-outcome"]);

/**
 * Without an explicit range, unresolved work is always listed (a job stuck for hours must not
 * scroll out of view) and finished work is limited to the previous hour.
 */
function inRange(job: KitchenPrintJob, f: QueueFilters, now: Date): boolean {
  const at = changedAt(job);
  if (f.from || f.to) return (!f.from || at >= f.from) && (!f.to || at <= f.to);
  return ACTIVE.has(job.status) || at >= new Date(now.getTime() - DEFAULT_RANGE_MS).toISOString();
}

export function filterRows(jobs: KitchenPrintJob[], f: QueueFilters, now: Date): QueueRow[] {
  const q = (s?: string) => s?.toLowerCase();
  const order = q(f.orderId); const requester = q(f.requester); const bridge = q(f.bridge);
  return jobs
    .filter((j) => f.statuses.includes(j.status) && inRange(j, f, now))
    .filter((j) => !order || j.orderId.toLowerCase().includes(order))
    .filter((j) => !requester || j.requestedBy.toLowerCase().includes(requester))
    .filter((j) => !bridge || (j.claimedBy ?? "").toLowerCase().includes(bridge))
    .map((j) => toRow(j, now))
    .filter((r) => !f.attention || r.needsAttention)
    .sort((a, b) => b.statusChangedAt.localeCompare(a.statusChangedAt) || b.id.localeCompare(a.id));
}

export function paginate(rows: QueueRow[], f: QueueFilters): { items: QueueRow[]; nextCursor?: string } {
  const after = f.cursor;
  const rest = after ? rows.filter((r) => r.statusChangedAt < after.at || (r.statusChangedAt === after.at && r.id < after.id)) : rows;
  const items = rest.slice(0, f.limit);
  return { items, nextCursor: rest.length > f.limit ? encodeCursor(items[items.length - 1]) : undefined };
}

/** Counts come from the full location set, independent of the table filters and pagination. */
export function summarize(jobs: KitchenPrintJob[], f: QueueFilters, now: Date): QueueSummary {
  const rangeFrom = f.from ?? new Date(now.getTime() - DEFAULT_RANGE_MS).toISOString();
  const rangeTo = f.to ?? now.toISOString();
  const oldest = (xs: (string | undefined)[]) => xs.filter((x): x is string => !!x).sort()[0];
  const pending = jobs.filter((j) => j.status === "pending"); const claimed = jobs.filter((j) => j.status === "claimed");
  const inWindow = (j: KitchenPrintJob) => changedAt(j) >= rangeFrom && changedAt(j) <= rangeTo;
  return {
    pending: { count: pending.length, oldestCreatedAt: oldest(pending.map((j) => j.createdAt)) },
    claimed: { count: claimed.length, oldestClaimedAt: oldest(claimed.map((j) => j.lastAttemptAt ?? changedAt(j))) },
    failed: jobs.filter((j) => j.status === "failed" && inWindow(j)).length,
    unknownOutcome: jobs.filter((j) => j.status === "unknown-outcome" && inWindow(j)).length,
    rangeFrom, rangeTo,
  };
}
