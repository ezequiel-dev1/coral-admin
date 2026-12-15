import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { TABLES } from "./tables";
import { ACTIVE_BACKSTOP_SECONDS, alignAuditRetention, buildAuditEvent, epochSeconds, TERMINAL_RETENTION_SECONDS, type PrintAuditEvent, type PrintAuditType } from "./kitchenPrintAudit";

export type KitchenPrintJobStatus = "pending" | "claimed" | "printed" | "failed" | "unknown-outcome" | "cancelled";
export type KitchenPrintJob = {
  id: string; idempotencyKey: string; clientRequestId: string; orderId: string;
  locationId: string; destination: "kitchen"; status: KitchenPrintJobStatus;
  createdAt: string; updatedAt: string; requestedBy: string; claimedBy?: string;
  claimExpiresAt?: string; failureReason?: string; attemptCount: number;
  // Added for the print queue dashboard. Optional so pre-migration records still type-check.
  statusChangedAt?: string; lastAttemptAt?: string;
  completedAt?: string; failedAt?: string; cancelledAt?: string;
  outcomeDetail?: string; resolution?: string; resolvedBy?: string; resolvedAt?: string;
  /** Epoch seconds (DynamoDB TTL). Only set on terminal jobs; active jobs never expire. */
  expiresAt?: number;
  /** Incremented on every write; operators send it back as an optimistic-concurrency precondition. */
  version?: number;
  /** Last time announcing this job to the bridges failed. Informational; used for dashboard alerts. */
  publishFailedAt?: string;
};
/** How a bridge classifies a failed delivery attempt. */
export type FailureKind = "known-failure" | "ambiguous";

const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-east-1" }), { marshallOptions: { removeUndefinedValues: true } });
const table = TABLES.kitchenPrintJobs;
export const JOB_ID_INDEX = "jobId-index";
export const LOCATION_STATUS_INDEX = "location-status-index";
export const LEASE_MS = 90_000;
/** Initial attempt plus three automatic retries. */
export const MAX_ATTEMPTS = 4;

function dedupeKey(locationId: string, destination: string, requestId: string) {
  return `${locationId}#${destination}#${requestId}`;
}
function conditional(err: unknown) {
  const e = err as { name?: string; CancellationReasons?: { Code?: string }[] };
  if (e?.name === "ConditionalCheckFailedException") return true;
  return e?.name === "TransactionCanceledException" && !!e.CancellationReasons?.some((r) => r?.Code === "ConditionalCheckFailed");
}
const bridgeActor = (id: string): PrintAuditEvent["actor"] => ({ id, name: id, source: "bridge" });

/** Where a failed attempt leads. Ambiguous outcomes never retry; known failures retry until MAX_ATTEMPTS. */
export function failureTransition(attemptCount: number, kind: FailureKind): "pending" | "failed" | "unknown-outcome" {
  if (kind === "ambiguous") return "unknown-outcome";
  return attemptCount >= MAX_ATTEMPTS ? "failed" : "pending";
}
export function isLeaseExpired(job: Pick<KitchenPrintJob, "status" | "claimExpiresAt">, now: string): boolean {
  return job.status === "claimed" && !!job.claimExpiresAt && job.claimExpiresAt <= now;
}

export async function createKitchenPrintJob(input: { orderId: string; locationId: string; clientRequestId: string; requestedBy: string }) {
  const now = new Date().toISOString();
  const idempotencyKey = dedupeKey(input.locationId, "kitchen", input.clientRequestId);
  const job: KitchenPrintJob = {
    id: randomUUID(), idempotencyKey, clientRequestId: input.clientRequestId, orderId: input.orderId,
    locationId: input.locationId, destination: "kitchen", status: "pending", createdAt: now, updatedAt: now,
    statusChangedAt: now, requestedBy: input.requestedBy, attemptCount: 0, version: 0,
  };
  const audit = buildAuditEvent({ jobId: job.id, type: "created", summary: "Print job requested", at: now, actor: { id: input.requestedBy, name: input.requestedBy, source: "web" }, details: { orderId: input.orderId } });
  try {
    await client.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: table, Item: job, ConditionExpression: "attribute_not_exists(idempotencyKey)" } },
      { Put: { TableName: TABLES.auditEvents, Item: audit } },
    ] }));
    return { job, created: true };
  } catch (err) {
    if (!conditional(err)) throw err;
    const existing = await client.send(new GetCommand({ TableName: table, Key: { idempotencyKey } }));
    if (!existing.Item) throw err;
    return { job: existing.Item as KitchenPrintJob, created: false };
  }
}

