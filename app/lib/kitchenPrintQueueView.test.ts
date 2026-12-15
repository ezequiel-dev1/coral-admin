import { describe, expect, it } from "vitest";
import type { KitchenPrintJob } from "./kitchenPrintJobs";
import { filterRows, paginate, parseQueueFilters, summarize, toRow, type QueueFilters } from "./kitchenPrintQueueView";

const now = new Date("2026-01-01T12:00:00.000Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
const job = (id: string, over: Partial<KitchenPrintJob> = {}): KitchenPrintJob => ({
  id, idempotencyKey: `default#kitchen#${id}`, clientRequestId: id, orderId: `order-${id}`, locationId: "default", destination: "kitchen",
  status: "pending", createdAt: ago(1), updatedAt: ago(1), statusChangedAt: ago(1), requestedBy: "user-1", attemptCount: 0, ...over,
});
const filters = (query = ""): QueueFilters => {
  const f = parseQueueFilters(new URLSearchParams(query));
  if ("error" in f) throw new Error(f.error);
  return f;
};

describe("parseQueueFilters", () => {
  it("defaults to unresolved statuses, 25 rows", () => {
    const f = filters();
    expect(f.statuses).toEqual(["pending", "claimed", "unknown-outcome"]);
    expect(f.limit).toBe(25);
  });
  it("accepts repeated and comma separated statuses", () => {
    expect(filters("status=failed,printed&status=cancelled").statuses).toEqual(["failed", "printed", "cancelled"]);
  });
  it.each(["status=bogus", "limit=0", "limit=101", "limit=abc", "from=nope", "cursor=!!", "from=2026-02-01&to=2026-01-01"])("rejects %s", (q) => {
    expect(parseQueueFilters(new URLSearchParams(q))).toHaveProperty("error");
  });
});

describe("filterRows", () => {
  it("keeps unresolved jobs older than an hour but hides old finished ones", () => {
    const jobs = [
      job("old-pending", { statusChangedAt: ago(300), createdAt: ago(300) }),
      job("old-printed", { status: "printed", statusChangedAt: ago(90) }),
      job("new-printed", { status: "printed", statusChangedAt: ago(5) }),
    ];
    expect(filterRows(jobs, filters("status=pending,printed"), now).map((r) => r.id)).toEqual(["new-printed", "old-pending"]);
  });
  it("applies an explicit range to every status", () => {
    const jobs = [job("a", { statusChangedAt: ago(300) }), job("b", { statusChangedAt: ago(10) })];
    expect(filterRows(jobs, filters(`from=${ago(60)}`), now).map((r) => r.id)).toEqual(["b"]);
  });
  it("sorts newest first", () => {
    const jobs = [job("a", { statusChangedAt: ago(30) }), job("b", { statusChangedAt: ago(2) }), job("c", { statusChangedAt: ago(10) })];
    expect(filterRows(jobs, filters(), now).map((r) => r.id)).toEqual(["b", "c", "a"]);
  });
  it("filters by order, requester and bridge, case-insensitively", () => {
    const jobs = [job("a", { orderId: "ABC-1", claimedBy: "Bridge-X", status: "claimed", claimExpiresAt: ago(-1) }), job("b", { orderId: "zzz" })];
    expect(filterRows(jobs, filters("orderId=abc"), now).map((r) => r.id)).toEqual(["a"]);
    expect(filterRows(jobs, filters("bridge=bridge-x"), now).map((r) => r.id)).toEqual(["a"]);
    expect(filterRows(jobs, filters("requester=USER"), now)).toHaveLength(2);
  });
  it("flags attention for expired leases, stale pending, failed and unknown outcomes", () => {
    const jobs = [
      job("lease", { status: "claimed", claimExpiresAt: ago(1) }),
      job("stale", { createdAt: ago(10) }),
      job("fresh"),
      job("failed", { status: "failed" }),
      job("unknown", { status: "unknown-outcome" }),
      job("live", { status: "claimed", claimExpiresAt: ago(-1) }),
    ];
    const ids = filterRows(jobs, filters("status=pending,claimed,failed,unknown-outcome&attention=true"), now).map((r) => r.id).sort();
    expect(ids).toEqual(["failed", "lease", "stale", "unknown"]);
    expect(toRow(jobs[0], now).leaseExpired).toBe(true);
    expect(toRow(jobs[5], now).leaseExpired).toBe(false);
  });
});

describe("paginate", () => {
  const jobs = Array.from({ length: 5 }, (_, i) => job(`j${i}`, { statusChangedAt: ago(i + 1) }));
  it("walks every row exactly once with a cursor", () => {
    const seen: string[] = []; let cursor: string | undefined;
    do {
      const f = filters(`limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      const page = paginate(filterRows(jobs, f, now), f);
      seen.push(...page.items.map((r) => r.id)); cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(["j0", "j1", "j2", "j3", "j4"]);
  });
  it("has no cursor on the last page", () => {
    const f = filters("limit=5");
    expect(paginate(filterRows(jobs, f, now), f).nextCursor).toBeUndefined();
  });
});

describe("summarize", () => {
  it("counts the whole location regardless of table filters", () => {
    const jobs = [
      job("p1", { createdAt: ago(9) }), job("p2", { createdAt: ago(3) }),
      job("c1", { status: "claimed", lastAttemptAt: ago(4), claimExpiresAt: ago(-1) }),
      job("f1", { status: "failed", statusChangedAt: ago(10) }), job("f-old", { status: "failed", statusChangedAt: ago(200) }),
      job("u1", { status: "unknown-outcome", statusChangedAt: ago(20) }),
    ];
    const s = summarize(jobs, filters("status=printed"), now);
    expect(s.pending).toEqual({ count: 2, oldestCreatedAt: ago(9) });
    expect(s.claimed).toEqual({ count: 1, oldestClaimedAt: ago(4) });
    expect(s.failed).toBe(1);
    expect(s.unknownOutcome).toBe(1);
  });
});
