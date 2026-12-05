import {
  AssociateFacesCommand,
  CreateUserCommand,
  DeleteFacesCommand,
  DeleteUserCommand,
  DetectFacesCommand,
  IndexFacesCommand,
  RekognitionClient,
} from "@aws-sdk/client-rekognition";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { AttendanceEnrollment, Employee } from "./dynamodb";
import { MAX_ENROLLMENT_IMAGES, MIN_ENROLLMENT_IMAGES, RENEWAL_MONTHS, type EnrollImageIssue } from "./attendanceEnrollment";
import { TABLES } from "./tables";

/**
 * Server-side face enrollment for attendance. Only Lambda code (or local dev) calls this:
 * browsers never get Rekognition permissions, and raw images are never stored.
 */
const REGION = "us-east-1";
const COLLECTION_ID = process.env.ATTENDANCE_COLLECTION_ID ?? "coral-attendance-uat";
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

/** Quality gates for an enrollment photo. Tune during the pilot. */
const MIN_FACE_CONFIDENCE = 99;
const MIN_BRIGHTNESS = 40;
const MIN_SHARPNESS = 40;
const MAX_POSE_DEGREES = 20;
const MIN_FACE_WIDTH_RATIO = 0.2;

let rekognition: RekognitionClient | null = null;
let docClient: DynamoDBDocumentClient | null = null;
const rek = () => (rekognition ??= new RekognitionClient({ region: REGION }));
const db = () => (docClient ??= DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION })));

export class EnrollmentError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues?: EnrollImageIssue[],
  ) {
    super(message);
  }
}

export const EMPLOYEE_ID = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Accepts raw base64 or a data URL. Returns JPEG/PNG bytes or throws. */
export function decodeImage(value: unknown): Uint8Array {
  if (typeof value !== "string") throw new EnrollmentError(400, "Invalid image");
  const bytes = Buffer.from(value.replace(/^data:image\/[a-z]+;base64,/i, ""), "base64");
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) throw new EnrollmentError(400, "Invalid image size");
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (!jpeg && !png) throw new EnrollmentError(400, "Images must be JPEG or PNG");
  return new Uint8Array(bytes);
}

/** Returns the reasons a photo is unusable (empty array when it is good). */
async function checkImageQuality(bytes: Uint8Array): Promise<string[]> {
  const { FaceDetails = [] } = await rek().send(new DetectFacesCommand({ Image: { Bytes: bytes }, Attributes: ["ALL"] }));
  if (FaceDetails.length === 0) return ["no_face"];
  if (FaceDetails.length > 1) return ["multiple_faces"];
  const face = FaceDetails[0];
  const reasons: string[] = [];
  if ((face.Confidence ?? 0) < MIN_FACE_CONFIDENCE) reasons.push("low_confidence");
  if ((face.Quality?.Brightness ?? 0) < MIN_BRIGHTNESS) reasons.push("too_dark");
  if ((face.Quality?.Sharpness ?? 0) < MIN_SHARPNESS) reasons.push("blurry");
  const { Yaw = 0, Pitch = 0 } = face.Pose ?? {};
  if (Math.abs(Yaw) > MAX_POSE_DEGREES || Math.abs(Pitch) > MAX_POSE_DEGREES) reasons.push("not_frontal");
  if (face.FaceOccluded?.Value) reasons.push("occluded");
  if ((face.BoundingBox?.Width ?? 0) < MIN_FACE_WIDTH_RATIO) reasons.push("too_small");
  return reasons;
}

async function getEmployee(id: string): Promise<Employee> {
  const { Item } = await db().send(new GetCommand({ TableName: TABLES.employees, Key: { id } }));
  if (!Item) throw new EnrollmentError(404, "Employee not found");
  return Item as Employee;
}

async function saveEnrollment(id: string, enrollment: AttendanceEnrollment): Promise<void> {
  await db().send(
    new UpdateCommand({
      TableName: TABLES.employees,
      Key: { id },
      UpdateExpression: "SET attendanceEnrollment = :e",
      ConditionExpression: "attribute_exists(id)",
      ExpressionAttributeValues: { ":e": enrollment },
    }),
  );
}

type Actor = { id: string; name: string; email: string; roles: string[]; source: "web" };

async function audit(employeeId: string, eventType: string, summary: string, actor: Actor, details?: Record<string, unknown>) {
  const occurredAt = new Date().toISOString();
  try {
    await db().send(
      new PutCommand({
        TableName: TABLES.auditEvents,
        Item: { entityId: `employee#${employeeId}`, eventId: `${occurredAt}#${crypto.randomUUID()}`, occurredAt, eventType, summary, actor, details },
      }),
    );
  } catch (err) {
    // The enrollment itself already succeeded; do not fail the request over the log write.
    console.error("[attendance] audit write failed", err instanceof Error ? err.message : err);
  }
}

