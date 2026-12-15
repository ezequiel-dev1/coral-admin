import { beforeEach, describe, expect, it, vi } from "vitest";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@aws-sdk/lib-dynamodb", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aws-sdk/lib-dynamodb")>();
  return { ...actual, DynamoDBDocumentClient: { from: () => ({ send }) } };
});

import { cancelKitchenPrintJob, resolveUnknownKitchenPrintJob, retryFailedKitchenPrintJob, type KitchenPrintJob } from "./kitchenPrintJobs";

const job = (over: Partial<KitchenPrintJob> = {}): KitchenPrintJob => ({
  id: "job-1", idempotencyKey: "default#kitchen#req", clientRequestId: "req", orderId: "order-1", locationId: "default",
  destination: "kitchen", status: "failed", createdAt: "2026-01-01T10:00:00.000Z", updatedAt: "2026-01-01T10:00:00.000Z",
  requestedBy: "pos", attemptCount: 4, version: 7, ...over,
});
const input = { id: "job-1", locationId: "default", actor: { id: "u1", name: "Ana" }, reason: "printer was jammed", expectedVersion: 7 };
const conflictError = () => Object.assign(new Error("cancelled"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "ConditionalCheckFailed" }] });
const found = (j: KitchenPrintJob | null) => send.mockResolvedValueOnce({ Items: j ? [j] : [] });
/** Every index query returns the job; transactions and other writes succeed. */
const serve = (j: KitchenPrintJob) => send.mockImplementation(async (cmd: { input: { IndexName?: string } }) => (cmd.input.IndexName ? { Items: [j] } : {}));
const transaction = () => send.mock.calls.map((c) => c[0].input).find((i) => i.TransactItems)?.TransactItems;

beforeEach(() => { send.mockReset(); });

describe("retryFailedKitchenPrintJob", () => {
  it("returns a failed job to pending with a fresh attempt count and no expiry", async () => {
    found(job()); send.mockResolvedValueOnce({}); send.mockResolvedValueOnce({ Items: [] }); found(job({ status: "pending", attemptCount: 0, version: 8 }));
    const result = await retryFailedKitchenPrintJob(input);
    expect(result).toMatchObject({ kind: "updated", job: { status: "pending", version: 8 } });
    const [update, audit] = transaction();
    expect(update.Update.UpdateExpression).toContain("REMOVE claimedBy, claimExpiresAt, failedAt, expiresAt");
    expect(update.Update.ConditionExpression).toContain("version = :expectedVersion");
    expect(update.Update.ExpressionAttributeValues[":expectedVersion"]).toBe(7);
    expect(audit.Put.Item).toMatchObject({ eventType: "operator-retry", actor: { id: "u1", name: "Ana", source: "web" }, details: { reason: "printer was jammed", fromStatus: "failed" } });
  });
  it.each(["pending", "claimed", "printed", "unknown-outcome", "cancelled"] as const)("conflicts without writing when the job is %s", async (status) => {
    found(job({ status }));
    expect(await retryFailedKitchenPrintJob(input)).toMatchObject({ kind: "conflict" });
    expect(transaction()).toBeUndefined();
  });
  it("conflicts when the job changed since the dashboard loaded it", async () => {
    found(job({ version: 8 }));
    expect(await retryFailedKitchenPrintJob(input)).toMatchObject({ kind: "conflict", current: { version: 8 } });
    expect(transaction()).toBeUndefined();
  });
  it("reports a conflict with current state when the write loses a race", async () => {
    found(job()); send.mockRejectedValueOnce(conflictError()); found(job({ status: "claimed", version: 8 }));
    expect(await retryFailedKitchenPrintJob(input)).toMatchObject({ kind: "conflict", current: { status: "claimed" } });
  });
  it("hides jobs from other locations and jobs past their retention", async () => {
    found(job({ locationId: "other" }));
    expect(await retryFailedKitchenPrintJob(input)).toEqual({ kind: "not-found" });
    found(job({ expiresAt: 1 }));
    expect(await retryFailedKitchenPrintJob(input)).toEqual({ kind: "not-found" });
  });
});

describe("cancelKitchenPrintJob", () => {
  const cancel = (j: KitchenPrintJob) => { serve(j); return cancelKitchenPrintJob(input); };
  it("cancels a pending job and starts the one-hour retention", async () => {
    const result = await cancel(job({ status: "pending", attemptCount: 0 }));
    expect(result.kind).toBe("updated");
    const values = transaction()[0].Update.ExpressionAttributeValues;
    expect(values[":exp"]).toBeGreaterThan(Math.floor(Date.now() / 1000) + 3500);
    expect(values[":cancelled"]).toBe("cancelled");
  });
  it("cancels a claim whose lease has expired", async () => {
    expect((await cancel(job({ status: "claimed", claimedBy: "b", claimExpiresAt: "2020-01-01T00:00:00.000Z" }))).kind).toBe("updated");
  });
  it("refuses a claim that is still leased", async () => {
    expect((await cancel(job({ status: "claimed", claimedBy: "b", claimExpiresAt: "2999-01-01T00:00:00.000Z" }))).kind).toBe("conflict");
    expect(transaction()).toBeUndefined();
  });
  it.each(["printed", "failed", "unknown-outcome"] as const)("refuses a %s job", async (status) => {
    expect((await cancel(job({ status }))).kind).toBe("conflict");
  });
});

describe("resolveUnknownKitchenPrintJob", () => {
  const resolve = (decision: "printed" | "retry", j = job({ status: "unknown-outcome" })) => { serve(j); return resolveUnknownKitchenPrintJob({ ...input, decision }); };
  it("confirms printed as terminal with an expiry", async () => {
    expect((await resolve("printed")).kind).toBe("updated");
    const [update, audit] = transaction();
    expect(update.Update.ExpressionAttributeValues[":printed"]).toBe("printed");
    expect(update.Update.ExpressionAttributeValues[":resolution"]).toBe("confirmed-printed");
    expect(audit.Put.Item.details).toMatchObject({ decision: "printed" });
  });
  it("marks safe-to-retry as pending with no expiry", async () => {
    expect((await resolve("retry")).kind).toBe("updated");
    const update = transaction()[0].Update;
    expect(update.ExpressionAttributeValues[":pending"]).toBe("pending");
    expect(update.ExpressionAttributeValues[":exp"]).toBeUndefined();
    expect(update.ExpressionAttributeValues[":resolution"]).toBe("safe-to-retry");
  });
  it("refuses any other state", async () => {
    expect((await resolve("printed", job({ status: "failed" }))).kind).toBe("conflict");
    expect(transaction()).toBeUndefined();
  });
});
