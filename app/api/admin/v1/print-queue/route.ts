import { NextRequest, NextResponse } from "next/server";
import { isPrintQueueOperatorRequest, locationOf } from "@/app/lib/adminAuth";
import { listLocationKitchenJobs } from "@/app/lib/kitchenPrintJobs";
import { internalError } from "@/app/lib/adminApiError";
import { filterRows, paginate, parseQueueFilters, summarize } from "@/app/lib/kitchenPrintQueueView";

/** Admin queue view. Location comes from the token; this route never touches device credentials. */
export async function GET(request: NextRequest) {
  if (!isPrintQueueOperatorRequest(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const filters = parseQueueFilters(request.nextUrl.searchParams);
  if ("error" in filters) return NextResponse.json({ error: filters.error }, { status: 400 });
  try {
    const now = new Date();
    const jobs = await listLocationKitchenJobs(locationOf(request));
    const { items, nextCursor } = paginate(filterRows(jobs, filters, now), filters);
    return NextResponse.json({ now: now.toISOString(), summary: summarize(jobs, filters, now), items, nextCursor }, { headers: { "cache-control": "no-store" } });
  } catch (err) { return internalError("list", err); }
}
