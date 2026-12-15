import { NextRequest, NextResponse } from "next/server";
import { internalError } from "./adminApiError";
import { actorOf, isPrintQueueOperatorRequest, locationOf } from "./adminAuth";
import { markPublishFailed, type OperatorActor, type OperatorResult } from "./kitchenPrintJobs";
import { toRow } from "./kitchenPrintQueueView";

export const REASON_MIN = 3;
export const REASON_MAX = 200;

export type ActionBody = { reason: string; expectedVersion: number; raw: Record<string, unknown> };

/** Validates the fields every operator action shares. Returns an error message for a 400. */
export function parseActionBody(value: unknown): ActionBody | { error: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { error: "Body must be a JSON object" };
  const raw = value as Record<string, unknown>;
  const reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return { error: `reason must be ${REASON_MIN}-${REASON_MAX} characters` };
  if (/[\u0000-\u001f\u007f]/.test(reason)) return { error: "reason must not contain control characters" };
  if (!Number.isInteger(raw.expectedVersion) || (raw.expectedVersion as number) < 0) return { error: "expectedVersion must be a non-negative integer" };
  return { reason, expectedVersion: raw.expectedVersion as number, raw };
}

/**
 * Common wrapper: authorizes the caller, validates the body, runs the action and maps the outcome.
 * 409 carries the job's current state so the dashboard can refresh the row it was showing.
 */
export async function handleOperatorAction(
  request: NextRequest,
  jobId: string,
  run: (ctx: { id: string; locationId: string; actor: OperatorActor; body: ActionBody }) => Promise<OperatorResult>,
  extraValidation?: (body: ActionBody) => string | null,
): Promise<NextResponse> {
  if (!isPrintQueueOperatorRequest(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  let json: unknown;
  try { json = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const body = parseActionBody(json);
  if ("error" in body) return NextResponse.json({ error: body.error }, { status: 400 });
  const extra = extraValidation?.(body);
  if (extra) return NextResponse.json({ error: extra }, { status: 400 });
  const caller = actorOf(request);
  const actor = { id: caller.id, name: caller.name };
  let result: OperatorResult;
  try { result = await run({ id: jobId, locationId: locationOf(request), actor, body }); }
  catch (err) { return internalError("action", err); }
  const now = new Date();
  if (result.kind === "not-found") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (result.kind === "conflict") return NextResponse.json({ error: "conflict", current: toRow(result.current, now) }, { status: 409 });
  return NextResponse.json({ job: toRow(result.job, now) });
}

/** Wakes the bridges for a job that has just become pending again. Best effort: reconciliation covers a missed event. */
export async function announceRequeued(job: Parameters<typeof import("./kitchenPrintEvents").publishKitchenPrintRequested>[0]): Promise<void> {
  try { await (await import("./kitchenPrintEvents")).publishKitchenPrintRequested(job); }
  catch (err) {
    console.error("[kitchen-print] publish failed", { jobId: job.id, error: err instanceof Error ? err.message : "unknown" });
    await markPublishFailed(job);
  }
}
