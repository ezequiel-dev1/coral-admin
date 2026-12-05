# Attendance with AWS Rekognition

## Recommended direction

Build attendance as a shared kiosk with Amazon Rekognition Face Liveness and face matching. Each clock event captures a live selfie, checks that it is not a photo/video spoof, identifies or verifies the enrolled employee, and writes an immutable attendance event.

Use the safer production flow:

1. The employee enters a short PIN or scans an employee QR code.
2. Face Liveness verifies a real person is present.
3. Rekognition `CompareFaces` performs a one-to-one verification against that employee's enrollment.
4. The backend validates the attendance state and records the event.

Face-only `SearchFacesByImage` can be supported as a controlled convenience mode, but should not be the sole payroll authority because one-to-one matching has a lower false-match risk.

## Product scope

### Employee enrollment

Extend the existing Employees page with an **Attendance & Face Enrollment** panel.

- Status: not enrolled, active, revoked, or needs renewal.
- Administrator-only enrollment and deletion.
- Present consent text and record its version, consent timestamp, and administrator.
- Capture 2-3 high-quality enrollment images; reject multiple faces, poor lighting, or occlusion.
- Create a Rekognition face collection per environment:
  - `coral-attendance-uat`
  - `coral-attendance-production`
- Index approved enrollment images using the employee ID as `ExternalImageId`.
- Support re-enrollment, deactivation, deletion, and a retention/deletion date.

Rekognition collections retain facial feature vectors, rather than source image bytes. Treat those vectors as highly sensitive biometric data.

### Attendance kiosk

Create a full-screen, tablet-friendly page separate from the admin dashboard.

```text
Employee chooses event
  -> PIN/QR identification
  -> liveness challenge
  -> face verification
  -> server validates state
  -> confirmation screen with local time
```

Supported event types:

- Clock in
- Clock out
- Break start
- Break end

Kiosk requirements:

- Spanish-first UI with English available.
- Camera permission and positioning/lighting guidance.
- Retry flow, accessibility support, and an audited manual fallback.
- No source selfie retained after successful processing by default.
- Rate limits, duplicate-event protection, and cooldown after repeated failures.
- Failed biometric attempts are security telemetry, never automatic payroll penalties.

### Admin attendance page

Add an **Attendance** navigation item for Administrators and Managers.

- Today view: expected staff, present, late, on break, missing check-out, and absent.
- Live event log with employee, event type, source, kiosk, confidence band, and overrides.
- Filters by date, employee, position, and status.
- Employee detail timeline with hours, breaks, late arrivals, and exceptions.
- Exception queue for missing events, duplicates, failed checks, and pending manual corrections.
- Non-attendance records: day off, vacation, sick leave, approved absence, unpaid absence, holiday, and business closure.
- CSV export for payroll, with a locked pay-period approval snapshot.

### Reports

- Daily staffing and attendance summary.
- Weekly/pay-period hours by employee.
- Late arrival, early departure, and absence report.
- Break compliance and missing-punch report.
- Manager-adjustment audit report.
- Payroll export of regular hours, overtime candidates, paid leave, and unpaid absences.

Keep payroll calculations reviewable by a manager in the first release. Do not automatically apply salary deductions from biometric results.

## AWS architecture

| Area | AWS service | Responsibility |
| --- | --- | --- |
| Identity/liveness | Amazon Rekognition Face Liveness | Detect replay and presentation spoofing |
| Face verification | Rekognition Collection + `CompareFaces` | Verify enrolled employee |
| Optional face-only lookup | Rekognition Collection + `SearchFacesByImage` | Identify employee from an image |
| UI capture | Amplify React FaceLivenessDetector | Secure camera/liveness interaction |
| Backend | Existing API Gateway + Lambda | Sessions, match, validation, event writes |
| Data | DynamoDB | Events, days, schedules, exceptions, enrollment metadata |
| Sensitive media | Dedicated encrypted S3 bucket, only if required | Audit images with strict lifecycle |
| Encryption | AWS KMS | Encrypt sensitive data where retained |
| Audit | Existing audit events + CloudWatch | Enrollment, deletion, overrides, and access |

### Security boundary

Attendance writes and all Rekognition operations must be server-side Lambda calls. Do not expose Rekognition, biometric records, or attendance-write permissions to browser credentials. The kiosk should receive only a narrow, short-lived session capability.

## Data model

Create these DynamoDB tables in UAT and production.

