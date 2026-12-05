import { NextRequest, NextResponse } from "next/server";
import { actorOf, isAdminRequest } from "@/app/lib/adminAuth";
import { EMPLOYEE_ID, EnrollmentError, enrollEmployee } from "@/app/lib/attendance-server";
import { APP_ENV } from "@/app/lib/tables";

export const dynamic = "force-dynamic";

/** Enroll (or re-enroll) an employee's face. UAT only until the production phase. */
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (APP_ENV !== "uat") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!isAdminRequest(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await context.params;
  if (!EMPLOYEE_ID.test(id)) return NextResponse.json({ error: "Invalid employee id" }, { status: 400 });
  let body: { images?: unknown; consentAccepted?: unknown; consentVersion?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  try {
    const enrollment = await enrollEmployee(id, body.images, { accepted: body.consentAccepted, version: body.consentVersion }, actorOf(req));
    return NextResponse.json({ enrollment });
  } catch (err) {
    if (err instanceof EnrollmentError) return NextResponse.json({ error: err.message, issues: err.issues }, { status: err.status });
    console.error("[attendance] enroll failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Enrollment failed" }, { status: 502 });
  }
}
