"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, ImagePlus, Trash2, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "../i18n/LanguageProvider";
import { getObjectUrl } from "../lib/receipts";

const MAX_SIDE = 800;

/** Scales the picture down and re-encodes it as JPEG. Returns the original file if the browser can't decode it. */
async function normalizePhoto(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    return blob ? new File([blob], "foto.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

type Props = {
  /** S3 key of the photo already saved for the employee, if any. */
  photoKey?: string;
  /** Photo chosen in this session and not uploaded yet. */
  pendingFile: File | null;
  /** Called with a new photo, or null to remove the current one. */
  onChange: (file: File | null) => void;
};

/**
 * Employee ID-badge photo. Accepts an attached file, a pasted image, or a picture
 * taken with the camera: the device's native camera on touch devices, a live
 * preview with a capture button on desktops that have a webcam.
 */
export function EmployeePhotoField({ photoKey, pendingFile, onChange }: Props) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState<{ key: string; url: string } | null>(null);
  // Only rendered inside the open dialog, so these browser checks never run during SSR.
  const [isTouch] = useState(() => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);
  const [hasWebcam] = useState(() => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia);
  const [cameraOn, setCameraOn] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const captureInput = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    if (!photoKey) return;
    let cancelled = false;
    getObjectUrl(photoKey)
      .then((url) => !cancelled && setSaved({ key: photoKey, url }))
      .catch((err) => console.error("Failed to load employee photo:", err));
    return () => {
      cancelled = true;
    };
  }, [photoKey]);

  const pendingUrl = useMemo(() => (pendingFile ? URL.createObjectURL(pendingFile) : ""), [pendingFile]);
  useEffect(() => () => (pendingUrl ? URL.revokeObjectURL(pendingUrl) : undefined), [pendingUrl]);

  async function accept(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError(t("employees.photoNotImage"));
      return;
    }
    setError("");
    stopCamera();
    onChangeRef.current(await normalizePhoto(file));
  }

  // Paste an image (screenshot or copied picture) anywhere while the form is open.
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
      if (!file) return;
      e.preventDefault();
      void accept(file);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopCamera() {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setCameraOn(false);
  }
  useEffect(() => stopCamera, []);

  async function startCamera() {
    setError("");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      setCameraOn(true);
      requestAnimationFrame(async () => {
        if (video.current && stream.current) {
          video.current.srcObject = stream.current;
          await video.current.play().catch(() => undefined);
        }
      });
    } catch {
      stopCamera();
      setError(t("employees.cameraUnavailable"));
    }
  }

  function snapshot() {
    const source = video.current;
    if (!source?.videoWidth) {
      setError(t("employees.cameraWait"));
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    canvas.getContext("2d")?.drawImage(source, 0, 0);
    canvas.toBlob(
      (blob) => blob && void accept(new File([blob], "foto.jpg", { type: "image/jpeg" })),
      "image/jpeg",
      0.92,
    );
  }

  const previewUrl = pendingFile ? pendingUrl : saved && saved.key === photoKey ? saved.url : "";
  const hasPhoto = !!pendingFile || !!photoKey;

  return (
    <div className="grid gap-2">
      <div className="grid gap-2">
        <div
          className="flex h-40 w-full items-center justify-center overflow-hidden rounded-lg border border-input bg-muted/30"
          tabIndex={0}
          role="img"
          aria-label={t("employees.photo")}
        >
          {cameraOn ? (
            <video ref={video} className="h-full w-full -scale-x-100 object-cover" playsInline muted />
          ) : previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewUrl} alt={t("employees.photo")} className="h-full w-full object-cover" />
          ) : (
            <User size={40} className="text-[var(--text-muted)]" />
          )}
        </div>
        <div className="grid min-w-0 content-start gap-2">
          <div className="flex w-full items-stretch gap-2 [&_button]:h-11 [&_button]:flex-1 [&_svg]:!size-6" style={{ flexDirection: "row" }}>
            {cameraOn ? (
              <>
                <Button type="button" size="icon" onClick={snapshot} aria-label={t("employees.capturePhoto")} title={t("employees.capturePhoto")}>
                  <Camera />
                </Button>
                <Button type="button" variant="outline" size="icon" onClick={stopCamera} aria-label={t("employees.cancel")} title={t("employees.cancel")}>
                  <X />
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="outline" size="icon" onClick={() => fileInput.current?.click()} aria-label={t("employees.attachPhoto")} title={t("employees.attachPhoto")}>
                  <ImagePlus />
                </Button>
                {(isTouch || hasWebcam) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => (isTouch ? captureInput.current?.click() : void startCamera())}
                    aria-label={t("employees.takePhoto")}
                    title={t("employees.takePhoto")}
                  >
                    <Camera />
                  </Button>
                )}
                {hasPhoto && (
                  <Button type="button" variant="ghost" size="icon" onClick={() => onChange(null)} aria-label={t("employees.removePhoto")} title={t("employees.removePhoto")}>
                    <Trash2 />
                  </Button>
                )}
              </>
            )}
          </div>
          {pendingFile && <p className="text-xs text-[var(--text-muted)]">{t("employees.pendingUpload")}</p>}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void accept(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={captureInput}
        type="file"
        accept="image/*"
        capture="user"
        className="hidden"
        onChange={(e) => {
          void accept(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