export async function findJob(id: string): Promise<KitchenPrintJob | null> {
  const result = await client.send(new QueryCommand({ TableName: table, IndexName: JOB_ID_INDEX, KeyConditionExpression: "id = :id", ExpressionAttributeValues: { ":id": id }, Limit: 1 }));
  return (result.Items?.[0] as KitchenPrintJob | undefined) ?? null;
}

export async function listClaimableKitchenJobs(locationId: string): Promise<KitchenPrintJob[]> {
  const now = new Date().toISOString(); let start: Record<string, unknown> | undefined; const jobs: KitchenPrintJob[] = [];
  do {
    const result = await client.send(new QueryCommand({
      TableName: table, IndexName: LOCATION_STATUS_INDEX, KeyConditionExpression: "locationId = :location",
      FilterExpression: "destination = :destination AND (#status = :pending OR (#status = :claimed AND claimExpiresAt <= :now))",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":location": locationId, ":destination": "kitchen", ":pending": "pending", ":claimed": "claimed", ":now": now },
      ExclusiveStartKey: start,
    }));
    jobs.push(...(result.Items ?? []) as KitchenPrintJob[]); start = result.LastEvaluatedKey;
  } while (start);
  return jobs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Records that the event announcing a job could not be published. Best effort, and not a state change (no version bump). */
export async function markPublishFailed(job: Pick<KitchenPrintJob, "idempotencyKey">): Promise<void> {
  try {
    await client.send(new UpdateCommand({ TableName: table, Key: { idempotencyKey: job.idempotencyKey }, ConditionExpression: "attribute_exists(idempotencyKey)", UpdateExpression: "SET publishFailedAt = :now", ExpressionAttributeValues: { ":now": new Date().toISOString() } }));
  } catch (err) { console.error("[kitchen-print] could not record publish failure", { error: err instanceof Error ? err.message : "unknown" }); }
}

/** Every job the location still holds (active plus unexpired terminal). Bounded by the one-hour terminal retention. */
export async function listLocationKitchenJobs(locationId: string): Promise<KitchenPrintJob[]> {
  const nowSeconds = Math.floor(Date.now() / 1000); let start: Record<string, unknown> | undefined; const jobs: KitchenPrintJob[] = [];
  do {
    const result = await client.send(new QueryCommand({
      TableName: table, IndexName: LOCATION_STATUS_INDEX, KeyConditionExpression: "locationId = :location",
      FilterExpression: "destination = :destination", ExpressionAttributeValues: { ":location": locationId, ":destination": "kitchen" },
      ScanIndexForward: false, ExclusiveStartKey: start,
    }));
    jobs.push(...(result.Items ?? []) as KitchenPrintJob[]); start = result.LastEvaluatedKey;
  } while (start);
  // TTL deletion can lag by many hours; expired items must not be shown.
  return jobs.filter((j) => j.expiresAt === undefined || j.expiresAt > nowSeconds);
}

