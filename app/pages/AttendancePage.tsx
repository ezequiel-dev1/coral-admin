"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, RefreshCw } from "lucide-react";
import { useTranslation } from "../i18n/LanguageProvider";
import { useAuth } from "../auth/AuthProvider";
import { CoralDataGrid, ColumnDef } from "@/components/ui/data-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { attendanceFetch as authedFetch } from "../lib/attendanceApi";
import { fetchEmployees, type Employee } from "../lib/dynamodb";
import {
  ATTENDANCE_EVENT_TYPES,
  ATTENDANCE_TZ,
  businessDateOf,
  shiftDate,
  summarizeDay,
  type AttendanceEvent,
  type AttendanceEventType,
  type DaySummary,
  type WorkState,
} from "../lib/attendance";

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type ClockState = { id: string; fullName: string; state: WorkState; allowed: AttendanceEventType[] };
type DayRow = DaySummary & { fullName: string; position: string };
type LogRow = AttendanceEvent & { fullName: string };

const timeOf = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: ATTENDANCE_TZ }) : "—";

const hoursOf = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;

/** `datetime-local` value (browser time zone) for "now". */
function nowInputValue(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export function AttendancePage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canEdit = user?.groups?.some((g) => g === "Administrator" || g === "Overlord") ?? false;
  const [date, setDate] = useState(() => businessDateOf(new Date()));
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [events, setEvents] = useState<AttendanceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showManual, setShowManual] = useState(false);
  const [clock, setClock] = useState<ClockState[]>([]);
  const [clockBusy, setClockBusy] = useState("");
  const [clockError, setClockError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [people, res, stateRes] = await Promise.all([
        fetchEmployees(),
        authedFetch(`/api/attendance/events?date=${date}`),
        authedFetch("/api/attendance/state"),
      ]);
      if (!res.ok || !stateRes.ok) throw new Error(String(res.status));
      setEmployees(people);
      setEvents(((await res.json()) as { events: AttendanceEvent[] }).events);
      setClock(((await stateRes.json()) as { employees: ClockState[] }).employees);
    } catch {
      setError(t("attendance.loadError"));
    } finally {
      setLoading(false);
    }
  }, [date, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function press(employeeId: string, type: AttendanceEventType) {
    setClockBusy(employeeId);
    setClockError("");
    try {
      const res = await authedFetch("/api/attendance/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId, type }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setClockError(res.status === 409 && body.error ? body.error : t("attendance.clockError"));
      }
      await load();
    } catch {
      setClockError(t("attendance.clockError"));
    } finally {
      setClockBusy("");
    }
  }

  const names = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const dayRows: DayRow[] = useMemo(
    () =>
      employees
        .filter((e) => e.active || events.some((ev) => ev.employeeId === e.id))
        .map((e) => ({ ...summarizeDay(e.id, events), fullName: e.fullName, position: e.position })),
    [employees, events],
  );

  const logRows: LogRow[] = useMemo(
    () => events.map((e) => ({ ...e, fullName: names.get(e.employeeId)?.fullName ?? e.employeeId })),
    [events, names],
  );

  const count = (status: DayRow["status"]) => dayRows.filter((r) => r.status === status).length;

  const dayColumns: ColumnDef<DayRow, unknown>[] = useMemo(
    () => [
      { accessorKey: "fullName", header: t("attendance.employee"), size: 220 },
      { accessorKey: "position", header: t("attendance.position"), size: 160 },
      {
        accessorKey: "status",
        header: t("attendance.status"),
        size: 130,
        meta: { filterVariant: "checkbox", filterLabel: (v: string) => t(`attendance.status_${v}`) },
        cell: ({ getValue }) => {
          const status = getValue() as DayRow["status"];
          return <Badge variant={status === "working" ? "default" : status === "absent" ? "outline" : "secondary"}>{t(`attendance.status_${status}`)}</Badge>;
        },
      },
      { id: "firstIn", header: t("attendance.firstIn"), size: 100, accessorFn: (r) => timeOf(r.firstIn) },
      { id: "lastEvent", header: t("attendance.lastEvent"), size: 100, accessorFn: (r) => timeOf(r.lastEvent) },
      { id: "worked", header: t("attendance.worked"), size: 100, accessorFn: (r) => (r.status === "absent" ? "—" : hoursOf(r.workedMinutes)) },
      { id: "breaks", header: t("attendance.breaks"), size: 100, accessorFn: (r) => (r.status === "absent" ? "—" : hoursOf(r.breakMinutes)) },
    ],
    [t],
  );

  const logColumns: ColumnDef<LogRow, unknown>[] = useMemo(
    () => [
      { id: "time", header: t("attendance.time"), size: 100, accessorFn: (r) => timeOf(r.occurredAt) },
      { accessorKey: "fullName", header: t("attendance.employee"), size: 220 },
      {
        accessorKey: "type",
        header: t("attendance.event"),
        size: 140,
        meta: { filterVariant: "checkbox", filterLabel: (v: string) => t(`attendance.type_${v}`) },
        cell: ({ getValue }) => t(`attendance.type_${getValue() as string}`),
      },
      {
        accessorKey: "source",
        header: t("attendance.source"),
        size: 110,
        cell: ({ getValue }) => t(`attendance.source_${getValue() as string}`),
      },
      { accessorKey: "recordedBy", header: t("attendance.recordedBy"), size: 200 },
      { accessorKey: "reason", header: t("attendance.reason"), size: 260 },
    ],
    [t],
  );

  return (
    <div className="page">
      <div className="page-header flex items-center justify-between">
        <div>
          <h1>{t("attendance.title")}</h1>
          <p className="page-subtitle">{t("attendance.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2" style={{ flexDirection: "row" }}>
          <Button variant="outline" size="icon" onClick={() => setDate(shiftDate(date, -1))} aria-label={t("attendance.previousDay")}>
            <ChevronLeft />
          </Button>
          <Input type="date" className="w-40" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <Button variant="outline" size="icon" onClick={() => setDate(shiftDate(date, 1))} aria-label={t("attendance.nextDay")}>
            <ChevronRight />
          </Button>
          <Button variant="outline" onClick={() => setDate(businessDateOf(new Date()))}>
            {t("attendance.today")}
          </Button>
          <Button variant="outline" size="icon" onClick={() => void load()} aria-label={t("attendance.refresh")} title={t("attendance.refresh")}>
            <RefreshCw />
          </Button>
          {canEdit && (
            <Button onClick={() => setShowManual(true)}>
              <Plus data-icon="inline-start" />
              {t("attendance.addManual")}
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <h2 className="mb-1 text-lg font-semibold">{t("attendance.clockTitle")}</h2>
      <p className="mb-2 text-sm text-[var(--text-muted)]">{t("attendance.clockHint")}</p>
      {clockError && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {clockError}
        </p>
      )}
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {clock.map((e) => (
          <div key={e.id} className="rounded-lg border border-input p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{e.fullName}</span>
              <Badge variant={e.state === "working" ? "default" : "secondary"}>{t(`attendance.status_${e.state}`)}</Badge>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {e.allowed.map((type) => (
                <Button
                  key={type}
                  size="sm"
                  variant={type === "clock_in" || type === "clock_out" ? "default" : "outline"}
                  disabled={clockBusy !== ""}
                  onClick={() => void press(e.id, type)}
                >
                  {t(`attendance.type_${type}`)}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(["working", "on_break", "done", "absent"] as const).map((status) => (
          <div key={status} className="rounded-lg border border-input p-3">
            <div className="text-2xl font-semibold">{count(status)}</div>
            <div className="text-sm text-[var(--text-muted)]">{t(`attendance.summary_${status}`)}</div>
          </div>
        ))}
      </div>

      <h2 className="mb-2 text-lg font-semibold">{t("attendance.dayView")}</h2>
      <CoralDataGrid data={dayRows} columns={dayColumns} loading={loading} height={420} defaultPageSize={100} defaultSorting={[{ id: "fullName", desc: false }]} />

      <h2 className="mb-2 mt-6 text-lg font-semibold">{t("attendance.eventLog")}</h2>
      <CoralDataGrid data={logRows} columns={logColumns} loading={loading} height={380} defaultPageSize={100} defaultSorting={[{ id: "time", desc: true }]} />

      {canEdit && (
        <ManualEventDialog
          open={showManual}
          employees={employees.filter((e) => e.active)}
          onClose={() => setShowManual(false)}
          onSaved={async () => {
            setShowManual(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

function ManualEventDialog({
  open,
  employees,
  onClose,
  onSaved,
}: {
  open: boolean;
  employees: Employee[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [employeeId, setEmployeeId] = useState("");
  const [type, setType] = useState<AttendanceEventType>("clock_in");
  const [when, setWhen] = useState(nowInputValue);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setSaving(true);
    setError("");
    try {
      const res = await authedFetch("/api/attendance/manual-event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId, type, occurredAt: new Date(when).toISOString(), reason }),
      });
      if (res.ok) {
        setReason("");
        setWhen(nowInputValue());
        await onSaved();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(res.status === 409 || res.status === 400 ? (body.error ?? t("attendance.saveError")) : t("attendance.saveError"));
    } catch {
      setError(t("attendance.saveError"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("attendance.addManual")}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3">
          <div>
            <Label>{t("attendance.employee")}</Label>
            <select className={`${selectClass} mt-1`} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">—</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>{t("attendance.event")}</Label>
            <select className={`${selectClass} mt-1`} value={type} onChange={(e) => setType(e.target.value as AttendanceEventType)}>
              {ATTENDANCE_EVENT_TYPES.map((value) => (
                <option key={value} value={value}>
                  {t(`attendance.type_${value}`)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>{t("attendance.time")}</Label>
            <Input className="mt-1" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          </div>
          <div>
            <Label>{t("attendance.reason")}</Label>
            <Input className="mt-1" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("attendance.cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={saving || !employeeId || !when || !reason.trim()}>
            {t("attendance.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
