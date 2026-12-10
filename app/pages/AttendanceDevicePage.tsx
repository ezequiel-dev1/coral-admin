"use client";
import { FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Clock, Download, Info, LoaderCircle, Pencil, Plug, RefreshCw, Trash2, UserPlus } from "lucide-react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Employee, fetchEmployees } from "../lib/dynamodb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CoralDataGrid, ColumnDef } from "@/components/ui/data-grid";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AttendanceRecord,
  AuditRecord,
  CoralDeviceError,
  DeviceDashboard,
  DeviceEvent,
  DeviceStatus,
  DeviceUser,
  coralDevice,
  parseEventPayload,
} from "../lib/coralDevice";

type TabKey = "users" | "live" | "history" | "audit";
type Notice = { kind: "success" | "error"; text: string } | null;
type EventRow = { id: string; receivedAt: string; userId: string; name: string; status: string; verification: string; deviceTime: string; raw: string };
type HistoryRow = { id: string; userId: string; name: string; status: string; verification: string; deviceTime: string; deviceNumber: string };
type AuditRow = Record<string, unknown> & { id: string };

const TABS: TabKey[] = ["users", "live", "history", "audit"];
const LIVE_POLL_MS = 5_000;
const CLOCK_DRIFT_WARN_MS = 60_000;

