import { NextRequest, NextResponse } from "next/server";
import { isAttendanceViewer } from "@/app/lib/adminAuth";
import { identifyEmployee } from "@/app/lib/attendance-identify-server";
import { EnrollmentError } from "@/app/lib/attendance-server";
import { APP_ENV } from "@/app/lib/tables";

export const dynamic = "force-dynamic";

/** Finds which enrolled employee is in a camera frame. UAT only for now. */
export async function POST(req: NextRequest) {
  if (APP_ENV !== "uat") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!isAttendanceViewer(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  let body: { image?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  try {
    return NextResponse.json({ employee: await identifyEmployee(body.image) });
  } catch (err) {
    if (err instanceof EnrollmentError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[attendance] identify failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not check the camera image" }, { status: 502 });
  }
}
