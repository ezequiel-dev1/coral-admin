"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ScanFace, Trash2 } from "lucide-react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { attendanceFetch as authedFetch } from "../lib/attendanceApi";
import type { Employee } from "../lib/dynamodb";
import {
  CONSENT_VERSION,
  MIN_ENROLLMENT_IMAGES,
  getEnrollmentStatus,
  type EnrollImageIssue,
} from "../lib/attendanceEnrollment";

const MAX_DIMENSION = 1024;
/** Time between automatic captures, so each frame differs slightly (head turn). */
/** Frames captured per scan. Two slightly different angles is the server minimum. */
const SCAN_FRAMES = MIN_ENROLLMENT_IMAGES;
const SCAN_INTERVAL_MS = 1600;
const SCAN_TIMEOUT_MS = 25000;
const MIN_FACE_WIDTH_RATIO = 0.25;

/** Browser face detector (Chromium). Absent elsewhere; the server still validates every photo. */
type BrowserFaceDetector = { detect: (source: CanvasImageSource) => Promise<Array<{ boundingBox: DOMRectReadOnly }>> };
function createFaceDetector(): BrowserFaceDetector | null {
  const Ctor = (window as unknown as { FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => BrowserFaceDetector }).FaceDetector;
  try {
    return Ctor ? new Ctor({ fastMode: true, maxDetectedFaces: 2 }) : null;
  } catch {
    return null;
  }
}

/** Downscale to keep the request small; face detection does not need more. */
function toJpegDataUrl(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.9);
}

type Props = {
  employee: Employee | null;
  onClose: () => void;
  /** Called after the enrollment changed so the list can reload. */
  onChanged: () => void | Promise<void>;
};

export function EmployeeAttendanceDialog({ employee, onClose, onChanged }: Props) {
  // Keyed by employee so form state starts fresh each time a different employee is opened.
  return employee ? <AttendanceForm key={employee.id} employee={employee} onClose={onClose} onChanged={onChanged} /> : null;
}

