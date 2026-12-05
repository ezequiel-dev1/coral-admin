import { NextRequest, NextResponse } from "next/server";
import { isAttendanceViewer } from "@/app/lib/adminAuth";
import { listEmployeeStates } from "@/app/lib/attendance-events-server";
import { APP_ENV } from "@/app/lib/tables";

export const dynamic = "force-dynamic";

/** Current clock state of every active employee. UAT only for now. */
export async function GET(req: NextRequest) {
  if (APP_ENV !== "uat") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!isAttendanceViewer(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    return NextResponse.json({ employees: await listEmployeeStates() });
  } catch (err) {
    console.error("[attendance] state failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not load attendance" }, { status: 502 });
  }
}
