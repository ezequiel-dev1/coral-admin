import { NextRequest, NextResponse } from "next/server";
import { isPrintQueueOperatorRequest, locationOf } from "@/app/lib/adminAuth";
import { internalError } from "@/app/lib/adminApiError";
import { listPrintJobAudit } from "@/app/lib/kitchenPrintAudit";
import { findJob } from "@/app/lib/kitchenPrintJobs";
import { toRow } from "@/app/lib/kitchenPrintQueueView";

type Context = { params: Promise<{ jobId: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  if (!isPrintQueueOperatorRequest(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const job = await findJob((await params).jobId);
    const gone = job?.expiresAt !== undefined && job.expiresAt <= Math.floor(Date.now() / 1000);
    // Another location's job is reported as missing, not forbidden, so IDs cannot be probed.
    if (!job || gone || job.locationId !== locationOf(request)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const events = (await listPrintJobAudit(job.id)).sort((a, b) => a.eventId.localeCompare(b.eventId))
      .map(({ eventId, occurredAt, eventType, summary, actor, details }) => ({ eventId, occurredAt, eventType, summary, actor, details }));
    const row = toRow(job, new Date());
    return NextResponse.json({ job: { ...row, resolvedBy: job.resolvedBy, resolvedAt: job.resolvedAt, completedAt: job.completedAt, failedAt: job.failedAt, cancelledAt: job.cancelledAt, destination: job.destination }, events }, { headers: { "cache-control": "no-store" } });
  } catch (err) { return internalError("detail", err); }
}
