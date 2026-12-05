import type { AttendanceEnrollment, Employee } from "./dynamodb";

/**
 * Version of the consent text shown at enrollment (see employees.attendance.consentText).
 * Bump it whenever the wording changes. The wording is a placeholder until counsel approves it.
 */
export const CONSENT_VERSION = "2026-draft-1";
export const MIN_ENROLLMENT_IMAGES = 2;
export const MAX_ENROLLMENT_IMAGES = 3;
/** Re-enrollment is requested this many months after enrolling. */
export const RENEWAL_MONTHS = 12;

export type EnrollmentStatus = AttendanceEnrollment["status"];

/** Effective status: an active enrollment past its renewal date reads as needing renewal. */
export function getEnrollmentStatus(e: Pick<Employee, "attendanceEnrollment">, now = new Date()): EnrollmentStatus {
  const enrollment = e.attendanceEnrollment;
  if (!enrollment) return "not_enrolled";
  if (enrollment.status === "active" && enrollment.renewAfter && new Date(enrollment.renewAfter) <= now) {
    return "needs_renewal";
  }
  return enrollment.status;
}

export type EnrollImageIssue = { index: number; reasons: string[] };
