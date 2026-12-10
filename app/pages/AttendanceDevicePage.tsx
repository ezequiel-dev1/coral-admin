"use client";
import { FormEvent, useId, useState } from "react";
import { Check, CircleCheck, CircleX, Info, LoaderCircle, X } from "lucide-react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authedFetch } from "../lib/apiFetch";

type ProbeResult = {
  ok: boolean;
  host: string;
  port: number;
  latencyMs?: number;
  /** Machine-readable failure reason from the probe route; translated here. */
  code?: "forbidden" | "invalidInput" | "timeout" | "unreachable";
};

type StepState = "pending" | "done" | "failed";

const STEPS = [1, 2, 3] as const;

export function AttendanceDevicePage() {
  const { t } = useTranslation();
  const uid = useId();
  const [host, setHost] = useState("");
  const [port, setPort] = useState("4370");
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [testing, setTesting] = useState(false);

  async function testConnection(event: FormEvent) {
    event.preventDefault();
    setTesting(true);
    setResult(null);
    try {
      const response = await authedFetch("/api/attendance-device/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ host: host.trim(), port: Number(port) }),
      });
      setResult((await response.json()) as ProbeResult);
    } catch {
      setResult({ ok: false, host, port: Number(port), code: "unreachable" });
    } finally {
      setTesting(false);
    }
  }

  // Only the network step can be checked from this page; the others are future work.
  const stepState = (step: number): StepState => {
    if (step !== 1 || !result) return "pending";
    return result.ok ? "done" : "failed";
  };

  return (
    <div className="page device-page">
      <div className="page-header">
        <div>
          <h1>{t("attendanceDevice.title")}</h1>
          <p className="page-subtitle">{t("attendanceDevice.subtitle")}</p>
        </div>
        <Badge variant="outline">{t("attendanceDevice.model")}</Badge>
      </div>

      <div className="device-grid">
        <section className="device-card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("attendanceDevice.connectEyebrow")}</p>
              <h2>{t("attendanceDevice.connectTitle")}</h2>
              <p>{t("attendanceDevice.connectHint")}</p>
            </div>
          </div>

          <form onSubmit={testConnection} className="device-form">
            <div className="device-field">
              <Label htmlFor={`${uid}-host`}>{t("attendanceDevice.host")}</Label>
              <Input id={`${uid}-host`} value={host} onChange={(e) => setHost(e.target.value)} placeholder={t("attendanceDevice.hostPlaceholder")} inputMode="decimal" autoComplete="off" required />
            </div>
            <div className="device-field device-field-port">
              <Label htmlFor={`${uid}-port`}>{t("attendanceDevice.port")}</Label>
              <Input id={`${uid}-port`} value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" required />
            </div>
            <Button type="submit" disabled={testing || !host.trim()}>
              {testing && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
              {testing ? t("attendanceDevice.testing") : t("attendanceDevice.test")}
            </Button>
          </form>

          {result && (
            <div className={`device-result ${result.ok ? "is-success" : "is-error"}`} role="status">
              {result.ok ? <CircleCheck size={18} /> : <CircleX size={18} />}
              <div>
                <strong>{result.ok ? t("attendanceDevice.reachable") : t("attendanceDevice.notReachable")}</strong>
                <p>
                  {result.ok
                    ? t("attendanceDevice.reachableDetail", { host: result.host, port: String(result.port), ms: String(result.latencyMs ?? 0) })
                    : t(`attendanceDevice.error_${result.code ?? "unreachable"}`)}
                </p>
              </div>
            </div>
          )}

          <p className="device-footnote">{t("attendanceDevice.footnote")}</p>
        </section>

        <section className="device-card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("attendanceDevice.stepsEyebrow")}</p>
              <h2>{t("attendanceDevice.nextTitle")}</h2>
            </div>
          </div>
          <ol className="device-steps">
            {STEPS.map((step) => {
              const state = stepState(step);
              return (
                <li key={step} className={`device-step is-${state}`}>
                  <span className="device-step-marker" aria-hidden>
                    {state === "done" ? <Check size={14} /> : state === "failed" ? <X size={14} /> : step}
                  </span>
                  <div>
                    <div className="device-step-title">
                      <strong>{t(`attendanceDevice.step${step}Title`)}</strong>
                      <span className={`status ${state === "done" ? "status-active" : state === "failed" ? "status-overdue" : "status-inactive"}`}>
                        {t(`attendanceDevice.stepState_${state}`)}
                      </span>
                    </div>
                    <p>{t(`attendanceDevice.step${step}Body`)}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      </div>

      <aside className="device-note">
        <Info size={18} aria-hidden />
        <div>
          <strong>{t("attendanceDevice.boundaryTitle")}</strong>
          <p>{t("attendanceDevice.boundaryBody")}</p>
        </div>
      </aside>
    </div>
  );
}
