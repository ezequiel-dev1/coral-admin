import { describe, expect, it } from "vitest";
import type { KitchenPrintJob } from "./kitchenPrintJobs";
import { bridgeUnavailable, deriveAlerts, type BridgeView } from "./kitchenPrintAlerts";

const now = new Date("2026-01-01T12:00:00.000Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
const job = (id: string, over: Partial<KitchenPrintJob> = {}): KitchenPrintJob => ({
  id, idempotencyKey: id, clientRequestId: id, orderId: `o-${id}`, locationId: "default", destination: "kitchen", status: "pending",
  createdAt: ago(0.5), updatedAt: ago(0.5), statusChangedAt: ago(0.5), requestedBy: "u", attemptCount: 0, ...over,
});
const ready: BridgeView = { health: "ready", ageSeconds: 5 };
const kinds = (jobs: KitchenPrintJob[], bridge: BridgeView = ready) => deriveAlerts(jobs, bridge, now).map((a) => a.kind);

describe("deriveAlerts", () => {
  it("is quiet when nothing is wrong, including an idle printer with no jobs", () => {
    expect(kinds([])).toEqual([]);
    expect(kinds([], null)).toEqual([]);
    expect(kinds([job("fresh")])).toEqual([]);
    expect(kinds([job("fresh")], { health: "offline", ageSeconds: 9999 })).toEqual([]);
  });
  it("flags pending jobs older than two minutes, with the oldest as the start", () => {
    const [a] = deriveAlerts([job("a", { createdAt: ago(10) }), job("b", { createdAt: ago(3) }), job("c", { createdAt: ago(1) })], ready, now);
    expect(a).toMatchObject({ kind: "aged-pending", count: 2, since: ago(10), key: `aged-pending:${ago(10)}` });
  });
  it("adds no-bridge only while aged work waits and no bridge can take it", () => {
    const aged = [job("a", { createdAt: ago(5) })];
    expect(kinds(aged, ready)).toEqual(["aged-pending"]);
    expect(kinds(aged, null)).toEqual(["aged-pending", "no-bridge"]);
    expect(kinds(aged, { health: "error" })).toEqual(["aged-pending", "no-bridge"]);
    expect(kinds(aged, { health: "paused" })).toEqual(["aged-pending", "no-bridge"]);
    expect(kinds(aged, { health: "reconnecting" })).toEqual(["aged-pending"]);
  });
  it("waits for the bridge to be silent for three minutes", () => {
    expect(bridgeUnavailable({ health: "offline", ageSeconds: 100 })).toBe(false);
    expect(bridgeUnavailable({ health: "offline", ageSeconds: 180 })).toBe(true);
  });
  it("flags claims whose lease expired more than five minutes ago", () => {
    expect(kinds([job("a", { status: "claimed", claimExpiresAt: ago(6) })])).toEqual(["expired-claim"]);
    expect(kinds([job("a", { status: "claimed", claimExpiresAt: ago(2) })])).toEqual([]);
  });
  it("needs three failures or unknown outcomes inside fifteen minutes", () => {
    const failed = (id: string, min: number, status: "failed" | "unknown-outcome" = "failed") => job(id, { status, statusChangedAt: ago(min) });
    expect(kinds([failed("a", 1), failed("b", 2)])).toEqual([]);
    expect(kinds([failed("a", 1), failed("b", 2), failed("c", 3, "unknown-outcome")])).toEqual(["recurring-failures"]);
    expect(kinds([failed("a", 1), failed("b", 2), failed("c", 30)])).toEqual([]);
  });
  it("needs five publish failures inside five minutes", () => {
    const miss = (n: number, min: number) => Array.from({ length: n }, (_, i) => job(`p${i}${min}`, { publishFailedAt: ago(min) }));
    expect(kinds(miss(4, 1))).toEqual([]);
    expect(kinds(miss(5, 1))).toEqual(["publish-errors"]);
    expect(kinds(miss(5, 9))).toEqual([]);
  });
  it("gives a new key when the condition starts again", () => {
    const first = deriveAlerts([job("a", { createdAt: ago(10) })], ready, now)[0];
    const second = deriveAlerts([job("b", { createdAt: ago(4) })], ready, now)[0];
    expect(first.key).not.toBe(second.key);
  });
});