function AttendanceForm({ employee, onClose, onChanged }: Props & { employee: Employee }) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [shots, setShots] = useState(0);
  const [consent, setConsent] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<EnrollImageIssue[]>([]);
  const [scanning, setScanning] = useState(false);

  const stopCamera = useCallback(() => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setCameraOn(false);
  }, []);

  // Always release the camera when the dialog goes away.
  useEffect(() => stopCamera, [stopCamera]);

  const status = getEnrollmentStatus(employee);
  const enrollment = employee.attendanceEnrollment;
  const enrolled = status === "active" || status === "needs_renewal";
  const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : "—");

  async function startCamera() {
    setError("");
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 } }, audio: false });
      stream.current = media;
      setCameraOn(true);
      requestAnimationFrame(() => {
        if (video.current) {
          video.current.srcObject = media;
          void video.current.play();
        }
      });
    } catch {
      setError(t("employees.attCameraError"));
    }
  }

  async function startScan() {
    if (!consent) return;
    if (!stream.current) await startCamera();
    if (!stream.current) return;
    setShots(0);
    setIssues([]);
    setError("");
    setScanning(true);
  }

  async function call(path: string, init: RequestInit): Promise<Response | null> {
    setBusy(true);
    setError("");
    try {
      const res = await authedFetch(path, init);
      if (res.status === 403) {
        setError(t("employees.attForbidden"));
        return null;
      }
      return res;
    } catch {
      setError(t("employees.attGenericError"));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function enroll(images: string[]) {
    const res = await call(`/api/attendance/employees/${encodeURIComponent(employee.id)}/enroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ images, consentAccepted: consent, consentVersion: CONSENT_VERSION }),
    });
    if (!res) return;
    if (res.ok) {
      stopCamera();
      await onChanged();
      onClose();
      return;
    }
    setShots(0);
    const body = (await res.json().catch(() => ({}))) as { issues?: EnrollImageIssue[] };
    if (body.issues?.length) setIssues(body.issues);
    else setError(t("employees.attGenericError"));
  }

  async function deleteData() {
    if (!window.confirm(t("employees.attDeleteConfirm"))) return;
    const res = await call(`/api/attendance/employees/${encodeURIComponent(employee.id)}/biometric-enrollment`, { method: "DELETE" });
    if (!res) return;
    if (res.ok) {
      await onChanged();
      onClose();
    } else setError(t("employees.attGenericError"));
  }

  // Auto-capture: while scanning, grab a frame every SCAN_INTERVAL_MS once a single, large-enough face
  // is in view, then enroll with the captured frames. Frames stay in memory and are never shown or stored.
  useEffect(() => {
    if (!scanning) return;
    const detector = createFaceDetector();
    const startedAt = Date.now();
    const frames: string[] = [];
    let lastShot = 0;
    let running = false;
    let done = false;
    const timer = window.setInterval(async () => {
      const el = video.current;
      if (done || running || !el?.videoWidth) return;
      const now = Date.now();
      if (now - startedAt > SCAN_TIMEOUT_MS) {
        done = true;
        setScanning(false);
        setShots(0);
        setError(t("employees.attScanTimeout"));
        return;
      }
      if (now - lastShot < SCAN_INTERVAL_MS) return;
      running = true;
      try {
        if (detector) {
          const faces = await detector.detect(el);
          if (faces.length !== 1 || faces[0].boundingBox.width / el.videoWidth < MIN_FACE_WIDTH_RATIO) return;
        }
        lastShot = Date.now();
        frames.push(toJpegDataUrl(el, el.videoWidth, el.videoHeight));
        setShots(frames.length);
        if (frames.length >= SCAN_FRAMES) {
          done = true;
          setScanning(false);
          void enroll(frames);
        }
      } catch {
        // Detector hiccup: try again on the next tick.
      } finally {
        running = false;
      }
    }, 300);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          stopCamera();
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t("employees.attendanceTitle")}: {employee.fullName}
          </DialogTitle>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <Badge variant={status === "active" ? "secondary" : "outline"}>{t(`employees.attStatus_${status}`)}</Badge>
          {enrollment?.enrolledAt && status !== "revoked" && (
            <span className="text-sm text-[var(--text-muted)]">
              {t("employees.attEnrolledOn")} {formatDate(enrollment.enrolledAt)}
              {enrollment.renewAfter ? ` · ${t("employees.attRenewAfter")} ${formatDate(enrollment.renewAfter)}` : ""}
            </span>
          )}
        </div>
        {enrollment?.consentedAt && (
          <p className="text-sm text-[var(--text-muted)]">
            {t("employees.attConsentRecord")}: v{enrollment.consentVersion}, {formatDate(enrollment.consentedAt)}
            {enrollment.consentedBy ? `, ${t("employees.attConsentedBy")} ${enrollment.consentedBy}` : ""}
          </p>
        )}

        <p className="text-sm">{t("employees.attendanceIntro")}</p>

        <section className="grid gap-2">
          <h3 className="font-medium">{t("employees.attConsentTitle")}</h3>
          <p className="rounded-md border border-input p-3 text-sm">{t("employees.attConsentText")}</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            {t("employees.attConsentCheckbox")}
          </label>
        </section>

        <section className="grid gap-2">
          <p className="text-sm text-[var(--text-muted)]">{t("employees.attScanHint")}</p>
          {cameraOn && (
            <div className="relative">
              <video ref={video} className="max-h-72 w-full rounded-lg bg-black object-contain" playsInline muted />
              {(scanning || busy) && (
                <p className="absolute inset-x-0 bottom-2 mx-auto w-fit rounded-md bg-black/70 px-3 py-1 text-sm text-white" aria-live="polite">
                  {busy ? t("employees.attEnrolling") : t(`employees.attPrompt${Math.min(shots, 1)}`)}
                </p>
              )}
            </div>
          )}
          <div>
            <Button onClick={() => void startScan()} disabled={!consent || busy || scanning}>
              <ScanFace size={15} />{" "}
              {scanning || busy ? t("employees.attScanning") : enrolled ? t("employees.attReEnroll") : t("employees.attEnroll")}
            </Button>
          </div>
        </section>

        {issues.length > 0 && (
          <ul role="alert" className="list-disc pl-5 text-sm text-destructive">
            {issues.map((issue) => (
              <li key={issue.index}>
                {t("employees.attPhotoIssue", {
                  n: String(issue.index + 1),
                  reasons: issue.reasons.map((r) => t(`employees.attReason_${r}`)).join(", "),
                })}
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          {enrollment && enrollment.status !== "revoked" && enrollment.faceIds?.length > 0 && (
            <Button variant="outline" className="sm:mr-auto" onClick={() => void deleteData()} disabled={busy}>
              <Trash2 size={15} /> {t("employees.attDelete")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
