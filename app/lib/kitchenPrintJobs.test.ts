import { beforeEach, describe, expect, it, vi } from "vitest";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@aws-sdk/lib-dynamodb", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aws-sdk/lib-dynamodb")>();
  return { ...actual, DynamoDBDocumentClient: { from: () => ({ send }) } };
});

import { claimKitchenPrintJob, failureTransition, finishKitchenPrintJob, isLeaseExpired, MAX_ATTEMPTS, type KitchenPrintJob } from "./kitchenPrintJobs";

const job = (over: Partial<KitchenPrintJob> = {}): KitchenPrintJob => ({
  id: "job-1", idempotencyKey: "default#kitchen#req", clientRequestId: "req", orderId: "order-1", locationId: "default",
  destination: "kitchen", status: "claimed", createdAt: "2026-01-01T10:00:00.000Z", updatedAt: "2026-01-01T10:00:00.000Z",
  requestedBy: "pos", attemptCount: 1, claimedBy: "bridge-a", claimExpiresAt: "2999-01-01T00:00:00.000Z", ...over,
});
const conditionalFail = () => Object.assign(new Error("cancelled"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "ConditionalCheckFailed" }] });
const lookup = (found: KitchenPrintJob | null) => send.mockResolvedValueOnce({ Items: found ? [found] : [] });
const transaction = () => send.mock.calls.map((c) => c[0].input).find((i) => i.TransactItems);

beforeEach(() => send.mockReset());

describe("failureTransition", () => {
  it("retries known failures until the fourth attempt, then fails", () => {
    expect(failureTransition(1, "known-failure")).toBe("pending");
    expect(failureTransition(MAX_ATTEMPTS - 1, "known-failure")).toBe("pending");
    expect(failureTransition(MAX_ATTEMPTS, "known-failure")).toBe("failed");
  });
  it("never retries an ambiguous outcome", () => {
    for (const n of [1, 2, MAX_ATTEMPTS]) expect(failureTransition(n, "ambiguous")).toBe("unknown-outcome");
  });
});

describe("isLeaseExpired", () => {
  it("is true only for a claimed job past its lease", () => {
    const now = "2026-01-01T12:00:00.000Z";
    expect(isLeaseExpired({ status: "claimed", claimExpiresAt: "2026-01-01T11:59:00.000Z" }, now)).toBe(true);
    expect(isLeaseExpired({ status: "claimed", claimExpiresAt: "2026-01-01T12:01:00.000Z" }, now)).toBe(false);
    expect(isLeaseExpired({ status: "pending" }, now)).toBe(false);
  });
});

describe("finishKitchenPrintJob", () => {
  const finish = (printed: boolean, failureKind?: "known-failure" | "ambiguous") =>
    finishKitchenPrintJob({ id: "job-1", locationId: "default", claimedBy: "bridge-a", printed, failureReason: "printer-error", failureKind });

  it("marks a printed job terminal with a one-hour expiry", async () => {
    lookup(job()); send.mockResolvedValue({ Items: [] });
    expect(await finish(true)).toEqual({ kind: "updated", status: "printed" });
    const update = transaction().TransactItems[0].Update;
    expect(update.ExpressionAttributeValues[":target"]).toBe("printed");
    expect(update.ExpressionAttributeValues[":exp"]).toBeGreaterThan(Math.floor(Date.now() / 1000) + 3500);
  });
  it("returns a known failure to pending without an expiry", async () => {
    lookup(job({ attemptCount: 2 })); send.mockResolvedValue({});
    expect(await finish(false)).toEqual({ kind: "updated", status: "pending" });
    expect(transaction().TransactItems[0].Update.ExpressionAttributeValues[":exp"]).toBeUndefined();
  });
  it("fails the job after the final attempt", async () => {
    lookup(job({ attemptCount: MAX_ATTEMPTS })); send.mockResolvedValue({ Items: [] });
    expect(await finish(false)).toEqual({ kind: "updated", status: "failed" });
  });
  it("records an ambiguous outcome as unknown-outcome with no expiry", async () => {
    lookup(job({ attemptCount: 1 })); send.mockResolvedValue({});
    expect(await finish(false, "ambiguous")).toEqual({ kind: "updated", status: "unknown-outcome" });
    expect(transaction().TransactItems[0].Update.ExpressionAttributeValues[":exp"]).toBeUndefined();
  });
  it("requires an unexpired lease owned by the caller", async () => {
    lookup(job()); send.mockRejectedValueOnce(conditionalFail());
    expect(await finish(true)).toEqual({ kind: "not-owned" });
  });
  it("hides jobs from other locations", async () => {
    lookup(job({ locationId: "other" }));
    expect(await finish(true)).toEqual({ kind: "not-found" });
  });
});

describe("claimKitchenPrintJob", () => {
  const claim = () => claimKitchenPrintJob({ id: "job-1", locationId: "default", claimedBy: "bridge-b" });

  it("reports unavailable when another bridge wins the race", async () => {
    lookup(job({ status: "pending", attemptCount: 0, claimedBy: undefined, claimExpiresAt: undefined }));
    send.mockRejectedValueOnce(conditionalFail());
    expect(await claim()).toEqual({ kind: "unavailable" });
  });
  it("records lease expiry when reclaiming an expired claim", async () => {
    lookup(job({ claimExpiresAt: "2020-01-01T00:00:00.000Z", attemptCount: 2 })); send.mockResolvedValue({});
    const result = await claim();
    expect(result.kind).toBe("claimed");
    const types = transaction().TransactItems.filter((i: { Put?: unknown }) => i.Put).map((i: { Put: { Item: { eventType: string } } }) => i.Put.Item.eventType);
    expect(types).toEqual(["lease-expired", "claimed"]);
  });
  it("turns an expired final attempt into unknown-outcome instead of printing again", async () => {
    lookup(job({ claimExpiresAt: "2020-01-01T00:00:00.000Z", attemptCount: MAX_ATTEMPTS })); send.mockResolvedValue({});
    expect(await claim()).toEqual({ kind: "unavailable" });
    expect(transaction().TransactItems[0].Update.ExpressionAttributeValues[":unknown"]).toBe("unknown-outcome");
  });
});
