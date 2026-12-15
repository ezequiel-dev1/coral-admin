import { NextRequest } from "next/server";
import { resolveUnknownKitchenPrintJob } from "@/app/lib/kitchenPrintJobs";
import { announceRequeued, handleOperatorAction } from "@/app/lib/printQueueActionRequest";

type Context = { params: Promise<{ jobId: string }> };

/**
 * Operator decision for an unknown-outcome job. There is no default decision, and the operator must
 * acknowledge that a wrong choice can duplicate or lose a ticket.
 */
export async function POST(request: NextRequest, { params }: Context) {
  return handleOperatorAction(
    request, (await params).jobId,
    async ({ id, locationId, actor, body }) => {
      const decision = body.raw.decision as "printed" | "retry";
      const result = await resolveUnknownKitchenPrintJob({ id, locationId, actor, reason: body.reason, expectedVersion: body.expectedVersion, decision });
      if (result.kind === "updated" && decision === "retry") await announceRequeued(result.job);
      return result;
    },
    (body) => {
      if (body.raw.decision !== "printed" && body.raw.decision !== "retry") return 'decision must be "printed" or "retry"';
      if (body.raw.acknowledgeDuplicateRisk !== true) return "acknowledgeDuplicateRisk must be true";
      return null;
    },
  );
}
