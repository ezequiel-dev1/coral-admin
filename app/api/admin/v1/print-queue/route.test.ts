import { beforeEach, describe, expect, it, vi } from "vitest";

const { list } = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/app/lib/kitchenPrintJobs", () => ({ listLocationKitchenJobs: list }));
vi.mock("@/app/lib/kitchenPrinterStatus", () => ({ getPrinterHealth: vi.fn() }));

import { NextRequest } from "next/server";
import { GET } from "./route";

const token = (claims: Record<string, unknown>) => `Bearer h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const call = (groups: string[] | null, query = "") => {
  const headers: Record<string, string> = groups ? { authorization: token({ "cognito:groups": groups, "custom:locationId": "loc-1" }) } : {};
  return GET(new NextRequest(`https://x/api/admin/v1/print-queue${query}`, { headers }));
};

beforeEach(() => { list.mockReset(); list.mockResolvedValue([]); process.env.AWS_LAMBDA_FUNCTION_NAME = "fn"; });

describe("GET /api/admin/v1/print-queue authorization", () => {
  it.each(["Administrator", "Manager", "Overlord"])("allows %s and scopes to the token location", async (group) => {
    const res = await call([group]);
    expect(res.status).toBe(200);
    expect(list).toHaveBeenCalledWith("loc-1");
  });
  it.each([["KitchenPrinter"], ["Mesero"], ["POS"], []])("rejects %j", async (...groups) => {
    expect((await call(groups.flat() as string[])).status).toBe(403);
    expect(list).not.toHaveBeenCalled();
  });
  it("rejects a request with no token inside Lambda", async () => {
    expect((await call(null)).status).toBe(403);
  });
  it("returns 400 for bad filters", async () => {
    expect((await call(["Manager"], "?status=nope")).status).toBe(400);
  });
  it("returns the real failure as JSON instead of an empty 500", async () => {
    list.mockRejectedValue(Object.assign(new Error("The table does not have the specified index: location-status-index"), { name: "ValidationException" }));
    const res = await call(["Manager"]);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal", detail: "ValidationException: The table does not have the specified index: location-status-index" });
  });
});
