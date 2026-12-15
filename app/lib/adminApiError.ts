import { NextResponse } from "next/server";

/**
 * Turns an unexpected failure into a JSON 500 that names the cause. These admin routes are limited to
 * Administrator, Manager and Overlord, who need the real error to report or fix a problem.
 * Only the error name and message are returned (never a stack), capped in length.
 */
export function internalError(route: string, err: unknown): NextResponse {
  const e = err as { name?: string; message?: string } | null;
  console.error(`[print-queue] ${route} failed`, err);
  const detail = `${e?.name && e.name !== "Error" ? `${e.name}: ` : ""}${e?.message ?? "Unknown error"}`.slice(0, 300);
  return NextResponse.json({ error: "internal", detail }, { status: 500 });
}
