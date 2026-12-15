import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { TABLES } from "./tables";

/**
 * Immutable audit trail for kitchen print jobs. Events live in the shared
 * audit-events table under `kitchen-print-job#<jobId>` (same shape as order
 * audit events) so history survives independently of the job's mutable state.
 */
export type PrintAuditType =
  | "created" | "claimed" | "lease-expired" | "printed" | "failed" | "retrying"
  | "unknown-outcome" | "operator-retry" | "operator-cancel" | "operator-resolve";

export type PrintAuditEvent = {
  entityId: string;
  eventId: string;
  occurredAt: string;
  eventType: PrintAuditType;
  summary: string;
  actor: { id: string; name: string; source: "web" | "bridge" | "system" };
  details?: Record<string, string | number | boolean>;
  /** Epoch seconds. DynamoDB TTL attribute. */
  expiresAt?: number;
};

export const TERMINAL_RETENTION_SECONDS = 60 * 60;
/** Backstop for events written before a job is terminal; shortened when the job resolves. */
export const ACTIVE_BACKSTOP_SECONDS = 7 * 24 * 60 * 60;

const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "us-east-1" }));

export const auditEntityId = (jobId: string) => `kitchen-print-job#${jobId}`;
export const epochSeconds = (iso: string) => Math.floor(Date.parse(iso) / 1000);

export function buildAuditEvent(input: {
  jobId: string; type: PrintAuditType; summary: string; at: string;
  actor: PrintAuditEvent["actor"]; details?: PrintAuditEvent["details"]; expiresAt?: number;
}): PrintAuditEvent {
  return {
    entityId: auditEntityId(input.jobId),
    eventId: `${input.at}#${randomUUID()}`,
    occurredAt: input.at,
    eventType: input.type,
    summary: input.summary,
    actor: input.actor,
    details: input.details,
    expiresAt: input.expiresAt ?? epochSeconds(input.at) + ACTIVE_BACKSTOP_SECONDS,
  };
}

/** After a job reaches a TTL-bearing terminal state, make its earlier events expire with it. */
export async function alignAuditRetention(jobId: string, expiresAt: number): Promise<void> {
  try {
    let start: Record<string, unknown> | undefined;
    do {
      const page = await client.send(new QueryCommand({
        TableName: TABLES.auditEvents,
        KeyConditionExpression: "entityId = :e",
        ExpressionAttributeValues: { ":e": auditEntityId(jobId) },
        ExclusiveStartKey: start,
      }));
      for (const item of page.Items ?? []) {
        await client.send(new UpdateCommand({
          TableName: TABLES.auditEvents,
          Key: { entityId: item.entityId, eventId: item.eventId },
          UpdateExpression: "SET expiresAt = :t",
          ExpressionAttributeValues: { ":t": expiresAt },
        }));
      }
      start = page.LastEvaluatedKey;
    } while (start);
  } catch (err) {
    console.error("[kitchen-print] audit retention alignment failed", { jobId, error: err instanceof Error ? err.message : "unknown" });
  }
}

export async function listPrintJobAudit(jobId: string): Promise<PrintAuditEvent[]> {
  const result = await client.send(new QueryCommand({
    TableName: TABLES.auditEvents,
    KeyConditionExpression: "entityId = :e",
    ExpressionAttributeValues: { ":e": auditEntityId(jobId) },
  }));
  return (result.Items ?? []) as PrintAuditEvent[];
}
