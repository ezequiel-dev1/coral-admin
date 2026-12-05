import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { ATTENDANCE_EVENT_TYPES, allowedTypes, businessDateOf, isAllowedTransition, stateAfter, type WorkState, type AttendanceEvent, type AttendanceEventType } from "./attendance";
import { EnrollmentError } from "./attendance-server";
import type { Employee } from "./dynamodb";
import { TABLES } from "./tables";

const REGION = "us-east-1";
const DATE_INDEX = "byBusinessDate";
/** Events may not be dated further ahead than this (clock skew allowance). */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

let docClient: DynamoDBDocumentClient | null = null;
const db = () => (docClient ??= DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION })));

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type Actor = { id: string; name: string; email: string; roles: string[]; source: "web" };

export async function listEventsByDate(date: string): Promise<AttendanceEvent[]> {
  const events: AttendanceEvent[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const result = await db().send(
      new QueryCommand({
        TableName: TABLES.attendanceEvents,
        IndexName: DATE_INDEX,
        KeyConditionExpression: "businessDate = :d",
        ExpressionAttributeValues: { ":d": date },
        ExclusiveStartKey: startKey,
      }),
    );
    events.push(...((result.Items ?? []) as AttendanceEvent[]));
    startKey = result.LastEvaluatedKey;
  } while (startKey);
  return events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
}

export async function lastEventOf(employeeId: string): Promise<AttendanceEvent | undefined> {
  const result = await db().send(
    new QueryCommand({
      TableName: TABLES.attendanceEvents,
      KeyConditionExpression: "employeeId = :e",
      ExpressionAttributeValues: { ":e": employeeId },
      ScanIndexForward: false,
      Limit: 1,
      ConsistentRead: true,
    }),
  );
  return result.Items?.[0] as AttendanceEvent | undefined;
}

/** Minimum time between two events for one employee, to absorb double taps. */
export const EVENT_COOLDOWN_MS = 60 * 1000;

type NewEvent = {
  employee: Employee;
  type: AttendanceEventType;
  when: Date;
  source: AttendanceEvent["source"];
  recordedBy: string;
  reason?: string;
};

/** Appends one event after checking order, cooldown and the state machine. Events are never edited. */
export async function appendEvent(input: NewEvent, actor: Actor): Promise<AttendanceEvent> {
  const { employee, type, when } = input;
  const last = await lastEventOf(employee.id);
  if (last && when.toISOString() <= last.occurredAt) throw new EnrollmentError(409, "The time must be after the employee's latest event");
  if (last && input.source !== "manual" && when.getTime() - new Date(last.occurredAt).getTime() < EVENT_COOLDOWN_MS) {
    throw new EnrollmentError(409, "Please wait a moment before the next clock event");
  }
  if (!isAllowedTransition(last?.type, type)) throw new EnrollmentError(409, "That event is not valid for the employee's current state");

  const event: AttendanceEvent = {
    employeeId: employee.id,
    occurredAt: when.toISOString(),
    eventId: crypto.randomUUID(),
    type,
    source: input.source,
    businessDate: businessDateOf(when),
    recordedBy: input.recordedBy,
    ...(input.reason ? { reason: input.reason } : {}),
  };
  await db().send(
    new PutCommand({
      TableName: TABLES.attendanceEvents,
      Item: event,
      ConditionExpression: "attribute_not_exists(employeeId) AND attribute_not_exists(occurredAt)",
    }),
  );
  await writeAudit(employee, event, actor);
  return event;
}

async function writeAudit(employee: Employee, event: AttendanceEvent, actor: Actor) {
  try {
    await db().send(
      new PutCommand({
        TableName: TABLES.auditEvents,
        Item: {
          entityId: `employee#${event.employeeId}`,
          eventId: `${event.occurredAt}#${event.eventId}`,
          occurredAt: new Date().toISOString(),
          eventType: event.source === "manual" ? "attendance.manual_event" : `attendance.${event.source}_event`,
          summary: `${event.source === "manual" ? "Manual" : event.source === "face" ? "Face" : "Clock"} ${event.type} for ${employee.fullName}`,
          actor,
          details: { type: event.type, occurredAt: event.occurredAt, reason: event.reason },
        },
      }),
    );
  } catch (err) {
    console.error("[attendance] audit write failed", err instanceof Error ? err.message : err);
  }
}

export async function getActiveEmployee(id: string): Promise<Employee> {
  const { Item } = await db().send(new GetCommand({ TableName: TABLES.employees, Key: { id } }));
  const employee = Item as Employee | undefined;
  if (!employee) throw new EnrollmentError(404, "Employee not found");
  if (!employee.active) throw new EnrollmentError(409, "Employee is inactive");
  return employee;
}

/** Administrator-entered event. Corrections are new events, never edits. */
export async function recordManualEvent(
  input: { employeeId: string; type: unknown; occurredAt?: unknown; reason: unknown },
  actor: Actor,
): Promise<AttendanceEvent> {
  const type = input.type as AttendanceEventType;
  if (!ATTENDANCE_EVENT_TYPES.includes(type)) throw new EnrollmentError(400, "Invalid event type");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason || reason.length > 500) throw new EnrollmentError(400, "A reason is required (max 500 characters)");
  const when = input.occurredAt === undefined ? new Date() : new Date(String(input.occurredAt));
  if (Number.isNaN(when.getTime())) throw new EnrollmentError(400, "Invalid time");
  if (when.getTime() > Date.now() + FUTURE_TOLERANCE_MS) throw new EnrollmentError(400, "The time cannot be in the future");
  const employee = await getActiveEmployee(input.employeeId);
  return appendEvent({ employee, type, when, source: "manual", recordedBy: actor.email || actor.name, reason }, actor);
}

export type EmployeeClockState = { id: string; fullName: string; state: WorkState; allowed: AttendanceEventType[] };

/** Every active employee with their current state (from their latest event, on any day). */
export async function listEmployeeStates(): Promise<EmployeeClockState[]> {
  const people: Employee[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const result = await db().send(
      new ScanCommand({ TableName: TABLES.employees, ProjectionExpression: "id, fullName, active", ExclusiveStartKey: startKey }),
    );
    people.push(...((result.Items ?? []) as Employee[]));
    startKey = result.LastEvaluatedKey;
  } while (startKey);
  const rows = await Promise.all(
    people
      .filter((e) => e.active)
      .map(async (e) => {
        const last = (await lastEventOf(e.id))?.type;
        return { id: e.id, fullName: e.fullName, state: stateAfter(last), allowed: allowedTypes(last) };
      }),
  );
  return rows.sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/** A clock button press: stamped with the current time and the signed-in user who pressed it. */
export async function recordClockEvent(employeeId: string, type: unknown, actor: Actor, source: "clock" | "face" = "clock"): Promise<AttendanceEvent> {
  if (!ATTENDANCE_EVENT_TYPES.includes(type as AttendanceEventType)) throw new EnrollmentError(400, "Invalid event type");
  const employee = await getActiveEmployee(employeeId);
  return appendEvent(
    { employee, type: type as AttendanceEventType, when: new Date(), source, recordedBy: actor.email || actor.name },
    actor,
  );
}