async function removeFromCollection(userId: string, faceIds: string[]): Promise<void> {
  if (userId) {
    try {
      await rek().send(new DeleteUserCommand({ CollectionId: COLLECTION_ID, UserId: userId }));
    } catch (err) {
      if ((err as { name?: string }).name !== "ResourceNotFoundException") throw err;
    }
  }
  if (faceIds.length > 0) await rek().send(new DeleteFacesCommand({ CollectionId: COLLECTION_ID, FaceIds: faceIds }));
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

export async function enrollEmployee(
  employeeId: string,
  images: unknown,
  consent: { accepted: unknown; version: unknown },
  actor: Actor,
): Promise<AttendanceEnrollment> {
  if (consent.accepted !== true || typeof consent.version !== "string" || !consent.version) {
    throw new EnrollmentError(400, "Consent is required");
  }
  if (!Array.isArray(images) || images.length < MIN_ENROLLMENT_IMAGES || images.length > MAX_ENROLLMENT_IMAGES) {
    throw new EnrollmentError(400, `Provide ${MIN_ENROLLMENT_IMAGES}-${MAX_ENROLLMENT_IMAGES} images`);
  }
  const photos = images.map(decodeImage);
  const employee = await getEmployee(employeeId);
  if (!employee.active) throw new EnrollmentError(409, "Employee is inactive");

  const issues: EnrollImageIssue[] = [];
  for (let index = 0; index < photos.length; index++) {
    const reasons = await checkImageQuality(photos[index]);
    if (reasons.length > 0) issues.push({ index, reasons });
  }
  if (issues.length > 0) throw new EnrollmentError(422, "Some photos are not usable", issues);

  // Index first so a failure leaves any previous enrollment untouched.
  const newFaceIds: string[] = [];
  const rollback = () => rek().send(new DeleteFacesCommand({ CollectionId: COLLECTION_ID, FaceIds: newFaceIds })).catch(() => undefined);
  try {
    for (let index = 0; index < photos.length; index++) {
      const { FaceRecords = [] } = await rek().send(
        new IndexFacesCommand({
          CollectionId: COLLECTION_ID,
          Image: { Bytes: photos[index] },
          ExternalImageId: employeeId,
          MaxFaces: 1,
          QualityFilter: "AUTO",
        }),
      );
      const faceId = FaceRecords[0]?.Face?.FaceId;
      if (!faceId) throw new EnrollmentError(422, "Some photos are not usable", [{ index, reasons: ["low_quality"] }]);
      newFaceIds.push(faceId);
    }
  } catch (err) {
    if (newFaceIds.length > 0) await rollback();
    throw err;
  }

  const previous = employee.attendanceEnrollment;
  if (previous?.faceIds?.length || previous?.rekognitionUserId) {
    await removeFromCollection(previous.rekognitionUserId, previous.faceIds ?? []);
  }

  try {
    try {
      await rek().send(new CreateUserCommand({ CollectionId: COLLECTION_ID, UserId: employeeId }));
    } catch (err) {
      if ((err as { name?: string }).name !== "ConflictException") throw err;
    }
    const result = await rek().send(new AssociateFacesCommand({ CollectionId: COLLECTION_ID, UserId: employeeId, FaceIds: newFaceIds }));
    // Faces that do not match the others are rejected: this catches photos of different people.
    if ((result.UnsuccessfulFaceAssociations ?? []).length > 0) {
      throw new EnrollmentError(422, "The photos do not appear to show the same person", [{ index: 0, reasons: ["different_person"] }]);
    }
  } catch (err) {
    await removeFromCollection(employeeId, newFaceIds).catch(() => undefined);
    throw err;
  }

  const now = new Date();
  const enrollment: AttendanceEnrollment = {
    status: "active",
    rekognitionUserId: employeeId,
    faceIds: newFaceIds,
    consentedAt: now.toISOString(),
    consentVersion: consent.version,
    consentedBy: actor.email || actor.name,
    enrolledAt: now.toISOString(),
    renewAfter: addMonths(now, RENEWAL_MONTHS).toISOString(),
  };
  await saveEnrollment(employeeId, enrollment);
  await audit(employeeId, "attendance.enrolled", `Face enrollment for ${employee.fullName}`, actor, {
    faceCount: newFaceIds.length,
    consentVersion: consent.version,
    reEnrollment: Boolean(previous),
  });
  return enrollment;
}

export async function deleteEnrollment(employeeId: string, actor: Actor): Promise<AttendanceEnrollment | null> {
  const employee = await getEmployee(employeeId);
  const previous = employee.attendanceEnrollment;
  if (!previous) return null;
  await removeFromCollection(previous.rekognitionUserId, previous.faceIds ?? []);
  // Keep the consent record as proof; drop everything that identifies a face.
  const revoked: AttendanceEnrollment = {
    status: "revoked",
    rekognitionUserId: "",
    faceIds: [],
    consentedAt: previous.consentedAt,
    consentVersion: previous.consentVersion,
    consentedBy: previous.consentedBy,
    enrolledAt: previous.enrolledAt,
    deletionRequestedAt: new Date().toISOString(),
  };
  await saveEnrollment(employeeId, revoked);
  await audit(employeeId, "attendance.enrollment_deleted", `Face data deleted for ${employee.fullName}`, actor, {
    faceCount: previous.faceIds?.length ?? 0,
  });
  return revoked;
}
