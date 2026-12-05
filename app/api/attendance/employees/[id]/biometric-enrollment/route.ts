import { NextRequest, NextResponse } from "next/server";
import { actorOf, isAdminRequest } from "@/app/lib/adminAuth";
import { EMPLOYEE_ID, EnrollmentError, deleteEnrollment } from "@/app/lib/attendance-server";
import { APP_ENV } from "@/app/lib/tables";

export const dynamic = "force-dynamic";

/** Delete an employee's face data (consent record is kept). UAT only until the production phase. */
export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (APP_ENV !== "uat") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!isAdminRequest(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await context.params;
  if (!EMPLOYEE_ID.test(id)) return NextResponse.json({ error: "Invalid employee id" }, { status: 400 });
  try {
    const enrollment = await deleteEnrollment(id, actorOf(req));
    return NextResponse.json({ enrollment });
  } catch (err) {
    if (err instanceof EnrollmentError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[attendance] delete failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Deletion failed" }, { status: 502 });
  }
}
