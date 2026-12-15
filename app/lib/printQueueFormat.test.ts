import { describe, expect, it } from "vitest";
import { ageParts, localInputToIso } from "./printQueueFormat";

describe("ageParts", () => {
  it.each([
    [0, "ageSeconds", 0], [59_999, "ageSeconds", 59], [60_000, "ageMinutes", 1], [3_599_000, "ageMinutes", 59],
    [3_600_000, "ageHours", 1], [86_399_000, "ageHours", 23], [86_400_000, "ageDays", 1], [-5000, "ageSeconds", 0],
  ])("%d ms", (ms, unit, n) => expect(ageParts(ms)).toEqual({ unit, n }));
});
describe("localInputToIso", () => {
  it("returns undefined for empty or invalid input", () => {
    expect(localInputToIso("")).toBeUndefined();
    expect(localInputToIso("nope")).toBeUndefined();
  });
  it("returns an ISO string for a valid value", () => expect(localInputToIso("2026-01-01T10:00")).toMatch(/^2026-01-01T\d\d:00:00\.000Z$/));
});

import { queueUrl } from "./printQueueApi";
describe("queueUrl", () => {
  it("omits empty filters and encodes the rest", () => {
    const q = { statuses: [], orderId: " ", requester: "", bridge: "", attention: false };
    expect(queueUrl(q)).toBe("/api/admin/v1/print-queue?limit=25");
    expect(queueUrl({ ...q, statuses: ["failed", "printed"], orderId: "a b", attention: true, cursor: "c1" }))
      .toBe("/api/admin/v1/print-queue?status=failed%2Cprinted&orderId=a+b&cursor=c1&attention=true&limit=25");
  });
});

import { availableActions } from "./printQueueApi";
describe("availableActions", () => {
  it.each([
    [{ status: "failed", leaseExpired: false }, ["retry"]],
    [{ status: "unknown-outcome", leaseExpired: false }, ["resolve"]],
    [{ status: "pending", leaseExpired: false }, ["cancel"]],
    [{ status: "claimed", leaseExpired: true }, ["cancel"]],
    [{ status: "claimed", leaseExpired: false }, []],
    [{ status: "printed", leaseExpired: false }, []],
    [{ status: "cancelled", leaseExpired: false }, []],
  ] as const)("%j", (row, expected) => expect(availableActions(row)).toEqual(expected));
});
