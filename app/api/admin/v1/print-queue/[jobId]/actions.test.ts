import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ retry: vi.fn(), cancel: vi.fn(), resolve: vi.fn(), publish: vi.fn(), markFailed: vi.fn() }));
vi.mock("@/app/lib/kitchenPrintJobs", () => ({
  retryFailedKitchenPrintJob: m.retry, cancelKitchenPrintJob: m.cancel, resolveUnknownKitchenPrintJob: m.resolve, markPublishFailed: m.markFailed,
}));
vi.mock("@/app/lib/kitchenPrintEvents", () => ({ publishKitchenPrintRequested: m.publish }));

import { NextRequest } from "next/server";
import { POST as retry } from "./retry/route";
import { POST as cancel } from "./cancel/route";
import { POST as resolve } from "./resolve/route";

const token = (groups: string[]) => `Bearer h.${Buffer.from(JSON.stringify({ "cognito:groups": groups, "custom:locationId": "loc-1", sub: "u1", name: "Ana" })).toString("base64url")}.s`;
const post = (handler: typeof retry, body: unknown, groups = ["Manager"]) =>
  handler(new NextRequest("https://x/api/admin/v1/print-queue/j1/x", { method: "POST", headers: { authorization: token(groups), "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ jobId: "j1" }) });
const row = { id: "j1", orderId: "o1", status: "pending", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", requestedBy: "p", attemptCount: 0, version: 8, locationId: "loc-1", destination: "kitchen" };
const valid = { reason: "checked the printer", expectedVersion: 7 };

beforeEach(() => { Object.values(m).forEach((f) => f.mockReset()); process.env.AWS_LAMBDA_FUNCTION_NAME = "fn"; });

describe.each([["retry", retry, m.retry], ["cancel", cancel, m.cancel]] as const)("POST %s", (_name, handler, action) => {
  it.each([["KitchenPrinter"], ["Mesero"], ["POS"]])("rejects %s", async (group) => {
    expect((await post(handler, valid, [group])).status).toBe(403);
    expect(action).not.toHaveBeenCalled();
  });
  it.each([
    ["not json", "{"], ["array", []], ["no reason", { expectedVersion: 1 }], ["short reason", { reason: "no", expectedVersion: 1 }],
    ["long reason", { reason: "x".repeat(201), expectedVersion: 1 }], ["control chars", { reason: "bad\u0000reason", expectedVersion: 1 }],
    ["no version", { reason: "valid reason" }], ["float version", { reason: "valid reason", expectedVersion: 1.5 }], ["negative version", { reason: "valid reason", expectedVersion: -1 }],
  ])("returns 400 for %s", async (_label, body) => {
    expect((await post(handler, body)).status).toBe(400);
    expect(action).not.toHaveBeenCalled();
  });
  it("passes the token actor and location, never client-supplied ones", async () => {
    action.mockResolvedValue({ kind: "updated", job: row });
    const res = await post(handler, { ...valid, locationId: "evil", actor: "evil" });
    expect(res.status).toBe(200);
    expect(action).toHaveBeenCalledWith({ id: "j1", locationId: "loc-1", actor: { id: "u1", name: "Ana" }, reason: "checked the printer", expectedVersion: 7 });
  });
  it("maps conflict to 409 with the current row, and missing to 404", async () => {
    action.mockResolvedValueOnce({ kind: "conflict", current: row });
    const conflict = await post(handler, valid);
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ error: "conflict", current: { id: "j1", version: 8 } });
    action.mockResolvedValueOnce({ kind: "not-found" });
    expect((await post(handler, valid)).status).toBe(404);
  });
});

describe("POST retry announces the requeued job", () => {
  it("publishes an event, and a publish failure does not fail the request", async () => {
    m.retry.mockResolvedValue({ kind: "updated", job: row });
    m.publish.mockRejectedValueOnce(new Error("appsync down"));
    expect((await post(retry, valid)).status).toBe(200);
    expect(m.publish).toHaveBeenCalledWith(row);
    expect(m.markFailed).toHaveBeenCalledWith(row);
  });
  it("does not publish on conflict", async () => {
    m.retry.mockResolvedValue({ kind: "conflict", current: row });
    await post(retry, valid);
    expect(m.publish).not.toHaveBeenCalled();
  });
});

describe("POST resolve", () => {
  const body = { ...valid, decision: "retry", acknowledgeDuplicateRisk: true };
  it("requires an explicit decision and acknowledgement", async () => {
    for (const bad of [{ ...body, decision: undefined }, { ...body, decision: "force-print" }, { ...body, acknowledgeDuplicateRisk: false }, { ...body, acknowledgeDuplicateRisk: "true" }]) {
      expect((await post(resolve, bad)).status).toBe(400);
    }
    expect(m.resolve).not.toHaveBeenCalled();
  });
  it("publishes only when the decision requeues the job", async () => {
    m.resolve.mockResolvedValue({ kind: "updated", job: row });
    await post(resolve, { ...body, decision: "printed" });
    expect(m.publish).not.toHaveBeenCalled();
    await post(resolve, body);
    expect(m.publish).toHaveBeenCalledTimes(1);
    expect(m.resolve).toHaveBeenLastCalledWith(expect.objectContaining({ decision: "retry", expectedVersion: 7 }));
  });
});