| Table | Key design | Purpose |
| --- | --- | --- |
| `coral-*-attendance-events` | `employeeId` + `occurredAt`; GSI by `businessDate` | Immutable clock/break/manual events |
| `coral-*-attendance-days` | `employeeId` + `businessDate`; GSI by date/status | Derived daily status and calculated totals |
| `coral-*-attendance-exceptions` | `businessDate` + `exceptionId` | Review queue and corrective actions |
| `coral-*-attendance-schedules` | `employeeId` + `businessDate` | Planned shifts and approved non-attendance |

Extend `Employee` with enrollment metadata only; do not retain raw biometric media or complete Rekognition responses in the employee record.

```ts
attendanceEnrollment: {
  status: "not_enrolled" | "active" | "revoked" | "needs_renewal";
  rekognitionUserId: string;
  faceIds: string[];
  consentedAt: string;
  consentVersion: string;
  enrolledAt?: string;
  deletionRequestedAt?: string;
}
```

## API plan

Add Lambda-backed routes:

```text
POST   /api/attendance/liveness/session
POST   /api/attendance/clock
GET    /api/attendance/today
GET    /api/attendance/events
GET    /api/attendance/report
POST   /api/attendance/employees/{id}/enroll
DELETE /api/attendance/employees/{id}/biometric-enrollment
POST   /api/attendance/exceptions/{id}/resolve
POST   /api/attendance/manual-event
POST   /api/attendance/non-attendance
```

Authorization:

- Kiosk: narrowly scoped kiosk credential/session only.
- Managers: view attendance and propose corrections.
- Administrators: manage enrollment, schedules, retention, and final corrections.
- Lambda IAM: only the needed Rekognition actions, including face liveness sessions/results and collection index/search/delete actions.

## Business rules

Initial defaults to validate with operations:

- Timezone: `America/Tijuana`.
- Business day: 04:00 to 03:59, supporting closing shifts.
- No second `clock_in` while an employee is clocked in.
- No `clock_out` without an open attendance session.
- First successful request is the event; retries are not payroll events.
- Match and liveness thresholds are configurable and validated during a pilot.
- Manual corrections require a reason, actor, timestamp, and original event reference.
- Enrollment renewal and deletion run on a defined retention schedule.

## Rollout plan

### 1. Discovery and policy

- Confirm locations, shift/break rules, overtime/payroll policy, absence types, and manager roles.
- Obtain legal/privacy review for biometric processing and a non-biometric alternative.
- Approve privacy notice, consent wording, access model, and retention period.

### 2. Infrastructure and backend

- Add Terraform tables, Rekognition collections, Lambda IAM, KMS, APIs, audit controls, and S3 lifecycle policy if audit images are retained.
- Implement all environment resources for UAT and production.

### 3. Enrollment

- Implement the employee enrollment screen and consent audit trail.
- Pilot with a small voluntary group under varied lighting, devices, glasses/facial hair, and connectivity conditions.

### 4. Kiosk and event engine

- Implement PIN/QR plus liveness plus one-to-one verification.
- Build idempotent event writes, kiosk restrictions, retry behavior, and manual fallback.

### 5. Admin operations

- Implement daily view, logs, schedules/non-attendance, exceptions, corrections, and exports.

### 6. Payroll pilot

- Run attendance in parallel with the current process for at least two pay periods.
- Measure false rejects, false matches, manual corrections, and kiosk downtime.
- Tune thresholds before payroll relies on exports.

### 7. Production launch

- Train managers and staff.
- Publish the manual alternative clock-in method.
- Enable retention/deletion automation and periodic access/threshold review.

## Privacy and effectiveness guardrails

Facial biometric attendance is sensitive personal-data processing. Obtain Mexican employment and privacy counsel approval for consent, notice, retention, deletion, and the alternative attendance method before launch.

Face Liveness returns a probabilistic score. Lighting, camera quality, occlusion, head pose, and device characteristics affect results. Calibrate thresholds using a representative staff pilot; do not treat a face match as infallible.

## References

- [AWS: Programming the Face Liveness APIs](https://docs.aws.amazon.com/rekognition/latest/dg/face-liveness-programming-api.html)
- [AWS: Managing face collections](https://docs.aws.amazon.com/rekognition/latest/dg/managing-face-collections.html)
- [AWS: Rekognition Face Liveness service card](https://docs.aws.amazon.com/ai/responsible-ai/rekognition-face-liveness/overview.html)
- [Mexico: Ley Federal de Protección de Datos Personales en Posesión de los Particulares](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf)