const pad = (n: number) => String(n).padStart(2, "0");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const fmtDate = (value: unknown) => {
  if (typeof value !== "string" || !value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
};

export function AttendanceDevicePage() {
  const { t } = useTranslation();
  const uid = useId();

  // Pairing key lives in memory only for this session.
  const [pairingKey, setPairingKey] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<DeviceDashboard | null>(null);
  const [drift, setDrift] = useState(0);
  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [users, setUsers] = useState<DeviceUser[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<TabKey>("users");
  const [notice, setNotice] = useState<Notice>(null);
  const [enrollUserId, setEnrollUserId] = useState<string | null>(null);

  const describeError = useCallback(
    (error: unknown): string => {
      if (error instanceof CoralDeviceError) {
        if (error.status === 0) return t("attendanceDevice.err_unreachable");
        if (error.status === 401) return t("attendanceDevice.err_invalidKey");
        if (error.status === 400) return error.message || t("attendanceDevice.err_badRequest");
        return t("attendanceDevice.err_device", { detail: error.message || String(error.status) });
      }
      return t("attendanceDevice.err_unreachable");
    },
    [t],
  );

  /** Runs a device call; a 401 drops the session so the administrator re-pairs. */
  const handleFailure = useCallback(
    (error: unknown) => {
      if (error instanceof CoralDeviceError && error.status === 401) setPairingKey(null);
      return describeError(error);
    },
    [describeError],
  );

  const loadOverview = useCallback(
    async (key: string) => {
      const [dash, stat, userList] = await Promise.all([coralDevice.dashboard(key), coralDevice.status(key).catch(() => null), coralDevice.users(key)]);
      setDashboard(dash);
      const deviceMs = new Date(dash.deviceTime).getTime();
      setDrift(Number.isNaN(deviceMs) ? 0 : deviceMs - Date.now());
      setStatus(stat);
      setUsers(userList);
    },
    [],
  );

  async function connect(event: FormEvent) {
    event.preventDefault();
    const key = keyInput.trim();
    if (!key) return;
    setConnecting(true);
    setConnectError(null);
    try {
      await loadOverview(key);
      setPairingKey(key);
      setKeyInput("");
      setNotice(null);
    } catch (error) {
      setConnectError(describeError(error));
    } finally {
      setConnecting(false);
    }
  }

  function disconnect() {
    setPairingKey(null);
    setDashboard(null);
    setStatus(null);
    setUsers([]);
    setNotice(null);
    setEnrollUserId(null);
    setTab("users");
  }

  async function refresh() {
    if (!pairingKey) return;
    setRefreshing(true);
    try {
      await loadOverview(pairingKey);
    } catch (error) {
      setNotice({ kind: "error", text: handleFailure(error) });
    } finally {
      setRefreshing(false);
    }
  }

  const connected = pairingKey !== null;
  const nameById = useMemo(() => new Map(users.map((u) => [u.userId, u.name])), [users]);

  return (
    <div className="page device-page">
      <div className="page-header">
        <div>
          <h1>{t("attendanceDevice.title")}</h1>
          <p className="page-subtitle">{t("attendanceDevice.subtitle")}</p>
        </div>
        <div className="device-header-actions">
          <Badge variant="outline">{t("attendanceDevice.model")}</Badge>
          {connected && (
            <>
              <Button variant="outline" onClick={refresh} disabled={refreshing}>
                <RefreshCw data-icon="inline-start" className={refreshing ? "animate-spin" : ""} />
                {t("attendanceDevice.refresh")}
              </Button>
              <Button variant="outline" onClick={disconnect}>{t("attendanceDevice.disconnect")}</Button>
            </>
          )}
        </div>
      </div>

      {!connected ? (
        <section className="device-card device-pair">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("attendanceDevice.pairEyebrow")}</p>
              <h2>{t("attendanceDevice.pairTitle")}</h2>
              <p>{t("attendanceDevice.pairHint")}</p>
            </div>
          </div>
          <form onSubmit={connect} className="device-form">
            <div className="device-field">
              <Label htmlFor={`${uid}-key`}>{t("attendanceDevice.pairingKey")}</Label>
              <Input
                id={`${uid}-key`}
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder={t("attendanceDevice.pairingKeyPlaceholder")}
                autoComplete="off"
                spellCheck={false}
                required
              />
            </div>
            <Button type="submit" disabled={connecting || !keyInput.trim()}>
              {connecting ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <Plug data-icon="inline-start" />}
              {connecting ? t("attendanceDevice.connecting") : t("attendanceDevice.connect")}
            </Button>
          </form>
          {connectError && (
            <div className="device-result is-error" role="alert">
              <CircleAlert size={18} />
              <div>
                <strong>{t("attendanceDevice.connectFailed")}</strong>
                <p>{connectError}</p>
              </div>
            </div>
          )}
          <ol className="device-requirements">
            <li>{t("attendanceDevice.req1")}</li>
            <li>{t("attendanceDevice.req2")}</li>
            <li>{t("attendanceDevice.req3")}</li>
          </ol>
          <p className="device-footnote">{t("attendanceDevice.keyFootnote")}</p>
        </section>
      ) : (
        <>
          {notice && (
            <div className={`device-result ${notice.kind === "success" ? "is-success" : "is-error"}`} role={notice.kind === "error" ? "alert" : "status"}>
              {notice.kind === "success" ? <CircleCheck size={18} /> : <CircleAlert size={18} />}
              <div>{notice.text}</div>
            </div>
          )}
          {enrollUserId && (
            <aside className="device-note device-enroll">
              <Info size={18} aria-hidden />
              <div>
                <strong>{t("attendanceDevice.enrollTitle", { id: enrollUserId })}</strong>
                <p>{t("attendanceDevice.enrollBody", { id: enrollUserId })}</p>
                <Button variant="outline" size="sm" onClick={() => setEnrollUserId(null)}>{t("attendanceDevice.dismiss")}</Button>
              </div>
            </aside>
          )}

          <OverviewCards
            pairingKey={pairingKey}
            dashboard={dashboard}
            drift={drift}
            status={status}
            onSynced={async () => {
              setNotice({ kind: "success", text: t("attendanceDevice.clockSynced") });
              await refresh();
            }}
            onError={(error) => setNotice({ kind: "error", text: handleFailure(error) })}
          />

          <div className="device-tabs" role="tablist">
            {TABS.map((key) => (
              <button key={key} role="tab" type="button" aria-selected={tab === key} className={`device-tab${tab === key ? " is-active" : ""}`} onClick={() => setTab(key)}>
                {t(`attendanceDevice.tab_${key}`)}
              </button>
            ))}
          </div>

          {tab === "users" && (
            <UsersTab
              pairingKey={pairingKey}
              users={users}
              onChanged={async (message, enrollId) => {
                setNotice({ kind: "success", text: message });
                if (enrollId) setEnrollUserId(enrollId);
                try {
                  await loadOverview(pairingKey);
                } catch (error) {
                  setNotice({ kind: "error", text: handleFailure(error) });
                }
              }}
              onError={(error) => setNotice({ kind: "error", text: handleFailure(error) })}
              describeError={handleFailure}
            />
          )}
          {tab === "live" && <LiveTab pairingKey={pairingKey} nameById={nameById} onError={(error) => setNotice({ kind: "error", text: handleFailure(error) })} />}
          {tab === "history" && <HistoryTab pairingKey={pairingKey} nameById={nameById} describeError={handleFailure} />}
          {tab === "audit" && <AuditTab pairingKey={pairingKey} nameById={nameById} describeError={handleFailure} />}
        </>
      )}
    </div>
  );
}

/* ---------------------------------- Overview --------------------------------- */

function OverviewCards({
  pairingKey,
  dashboard,
  drift,
  status,
  onSynced,
  onError,
}: {
  pairingKey: string;
  dashboard: DeviceDashboard | null;
  /** Reader time minus this computer's time (ms), measured when the dashboard was loaded. */
  drift: number;
  status: DeviceStatus | null;
  onSynced: () => Promise<void>;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [nowLabel, setNowLabel] = useState("");

  
  const drifting = Math.abs(drift) > CLOCK_DRIFT_WARN_MS;
  const driftMinutes = Math.round(Math.abs(drift) / 60_000);

  async function syncTime() {
    setSyncing(true);
    try {
      await coralDevice.syncTime(pairingKey);
      setConfirmOpen(false);
      await onSynced();
    } catch (error) {
      setConfirmOpen(false);
      onError(error);
    } finally {
      setSyncing(false);
    }
  }

  const listener = status?.Listener ? Object.entries(status.Listener).filter(([, v]) => v !== null && v !== undefined && typeof v !== "object") : [];

  return (
    <>
      <div className="device-stats">
        <div className="device-stat device-stat-clock">
          <span className="device-stat-label">{t("attendanceDevice.deviceTime")}</span>
          <strong>{dashboard ? fmtDate(dashboard.deviceTime) : "—"}</strong>
          {drifting ? (
            <span className="status status-overdue">{t("attendanceDevice.drift", { minutes: String(driftMinutes) })}</span>
          ) : (
            <span className="status status-active">{t("attendanceDevice.inSync")}</span>
          )}
          <Button variant={drifting ? "default" : "outline"} size="sm" onClick={() => { setNowLabel(new Date().toLocaleString()); setConfirmOpen(true); }}>
            <Clock data-icon="inline-start" />
            {t("attendanceDevice.syncClock")}
          </Button>
        </div>
        <Stat label={t("attendanceDevice.statUsers")} value={dashboard?.userCount} />
        <Stat label={t("attendanceDevice.statAttendance")} value={dashboard?.attendanceRecordCount} />
        <Stat label={t("attendanceDevice.statAudit")} value={dashboard?.auditRecordCount} />
      </div>

      {(listener.length > 0 || typeof status?.Events === "number") && (
        <details className="device-listener">
          <summary>
            {t("attendanceDevice.listenerTitle")}
            {typeof status?.Events === "number" && <Badge variant="secondary">{t("attendanceDevice.retainedEvents", { count: String(status.Events) })}</Badge>}
          </summary>
          <dl>
            {listener.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{String(v)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}

      <Dialog open={confirmOpen} onOpenChange={(open) => !syncing && setConfirmOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("attendanceDevice.syncTitle")}</DialogTitle>
            <DialogDescription>{t("attendanceDevice.syncBody", { now: nowLabel })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={syncing}>{t("attendanceDevice.cancel")}</Button>
            <Button onClick={syncTime} disabled={syncing}>
              {syncing && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
              {t("attendanceDevice.syncConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Stat({ label, value }: { label: string; value?: number }) {
  return (
    <div className="device-stat">
      <span className="device-stat-label">{label}</span>
      <strong>{typeof value === "number" ? value.toLocaleString() : "—"}</strong>
    </div>
  );
}

/* ------------------------------------ Users ---------------------------------- */

function UsersTab({
  pairingKey,
  users,
  onChanged,
  onError,
  describeError,
}: {
  pairingKey: string;
  users: DeviceUser[];
  onChanged: (message: string, enrollId?: string) => Promise<void>;
  onError: (error: unknown) => void;
  describeError: (error: unknown) => string;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [renaming, setRenaming] = useState<DeviceUser | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DeviceUser | null>(null);
  const [confirmId, setConfirmId] = useState("");
  const [deletingBusy, setDeletingBusy] = useState(false);

  function openRename(user: DeviceUser) {
    setRenaming(user);
    setNameInput(user.name);
    setFormError(null);
  }

  const trimmedName = nameInput.trim();
  const nameValid = trimmedName.length >= 1 && trimmedName.length <= 32;

  async function saveRename(event: FormEvent) {
    event.preventDefault();
    if (!renaming || !nameValid) return;
    setSaving(true);
    setFormError(null);
    try {
      await coralDevice.saveUser(pairingKey, Number(renaming.userId), trimmedName);
      setRenaming(null);
      await onChanged(t("attendanceDevice.userRenamed", { name: trimmedName }));
    } catch (error) {
      setFormError(describeError(error));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!deleting || confirmId !== deleting.userId) return;
    setDeletingBusy(true);
    try {
      await coralDevice.deleteUser(pairingKey, deleting.userId);
      const name = deleting.name;
      setDeleting(null);
      await onChanged(t("attendanceDevice.userDeleted", { name }));
    } catch (error) {
      setDeleting(null);
      onError(error);
    } finally {
      setDeletingBusy(false);
    }
  }

  const columns: ColumnDef<DeviceUser & Record<string, unknown>, unknown>[] = useMemo(
    () => [
      { accessorKey: "userId", header: t("attendanceDevice.colUserId"), size: 130, sortingFn: (a, b) => Number(a.original.userId) - Number(b.original.userId) },
      { accessorKey: "name", header: t("attendanceDevice.colName"), size: 380 },
      {
        id: "actions",
        header: "",
        size: 220,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="device-row-actions">
            <Button variant="outline" size="sm" onClick={() => openRename(row.original)}>
              <Pencil data-icon="inline-start" />
              {t("attendanceDevice.rename")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => { setConfirmId(""); setDeleting(row.original); }}>
              <Trash2 data-icon="inline-start" />
              {t("attendanceDevice.delete")}
            </Button>
          </div>
        ),
      },
    ],
    [t],
  );

  return (
    <section className="device-card">
      <div className="device-toolbar">
        <div>
          <h2>{t("attendanceDevice.usersTitle")}</h2>
          <p className="device-muted">{t("attendanceDevice.usersHint")}</p>
        </div>
        <Button onClick={() => setEnrollOpen(true)}>
          <UserPlus data-icon="inline-start" />
          {t("attendanceDevice.addUser")}
        </Button>
      </div>
      <CoralDataGrid data={users as (DeviceUser & Record<string, unknown>)[]} columns={columns} height={460} defaultPageSize={50} defaultSorting={[{ id: "userId", desc: false }]} storageKey="attendance-device-users" />

      <EnrollDialog
        open={enrollOpen}
        onOpenChange={setEnrollOpen}
        pairingKey={pairingKey}
        users={users}
        onEnrolled={onChanged}
        describeError={describeError}
      />

      <Dialog open={!!renaming} onOpenChange={(open) => !saving && !open && setRenaming(null)}>
        <DialogContent>
          <form onSubmit={saveRename} className="device-dialog-form">
            <DialogHeader>
              <DialogTitle>{t("attendanceDevice.renameTitle")}</DialogTitle>
              <DialogDescription>{t("attendanceDevice.renameHint")}</DialogDescription>
            </DialogHeader>
            <div className="device-field">
              <Label htmlFor={`${uid}-id`}>{t("attendanceDevice.colUserId")}</Label>
              <Input id={`${uid}-id`} value={renaming?.userId ?? ""} disabled readOnly />
            </div>
            <div className="device-field">
              <Label htmlFor={`${uid}-name`}>{t("attendanceDevice.colName")}</Label>
              <Input id={`${uid}-name`} value={nameInput} onChange={(e) => setNameInput(e.target.value)} maxLength={32} required autoComplete="off" />
              <span className="device-muted">{trimmedName.length}/32</span>
            </div>
            {formError && (
              <div className="device-result is-error" role="alert">
                <CircleAlert size={18} />
                <div>{formError}</div>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenaming(null)} disabled={saving}>{t("attendanceDevice.cancel")}</Button>
              <Button type="submit" disabled={saving || !nameValid}>
                {saving && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                {t("attendanceDevice.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(open) => !deletingBusy && !open && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("attendanceDevice.deleteTitle")}</DialogTitle>
            <DialogDescription>
              {t("attendanceDevice.deleteBody", { name: deleting?.name ?? "", id: deleting?.userId ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <div className="device-field">
            <Label htmlFor={`${uid}-confirm`}>{t("attendanceDevice.deleteConfirmLabel", { id: deleting?.userId ?? "" })}</Label>
            <Input id={`${uid}-confirm`} value={confirmId} onChange={(e) => setConfirmId(e.target.value.trim())} inputMode="numeric" autoComplete="off" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={deletingBusy}>{t("attendanceDevice.cancel")}</Button>
            <Button variant="destructive" onClick={remove} disabled={deletingBusy || confirmId !== deleting?.userId}>
              {deletingBusy && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
              {t("attendanceDevice.deleteConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Lists Coral employees and enrolls the ones that have no matching user on the reader. */
function EnrollDialog({
  open,
  onOpenChange,
  pairingKey,
  users,
  onEnrolled,
  describeError,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pairingKey: string;
  users: DeviceUser[];
  onEnrolled: (message: string, enrollId?: string) => Promise<void>;
  describeError: (error: unknown) => string;
}) {
  const { t } = useTranslation();
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetchEmployees()
      .then((list) => {
        if (cancelled) return;
        setEmployees(list.filter((e) => e.active));
        setLoadFailed(false);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Reader user IDs are compared as numbers, so employee ID 0042 matches reader user 42.
  const readerUsers = useMemo(() => new Map(users.map((u) => [String(Number(u.userId)), u])), [users]);

  async function enroll(employee: Employee, userId: number) {
    const name = employee.fullName.trim().slice(0, 32);
    setBusyId(employee.id);
    setError(null);
    try {
      await coralDevice.saveUser(pairingKey, userId, name);
      await onEnrolled(t("attendanceDevice.userCreated", { name }), String(userId));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => busyId === null && onOpenChange(next)}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("attendanceDevice.addUserTitle")}</DialogTitle>
          <DialogDescription>{t("attendanceDevice.addUserHint")}</DialogDescription>
        </DialogHeader>
        {error && (
          <div className="device-result is-error" role="alert">
            <CircleAlert size={18} />
            <div>{error}</div>
          </div>
        )}
        {loadFailed ? (
          <p className="device-muted">{t("attendanceDevice.enrollLoadError")}</p>
        ) : employees === null ? (
          <p className="device-muted">{t("attendanceDevice.enrollLoading")}</p>
        ) : employees.length === 0 ? (
          <p className="device-muted">{t("attendanceDevice.enrollEmpty")}</p>
        ) : (
          <ul className="device-enroll-list">
            {employees.map((employee) => {
              const hasId = /^\d{4}$/.test(employee.employeeNumber ?? "");
              const userId = hasId ? Number(employee.employeeNumber) : 0;
              const linked = userId > 0 ? readerUsers.get(String(userId)) : undefined;
              const tooLong = employee.fullName.trim().length > 32;
              return (
                <li key={employee.id} className="device-enroll-row">
                  <div className="device-enroll-info">
                    <strong>{employee.fullName}</strong>
                    <span className="device-muted">
                      {t("attendanceDevice.colEmployeeId")}: {hasId ? employee.employeeNumber : "—"}
                      {tooLong && ` · ${t("attendanceDevice.enrollNameShortened")}`}
                    </span>
                  </div>
                  {linked ? (
                    <span className="status status-active">{t("attendanceDevice.linked")}</span>
                  ) : !hasId ? (
                    <span className="status status-inactive">{t("attendanceDevice.enrollMissingId")}</span>
                  ) : userId === 0 ? (
                    <span className="status status-inactive">{t("attendanceDevice.enrollInvalidId")}</span>
                  ) : (
                    <>
                      <span className="status status-inactive">{t("attendanceDevice.notLinked")}</span>
                      <Button size="sm" onClick={() => enroll(employee, userId)} disabled={busyId !== null}>
                        {busyId === employee.id ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <UserPlus data-icon="inline-start" />}
                        {t("attendanceDevice.enrollButton")}
                      </Button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busyId !== null}>{t("attendanceDevice.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------------------------- Live events ------------------------------- */

function LiveTab({ pairingKey, nameById, onError }: { pairingKey: string; nameById: Map<string, string>; onError: (error: unknown) => void }) {
  const { t } = useTranslation();
  const [events, setEvents] = useState<DeviceEvent[] | null>(null);
  const [paused, setPaused] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });

  const load = useCallback(async () => {
    try {
      setEvents(await coralDevice.events(pairingKey));
      setLastUpdate(new Date());
    } catch (error) {
      onErrorRef.current(error);
      setPaused(true);
    }
  }, [pairingKey]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = paused ? undefined : setInterval(load, LIVE_POLL_MS);
    return () => {
      clearTimeout(first);
      if (id) clearInterval(id);
    };
  }, [load, paused]);

  async function exportCsv() {
    setExporting(true);
    try {
      const blob = await coralDevice.exportEventsCsv(pairingKey);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `attendance-events-${today()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      onError(error);
    } finally {
      setExporting(false);
    }
  }

  const rows: EventRow[] = useMemo(
    () =>
      (events ?? []).map((e, i) => {
        const p = parseEventPayload(e.payload);
        return {
          id: `${e.receivedAt}-${i}`,
          receivedAt: e.receivedAt,
          userId: p?.userId ?? "",
          name: p ? nameById.get(p.userId) ?? "" : "",
          status: p?.status ?? "",
          verification: p?.verification ?? "",
          deviceTime: p?.deviceTime ?? "",
          raw: p ? "" : e.payload,
        };
      }),
    [events, nameById],
  );

  const columns: ColumnDef<EventRow, unknown>[] = useMemo(
    () => [
      { accessorKey: "receivedAt", header: t("attendanceDevice.colReceived"), size: 190, cell: ({ getValue }) => fmtDate(getValue()) },
      { accessorKey: "userId", header: t("attendanceDevice.colUserId"), size: 100 },
      { accessorKey: "name", header: t("attendanceDevice.colName"), size: 220, cell: ({ getValue }) => (getValue() as string) || "—" },
      { accessorKey: "status", header: t("attendanceDevice.colStatus"), size: 130 },
      { accessorKey: "verification", header: t("attendanceDevice.colVerification"), size: 130 },
      { accessorKey: "deviceTime", header: t("attendanceDevice.colDeviceTime"), size: 190 },
      { accessorKey: "raw", header: t("attendanceDevice.colRaw"), size: 220 },
    ],
    [t],
  );

  return (
    <section className="device-card">
      <div className="device-toolbar">
        <div>
          <h2>{t("attendanceDevice.liveTitle")}</h2>
          <p className="device-muted">
            {paused ? t("attendanceDevice.livePaused") : t("attendanceDevice.liveAuto", { seconds: String(LIVE_POLL_MS / 1000) })}
            {lastUpdate && ` · ${t("attendanceDevice.updatedAt", { time: lastUpdate.toLocaleTimeString() })}`}
          </p>
        </div>
        <div className="device-header-actions">
          <Button variant="outline" onClick={() => setPaused((p) => !p)}>{paused ? t("attendanceDevice.resume") : t("attendanceDevice.pause")}</Button>
          <Button variant="outline" onClick={exportCsv} disabled={exporting}>
            {exporting ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <Download data-icon="inline-start" />}
            {t("attendanceDevice.exportCsv")}
          </Button>
        </div>
      </div>
      <p className="device-muted device-replay-note">{t("attendanceDevice.replayNote")}</p>
      <CoralDataGrid data={rows} columns={columns} loading={events === null} height={460} defaultPageSize={50} defaultSorting={[{ id: "receivedAt", desc: true }]} storageKey="attendance-device-live" />
    </section>
  );
}

/* ---------------------------- History and audit ranges ------------------------ */

function useRangeQuery<T>(load: (from: string, to: string) => Promise<T[]>, describeError: (error: unknown) => string) {
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [rows, setRows] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  const describeRef = useRef(describeError);
  useEffect(() => {
    loadRef.current = load;
    describeRef.current = describeError;
  });

  const run = useCallback((f: string, t: string) => {
    setLoading(true);
    setError(null);
    loadRef
      .current(`${f}T00:00:00`, `${t}T23:59:59`)
      .then(setRows)
      .catch((e) => setError(describeRef.current(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const id = setTimeout(() => run(today(), today()), 0);
    return () => clearTimeout(id);
  }, [run]);

  const setPreset = (days: number) => {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - days);
    const f = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
    const t = today();
    setFrom(f);
    setTo(t);
    run(f, t);
  };

  return { from, to, setFrom, setTo, rows, loading, error, run: () => run(from, to), setPreset };
}

function RangeBar({ range, children }: { range: ReturnType<typeof useRangeQuery>; children?: React.ReactNode }) {
  const { t } = useTranslation();
  const uid = useId();
  const invalid = !range.from || !range.to || range.from > range.to;
  return (
    <div className="device-range">
      <div className="device-field">
        <Label htmlFor={`${uid}-from`}>{t("attendanceDevice.from")}</Label>
        <Input id={`${uid}-from`} type="date" value={range.from} max={range.to || undefined} onChange={(e) => range.setFrom(e.target.value)} />
      </div>
      <div className="device-field">
        <Label htmlFor={`${uid}-to`}>{t("attendanceDevice.to")}</Label>
        <Input id={`${uid}-to`} type="date" value={range.to} min={range.from || undefined} onChange={(e) => range.setTo(e.target.value)} />
      </div>
      <Button onClick={range.run} disabled={range.loading || invalid}>
        {range.loading && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
        {t("attendanceDevice.load")}
      </Button>
      <div className="device-presets">
        <Button variant="outline" size="sm" onClick={() => range.setPreset(0)} disabled={range.loading}>{t("attendanceDevice.today")}</Button>
        <Button variant="outline" size="sm" onClick={() => range.setPreset(6)} disabled={range.loading}>{t("attendanceDevice.last7")}</Button>
        <Button variant="outline" size="sm" onClick={() => range.setPreset(29)} disabled={range.loading}>{t("attendanceDevice.last30")}</Button>
      </div>
      {children}
    </div>
  );
}

function HistoryTab({ pairingKey, nameById, describeError }: { pairingKey: string; nameById: Map<string, string>; describeError: (error: unknown) => string }) {
  const { t } = useTranslation();
  const range = useRangeQuery<AttendanceRecord>((f, to) => coralDevice.history(pairingKey, f, to), describeError);

  const rows: HistoryRow[] = useMemo(
    () => (range.rows ?? []).map((r, i) => ({ id: String(i), userId: r.userId, name: nameById.get(r.userId) ?? "", status: r.status, verification: r.verification, deviceTime: r.deviceTime, deviceNumber: r.deviceNumber })),
    [range.rows, nameById],
  );
  const columns: ColumnDef<HistoryRow, unknown>[] = useMemo(
    () => [
      { accessorKey: "deviceTime", header: t("attendanceDevice.colDeviceTime"), size: 200, cell: ({ getValue }) => fmtDate(getValue()) },
      { accessorKey: "userId", header: t("attendanceDevice.colUserId"), size: 100 },
      { accessorKey: "name", header: t("attendanceDevice.colName"), size: 240, cell: ({ getValue }) => (getValue() as string) || "—" },
      { accessorKey: "status", header: t("attendanceDevice.colStatus"), size: 140, meta: { filterVariant: "checkbox" } },
      { accessorKey: "verification", header: t("attendanceDevice.colVerification"), size: 140, meta: { filterVariant: "checkbox" } },
      { accessorKey: "deviceNumber", header: t("attendanceDevice.colDevice"), size: 100 },
    ],
    [t],
  );

  return (
    <section className="device-card">
      <h2>{t("attendanceDevice.historyTitle")}</h2>
      <p className="device-muted">{t("attendanceDevice.historyHint")}</p>
      <RangeBar range={range} />
      {range.error && (
        <div className="device-result is-error" role="alert">
          <CircleAlert size={18} />
          <div>{range.error}</div>
        </div>
      )}
      <CoralDataGrid data={rows} columns={columns} loading={range.loading} height={460} defaultPageSize={50} defaultSorting={[{ id: "deviceTime", desc: true }]} storageKey="attendance-device-history" />
    </section>
  );
}

const AUDIT_TIME_KEYS = ["deviceTime", "time", "timestamp", "dateTime"];

function AuditTab({ pairingKey, nameById, describeError }: { pairingKey: string; nameById: Map<string, string>; describeError: (error: unknown) => string }) {
  const { t } = useTranslation();
  const range = useRangeQuery<AuditRecord>((f, to) => coralDevice.audit(pairingKey, f, to), describeError);

  const rows: AuditRow[] = useMemo(() => (range.rows ?? []).map((r, i) => ({ ...r, id: String(i) })), [range.rows]);
  // The audit schema is only loosely documented, so columns come from the returned fields.
  const columns: ColumnDef<AuditRow, unknown>[] = useMemo(() => {
    const keys: string[] = [];
    for (const row of rows) for (const k of Object.keys(row)) if (k !== "id" && !keys.includes(k)) keys.push(k);
    keys.sort((a, b) => Number(AUDIT_TIME_KEYS.includes(b)) - Number(AUDIT_TIME_KEYS.includes(a)));
    return keys.map((key) => ({
      accessorKey: key,
      header: key,
      size: AUDIT_TIME_KEYS.includes(key) ? 200 : 150,
      cell: ({ getValue }) => {
        const v = getValue();
        if (AUDIT_TIME_KEYS.includes(key)) return fmtDate(v);
        if (v === null || v === undefined || v === "") return "—";
        const text = String(v);
        const name = /user/i.test(key) ? nameById.get(text) : undefined;
        return name ? `${text} · ${name}` : text;
      },
    }));
  }, [rows, nameById]);

  return (
    <section className="device-card">
      <h2>{t("attendanceDevice.auditTitle")}</h2>
      <p className="device-muted">{t("attendanceDevice.auditHint")}</p>
      <RangeBar range={range} />
      {range.error && (
        <div className="device-result is-error" role="alert">
          <CircleAlert size={18} />
          <div>{range.error}</div>
        </div>
      )}
      <CoralDataGrid data={rows} columns={columns} loading={range.loading} height={460} defaultPageSize={50} storageKey={`attendance-device-audit-${columns.map((c) => (c as { accessorKey?: string }).accessorKey).join("|")}`} />
    </section>
  );
}