export async function claimKitchenPrintJob(input: { id: string; locationId: string; claimedBy: string }) {
  const job = await findJob(input.id);
  if (!job || job.locationId !== input.locationId || job.destination !== "kitchen") return { kind: "not-found" as const };
  const now = new Date().toISOString(); const expires = new Date(Date.now() + LEASE_MS).toISOString();
  const expired = isLeaseExpired(job, now);

  // The last allowed attempt lost its lease: the printer may have printed, so do not try again.
  if (expired && job.attemptCount >= MAX_ATTEMPTS) {
    try {
      await client.send(new TransactWriteCommand({ TransactItems: [
        { Update: {
          TableName: table, Key: { idempotencyKey: job.idempotencyKey },
          ConditionExpression: "#status = :claimed AND claimExpiresAt <= :now AND attemptCount = :n",
          UpdateExpression: "SET #status = :unknown, statusChangedAt = :now, updatedAt = :now, outcomeDetail = :detail REMOVE claimExpiresAt ADD version :one",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: { ":claimed": "claimed", ":unknown": "unknown-outcome", ":now": now, ":n": job.attemptCount, ":detail": "lease-expired-final-attempt", ":one": 1 },
        } },
        { Put: { TableName: TABLES.auditEvents, Item: buildAuditEvent({ jobId: job.id, type: "unknown-outcome", summary: "Lease expired on the final attempt", at: now, actor: { id: "system", name: "system", source: "system" }, details: { attempts: job.attemptCount } }) } },
      ] }));
      console.error("[kitchen-print] unknown outcome", { jobId: job.id, detail: "lease-expired-final-attempt" });
    } catch (err) { if (!conditional(err)) throw err; }
    return { kind: "unavailable" as const };
  }

  const items: NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]["TransactItems"]> = [{ Update: {
    TableName: table, Key: { idempotencyKey: job.idempotencyKey },
    ConditionExpression: "#status = :pending OR (#status = :claimed AND claimExpiresAt <= :now)",
    UpdateExpression: "SET #status = :claimed, claimedBy = :by, claimExpiresAt = :expires, statusChangedAt = :now, lastAttemptAt = :now, updatedAt = :now ADD attemptCount :one, version :one",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: { ":pending": "pending", ":claimed": "claimed", ":now": now, ":by": input.claimedBy, ":expires": expires, ":one": 1 },
  } }];
  if (expired) items.push({ Put: { TableName: TABLES.auditEvents, Item: buildAuditEvent({ jobId: job.id, type: "lease-expired", summary: "Previous lease expired", at: now, actor: { id: "system", name: "system", source: "system" }, details: { previousBridge: job.claimedBy ?? "unknown" } }) } });
  items.push({ Put: { TableName: TABLES.auditEvents, Item: buildAuditEvent({ jobId: job.id, type: "claimed", summary: `Claimed (attempt ${job.attemptCount + 1})`, at: now, actor: bridgeActor(input.claimedBy), details: { attempt: job.attemptCount + 1 } }) } });
  try {
    await client.send(new TransactWriteCommand({ TransactItems: items }));
    return { kind: "claimed" as const, job: { ...job, status: "claimed" as const, claimedBy: input.claimedBy, claimExpiresAt: expires, attemptCount: job.attemptCount + 1, lastAttemptAt: now, statusChangedAt: now } };
  } catch (err) { if (conditional(err)) return { kind: "unavailable" as const }; throw err; }
}

export type FinishResult = { kind: "not-found" } | { kind: "not-owned" } | { kind: "updated"; status: KitchenPrintJobStatus };

