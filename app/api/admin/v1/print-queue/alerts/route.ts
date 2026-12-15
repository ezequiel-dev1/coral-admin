import { NextRequest, NextResponse } from "next/server";
import { isPrintQueueOperatorRequest, locationOf } from "@/app/lib/adminAuth";
import { internalError } from "@/app/lib/adminApiError";
import { deriveAlerts } from "@/app/lib/kitchenPrintAlerts";
import { listLocationKitchenJobs } from "@/app/lib/kitchenPrintJobs";
import { getPrinterHealth } from "@/app/lib/kitchenPrinterStatus";

/** Current operational alerts for the dashboard bell. Polled by every signed-in operator, so it stays cheap and read-only. */
export async function GET(request: NextRequest) {
  if (!isPrintQueueOperatorRequest(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const locationId = locationOf(request);
    const [jobs, printer] = await Promise.all([listLocationKitchenJobs(locationId), getPrinterHealth(locationId)]);
    const alerts = deriveAlerts(jobs, printer ? { health: printer.health, ageSeconds: printer.ageSeconds } : null, new Date());
    return NextResponse.json({ alerts }, { headers: { "cache-control": "no-store" } });
  } catch (err) { return internalError("alerts", err); }
}
