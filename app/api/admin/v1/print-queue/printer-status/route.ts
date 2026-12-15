import { NextRequest, NextResponse } from "next/server";
import { isPrintQueueOperatorRequest, locationOf } from "@/app/lib/adminAuth";
import { internalError } from "@/app/lib/adminApiError";
import { getPrinterHealth } from "@/app/lib/kitchenPrinterStatus";

/** Admin-safe printer health: an explicit allow-list, so new status fields are not exposed by accident. */
export async function GET(request: NextRequest) {
  if (!isPrintQueueOperatorRequest(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const s = await getPrinterHealth(locationOf(request));
    const status = s
      ? { health: s.health, bridgeState: s.bridgeState, printerState: s.printerState, printerName: s.printerName, errorCode: s.errorCode, bridgeId: s.deviceId, lastHeartbeatAt: s.lastHeartbeatAt, lastSuccessfulPrintAt: s.lastSuccessfulPrintAt, ageSeconds: s.ageSeconds }
      : { health: "offline" as const, reason: "no-heartbeat" };
    return NextResponse.json({ status }, { headers: { "cache-control": "no-store" } });
  } catch (err) { return internalError("printer-status", err); }
}