export async function finishKitchenPrintJob(input: { id: string; locationId: string; claimedBy: string; printed: boolean; failureReason?: string; failureKind?: FailureKind }): Promise<FinishResult> {
  const job = await findJob(input.id);
  if (!job || job.locationId !== input.locationId) return { kind: "not-found" };
  const now = new Date().toISOString();
  const reason = input.failureReason ?? "printer-error";
  const target: KitchenPrintJobStatus = input.printed ? "printed" : failureTransition(job.attemptCount, input.failureKind ?? "known-failure");
  const expiresAt = target === "printed" || target === "failed" ? epochSeconds(now) + TERMINAL_RETENTION_SECONDS : undefined;

  const names: Record<string, string> = { "#status": "status" };
  const values: Record<string, unknown> = { ":claimed": "claimed", ":by": input.claimedBy, ":now": now, ":target": target, ":one": 1 };
  let update: string;
  if (target === "printed") {
    update = "SET #status = :target, statusChangedAt = :now, updatedAt = :now, completedAt = :now, expiresAt = :exp REMOVE claimExpiresAt ADD version :one";
  } else if (target === "pending") {
    update = "SET #status = :target, statusChangedAt = :now, updatedAt = :now, failureReason = :reason, outcomeDetail = :reason REMOVE claimedBy, claimExpiresAt ADD version :one";
  } else if (target === "failed") {
    update = "SET #status = :target, statusChangedAt = :now, updatedAt = :now, failedAt = :now, failureReason = :reason, outcomeDetail = :reason, expiresAt = :exp REMOVE claimExpiresAt ADD version :one";
  } else {
    update = "SET #status = :target, statusChangedAt = :now, updatedAt = :now, failureReason = :reason, outcomeDetail = :reason REMOVE claimExpiresAt ADD version :one";
  }
  if (target !== "printed") values[":reason"] = reason;
  if (expiresAt !== undefined) values[":exp"] = expiresAt;

  const auditType = target === "pending" ? "retrying" : target;
  const summary = { printed: "Printer accepted the ticket", pending: `Attempt ${job.attemptCount} failed; will retry`, failed: `Failed after ${job.attemptCount} attempts`, "unknown-outcome": "Printer outcome unknown" }[target as "printed" | "pending" | "failed" | "unknown-outcome"];
  try {
    await client.send(new TransactWriteCommand({ TransactItems: [
      { Update: { TableName: table, Key: { idempotencyKey: job.idempotencyKey }, ConditionExpression: "#status = :claimed AND claimedBy = :by AND claimExpiresAt > :now", UpdateExpression: update, ExpressionAttributeNames: names, ExpressionAttributeValues: values } },
      { Put: { TableName: TABLES.auditEvents, Item: buildAuditEvent({ jobId: job.id, type: auditType, summary, at: now, actor: bridgeActor(input.claimedBy), details: target === "printed" ? { attempts: job.attemptCount } : { attempts: job.attemptCount, code: reason }, expiresAt }) } },
    ] }));
  } catch (err) { if (conditional(err)) return { kind: "not-owned" }; throw err; }

  if (target === "failed") console.error("[kitchen-print] job failed permanently", { jobId: job.id, orderId: job.orderId, attempts: job.attemptCount, code: reason });
  if (target === "unknown-outcome") console.error("[kitchen-print] unknown outcome", { jobId: job.id, orderId: job.orderId, code: reason });
  if (expiresAt !== undefined) await alignAuditRetention(job.id, expiresAt);
  return { kind: "updated", status: target };
}

// ---- Operator actions (dashboard) -------------------------------------------------------------

export type OperatorActor = { id: string; name: string };
export type OperatorResult =
  | { kind: "not-found" }
  | { kind: "conflict"; current: KitchenPrintJob }
  | { kind: "updated"; job: KitchenPrintJob };
type OperatorInput = { id: string; locationId: string; expectedVersion: number; actor: OperatorActor; reason: string };

const isGone = (job: KitchenPrintJob) => job.expiresAt !== undefined && job.expiresAt <= Math.floor(Date.now() / 1000);

/**
 * Shared shape of every operator transition: the job must be in the location, still at the version
 * the operator saw, and in an eligible state. The conditional write re-checks all of that so a
 * bridge or another operator that got there first produces a conflict rather than a lost update.
 */
