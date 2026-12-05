import { RekognitionClient, SearchFacesByImageCommand } from "@aws-sdk/client-rekognition";
import { allowedTypes, stateAfter } from "./attendance";
import { getActiveEmployee, lastEventOf, type EmployeeClockState } from "./attendance-events-server";
import { decodeImage, EnrollmentError } from "./attendance-server";

const COLLECTION_ID = process.env.ATTENDANCE_COLLECTION_ID ?? "coral-attendance-uat";
/** Starting value; tune during the pilot. Rekognition suggests 99 for identity decisions, 90 is the minimum we accept. */
const MATCH_THRESHOLD = Number(process.env.ATTENDANCE_MATCH_THRESHOLD ?? 95);

let rekognition: RekognitionClient | null = null;
const rek = () => (rekognition ??= new RekognitionClient({ region: "us-east-1" }));


/**
 * Face-only lookup of the enrolled employee in one camera frame. Returns null when there is no face,
 * no confident match, or two different employees match (ambiguous). Nothing is stored.
 *
 * There is no liveness check: a photo of an enrolled person could match. That is acceptable only while
 * a manager is watching the screen. Add Face Liveness before this is used unattended.
 */
export async function identifyEmployee(image: unknown): Promise<(EmployeeClockState & { similarity: number }) | null> {
  const bytes = decodeImage(image);
  let matches;
  try {
    const result = await rek().send(
      new SearchFacesByImageCommand({ CollectionId: COLLECTION_ID, Image: { Bytes: bytes }, MaxFaces: 5, FaceMatchThreshold: MATCH_THRESHOLD }),
    );
    matches = result.FaceMatches ?? [];
  } catch (err) {
    // "There are no faces in the image" is the normal case while someone walks up to the camera.
    if ((err as { name?: string }).name === "InvalidParameterException") return null;
    throw err;
  }
  const best = new Map<string, number>();
  for (const m of matches) {
    const id = m.Face?.ExternalImageId;
    if (id) best.set(id, Math.max(best.get(id) ?? 0, m.Similarity ?? 0));
  }
  if (best.size !== 1) return null;
  const [[employeeId, similarity]] = [...best.entries()];
  try {
    const employee = await getActiveEmployee(employeeId);
    if (employee.attendanceEnrollment?.status !== "active" && employee.attendanceEnrollment?.status !== "needs_renewal") return null;
    const last = (await lastEventOf(employeeId))?.type;
    return { id: employee.id, fullName: employee.fullName, state: stateAfter(last), allowed: allowedTypes(last), similarity: Math.round(similarity * 10) / 10 };
  } catch (err) {
    if (err instanceof EnrollmentError) return null;
    throw err;
  }
}
