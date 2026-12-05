"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { attendanceFetch } from "../lib/attendanceApi";
import { ATTENDANCE_TZ, type AttendanceEventType, type WorkState } from "../lib/attendance";

type Person = { id: string; fullName: string; state: WorkState; allowed: AttendanceEventType[] };
type Phase = "searching" | "found" | "done";

const SCAN_INTERVAL_MS = 1500;
const FOUND_TIMEOUT_MS = 30 * 1000;
const DONE_MS = 5 * 1000;
const MAX_DIMENSION = 640;

function frameOf(video: HTMLVideoElement): string {
  const scale = Math.min(1, MAX_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** Full-screen page: watches the camera, finds the enrolled employee, then lets them clock in or out. */
export function FaceClockPage({ onClose }: { onClose: () => void }) {
  const { t, lang } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const inflight = useRef(false);
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<Phase>("searching");
  const [person, setPerson] = useState<Person | null>(null);
  const [done, setDone] = useState<{ type: AttendanceEventType; occurredAt: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 } }, audio: false });
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream.current = media;
        if (video.current) {
          video.current.srcObject = media;
          await video.current.play();
        }
        setReady(true);
      } catch {
        if (!cancelled) setError(t("attendance.faceCameraError"));
      }
    })();
    return () => {
      cancelled = true;
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const backToSearching = useCallback(() => {
    setPerson(null);
    setDone(null);
    setPhase("searching");
  }, []);

  // Look for a face every SCAN_INTERVAL_MS, one request at a time.
  useEffect(() => {
    if (phase !== "searching" || !ready) return;
    const timer = window.setInterval(async () => {
      const el = video.current;
      if (inflight.current || !el?.videoWidth) return;
      inflight.current = true;
      try {
        const res = await attendanceFetch("/api/attendance/identify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image: frameOf(el) }),
        });
        if (!res.ok) {
          setError(t("attendance.faceError"));
          return;
        }
        setError("");
        const { employee } = (await res.json()) as { employee: Person | null };
        if (employee) {
          setPerson(employee);
          setPhase("found");
        }
      } catch {
        setError(t("attendance.faceError"));
      } finally {
        inflight.current = false;
      }
    }, SCAN_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [phase, ready, t]);

  useEffect(() => {
    if (phase === "searching") return;
    const timer = window.setTimeout(backToSearching, phase === "found" ? FOUND_TIMEOUT_MS : DONE_MS);
    return () => window.clearTimeout(timer);
  }, [phase, backToSearching]);

  async function press(type: AttendanceEventType) {
    if (!person) return;
    setBusy(true);
    setError("");
    try {
      const res = await attendanceFetch("/api/attendance/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId: person.id, type, via: "face" }),
      });
      if (res.ok) {
        const { event } = (await res.json()) as { event: { type: AttendanceEventType; occurredAt: string } };
        setDone({ type: event.type, occurredAt: event.occurredAt });
        setPhase("done");
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(res.status === 409 && body.error ? body.error : t("attendance.clockError"));
      backToSearching();
    } catch {
      setError(t("attendance.clockError"));
      backToSearching();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border px-6 py-4">
        <h1 className="text-2xl font-semibold">{t("attendance.faceTitle")}</h1>
        <Button variant="outline" size="icon" onClick={onClose} aria-label={t("attendance.faceClose")} title={t("attendance.faceClose")}>
          <X />
        </Button>
      </header>

      <div className="mx-auto grid w-full max-w-5xl flex-1 gap-6 p-6 md:grid-cols-2">
        <div className="relative overflow-hidden rounded-2xl bg-black">
          <video ref={video} className="h-full max-h-[70vh] w-full -scale-x-100 object-cover" playsInline muted />
          {phase === "searching" && ready && (
            <p className="absolute inset-x-0 bottom-3 mx-auto w-fit rounded-md bg-black/70 px-3 py-1 text-sm text-white" aria-live="polite">
              {t("attendance.faceLooking")}
            </p>
          )}
        </div>

        <div className="flex flex-col justify-center gap-4">
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {phase === "searching" && <p className="text-xl text-[var(--text-muted)]">{t("attendance.faceHint")}</p>}

          {phase === "found" && person && (
            <>
              <h2 className="text-4xl font-semibold">{person.fullName}</h2>
              <div>
                <Badge variant={person.state === "working" ? "default" : "secondary"}>{t(`attendance.status_${person.state}`)}</Badge>
              </div>
              <div className="flex flex-wrap gap-3">
                {person.allowed.map((type) => (
                  <Button key={type} size="lg" className="h-16 px-8 text-xl" variant={type === "clock_in" || type === "clock_out" ? "default" : "outline"} disabled={busy} onClick={() => void press(type)}>
                    {t(`attendance.type_${type}`)}
                  </Button>
                ))}
              </div>
              <Button variant="ghost" className="w-fit" onClick={backToSearching} disabled={busy}>
                {t("attendance.faceNotYou")}
              </Button>
            </>
          )}

          {phase === "done" && person && done && (
            <div className="flex flex-col items-start gap-3">
              <span className="flex h-20 w-20 items-center justify-center rounded-full bg-green-600 text-white">
                <Check size={44} />
              </span>
              <h2 className="text-4xl font-semibold">{person.fullName}</h2>
              <p className="text-2xl">
                {t(`attendance.type_${done.type}`)} ·{" "}
                {new Date(done.occurredAt).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", timeZone: ATTENDANCE_TZ })}
              </p>
              <Button variant="outline" onClick={backToSearching}>
                {t("attendance.faceNext")}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