async function operatorTransition(input: OperatorInput & {
  type: PrintAuditType; summary: string; details?: Record<string, string>;
  eligible: (job: KitchenPrintJob, nowIso: string) => boolean;
  condition: string; update: string; values: Record<string, unknown>;
  /** Epoch seconds for the new terminal state, or undefined when the job becomes active again. */
  expiresAt?: number;
}): Promise<OperatorResult> {
  const job = await findJob(input.id);
  if (!job || job.locationId !== input.locationId || isGone(job)) return { kind: "not-found" };
  const now = new Date().toISOString();
  if ((job.version ?? 0) !== input.expectedVersion || !input.eligible(job, now)) return { kind: "conflict", current: job };
  try {
    await client.send(new TransactWriteCommand({ TransactItems: [
      { Update: {
        TableName: table, Key: { idempotencyKey: job.idempotencyKey },
        ConditionExpression: `(${input.condition}) AND version = :expectedVersion`,
        UpdateExpression: `${input.update} ADD version :one`,
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: { ...input.values, ":now": now, ":by": input.actor.id, ":one": 1, ":expectedVersion": input.expectedVersion },
      } },
      { Put: { TableName: TABLES.auditEvents, Item: buildAuditEvent({
        jobId: job.id, type: input.type, summary: input.summary, at: now,
        actor: { id: input.actor.id, name: input.actor.name, source: "web" },
        details: { reason: input.reason, fromStatus: job.status, ...input.details }, expiresAt: input.expiresAt,
      }) } },
    ] }));
  } catch (err) {
    if (!conditional(err)) throw err;
    const current = await findJob(input.id);
    return current ? { kind: "conflict", current } : { kind: "not-found" };
  }
  // Earlier audit events must live exactly as long as the job: they expire with a terminal job and are kept while it is active.
  await alignAuditRetention(job.id, input.expiresAt ?? epochSeconds(now) + ACTIVE_BACKSTOP_SECONDS);
  const updated = await findJob(input.id);
  return updated ? { kind: "updated", job: updated } : { kind: "not-found" };
}

const RESET_TO_PENDING = "SET #status = :pending, statusChangedAt = :now, updatedAt = :now, attemptCount = :zero, resolution = :resolution, resolvedBy = :by, resolvedAt = :now REMOVE claimedBy, claimExpiresAt, failedAt, expiresAt, failureReason, outcomeDetail";

/** Starts a new delivery cycle (one attempt plus three retries) for a failed job. */
export function retryFailedKitchenPrintJob(input: OperatorInput) {
  return operatorTransition({
    ...input, type: "operator-retry", summary: "Operator retried a failed job",
    eligible: (job) => job.status === "failed",
    condition: "#status = :failed", update: RESET_TO_PENDING,
    values: { ":failed": "failed", ":pending": "pending", ":zero": 0, ":resolution": "retried" },
  });
}

/** Stops a job nobody is printing: pending, or claimed with an expired lease. */
export function cancelKitchenPrintJob(input: OperatorInput) {
  const expiresAt = epochSeconds(new Date().toISOString()) + TERMINAL_RETENTION_SECONDS;
  return operatorTransition({
    ...input, type: "operator-cancel", summary: "Operator cancelled the job", expiresAt,
    eligible: (job, now) => job.status === "pending" || isLeaseExpired(job, now),
    condition: "#status = :pending OR (#status = :claimed AND claimExpiresAt <= :now)",
    update: "SET #status = :cancelled, statusChangedAt = :now, updatedAt = :now, cancelledAt = :now, expiresAt = :exp, resolution = :resolution, resolvedBy = :by, resolvedAt = :now REMOVE claimExpiresAt",
    values: { ":pending": "pending", ":claimed": "claimed", ":cancelled": "cancelled", ":exp": expiresAt, ":resolution": "cancelled" },
  });
}

/** Records the operator's decision on a job whose print outcome the bridge could not determine. */
export function resolveUnknownKitchenPrintJob(input: OperatorInput & { decision: "printed" | "retry" }) {
  const printed = input.decision === "printed";
  const expiresAt = printed ? epochSeconds(new Date().toISOString()) + TERMINAL_RETENTION_SECONDS : undefined;
  return operatorTransition({
    ...input, type: "operator-resolve", summary: printed ? "Operator confirmed the ticket printed" : "Operator marked the job safe to retry", details: { decision: input.decision },
    expiresAt, eligible: (job) => job.status === "unknown-outcome", condition: "#status = :unknown",
    update: printed
      ? "SET #status = :printed, statusChangedAt = :now, updatedAt = :now, completedAt = :now, expiresAt = :exp, resolution = :resolution, resolvedBy = :by, resolvedAt = :now REMOVE claimExpiresAt"
      : RESET_TO_PENDING,
    values: printed
      ? { ":unknown": "unknown-outcome", ":printed": "printed", ":exp": expiresAt, ":resolution": "confirmed-printed" }
      : { ":unknown": "unknown-outcome", ":pending": "pending", ":zero": 0, ":resolution": "safe-to-retry" },
  });
}
