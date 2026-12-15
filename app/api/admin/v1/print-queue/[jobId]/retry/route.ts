import { NextRequest } from "next/server";
import { retryFailedKitchenPrintJob } from "@/app/lib/kitchenPrintJobs";
import { announceRequeued, handleOperatorAction } from "@/app/lib/printQueueActionRequest";

type Context = { params: Promise<{ jobId: string }> };

/** Failed -> pending, starting a new delivery cycle. */
export async function POST(request: NextRequest, { params }: Context) {
  return handleOperatorAction(request, (await params).jobId, async ({ id, locationId, actor, body }) => {
    const result = await retryFailedKitchenPrintJob({ id, locationId, actor, reason: body.reason, expectedVersion: body.expectedVersion });
    if (result.kind === "updated") await announceRequeued(result.job);
    return result;
  });
}
