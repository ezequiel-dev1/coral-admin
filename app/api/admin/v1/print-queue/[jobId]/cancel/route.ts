import { NextRequest } from "next/server";
import { cancelKitchenPrintJob } from "@/app/lib/kitchenPrintJobs";
import { handleOperatorAction } from "@/app/lib/printQueueActionRequest";

type Context = { params: Promise<{ jobId: string }> };

/** Pending, or claimed with an expired lease -> cancelled. */
export async function POST(request: NextRequest, { params }: Context) {
  return handleOperatorAction(request, (await params).jobId, ({ id, locationId, actor, body }) =>
    cancelKitchenPrintJob({ id, locationId, actor, reason: body.reason, expectedVersion: body.expectedVersion }));
}
