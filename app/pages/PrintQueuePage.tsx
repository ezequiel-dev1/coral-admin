"use client";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CircleAlert, Printer, RefreshCw, Timer } from "lucide-react";
import { useTranslation } from "../i18n/LanguageProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  ActionError, availableActions, fetchJobDetail, fetchPrinterStatus, fetchQueue, postAction, PrintQueueError,
  type ActionKind, type JobDetail, type PrinterStatusView, type QueueQuery, type QueueResponse, type QueueRow,
} from "../lib/printQueueApi";
import { ageParts, localInputToIso } from "../lib/printQueueFormat";

const POLL_MS = 10_000;
const STATUSES = ["pending", "claimed", "printed", "failed", "unknown-outcome", "cancelled"] as const;
const STATUS_CLASS: Record<string, string> = {
  pending: "status-pending", claimed: "status-in-progress", printed: "status-completed",
  failed: "status-overdue", "unknown-outcome": "status-unknown", cancelled: "status-inactive",
};
const HEALTH_CLASS: Record<string, string> = {
  ready: "status-active", reconnecting: "status-pending", error: "status-overdue", paused: "status-pending", offline: "status-inactive",
};
type Filters = { statuses: string[]; orderId: string; requester: string; bridge: string; from: string; to: string; attention: boolean };
const EMPTY_FILTERS: Filters = { statuses: [], orderId: "", requester: "", bridge: "", from: "", to: "", attention: false };
const short = (id: string) => (id.length > 12 ? `${id.slice(0, 8)}…` : id);

export function PrintQueuePage() {
  const { t, lang } = useTranslation();
  const uid = useId();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  // Text inputs are applied after a short pause so each keystroke is not a request.
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [page, setPage] = useState(0);
  const [data, setData] = useState<QueueResponse | null>(null);
  const [printer, setPrinter] = useState<PrinterStatusView | null>(null);
  const [error, setError] = useState<{ kind: "load" | "forbidden"; detail: string } | null>(null);
  // The bridge is polled on its own so a queue failure never hides its connectivity.
  const [printerFailed, setPrinterFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fetchedAt, setFetchedAt] = useState<Date | null>(null);
  const [selected, setSelected] = useState<QueueRow | null>(null);
  const [action, setAction] = useState<{ kind: ActionKind; row: QueueRow } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (filters === applied) return;
    const timer = window.setTimeout(() => { setApplied(filters); setCursors([undefined]); setPage(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [filters, applied]);

  const query = useMemo<QueueQuery>(() => ({
    statuses: applied.statuses, orderId: applied.orderId, requester: applied.requester, bridge: applied.bridge,
    from: localInputToIso(applied.from), to: localInputToIso(applied.to), attention: applied.attention, cursor: cursors[page],
  }), [applied, cursors, page]);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const queueRequest = fetchQueue(query, controller.signal).then(
      (queue) => { if (!controller.signal.aborted) { setData(queue); setError(null); setFetchedAt(new Date()); } },
      (e: unknown) => {
        if (controller.signal.aborted) return;
        // Keep the previous data on screen; only the banner changes.
        const status = e instanceof PrintQueueError ? e.status : 0;
        const detail = e instanceof PrintQueueError ? `HTTP ${e.status}${e.detail ? ` · ${e.detail}` : ""}` : e instanceof Error ? e.message : String(e);
        setError({ kind: status === 403 ? "forbidden" : "load", detail });
      },
    );
    const printerRequest = fetchPrinterStatus(controller.signal).then(
      (status) => { if (!controller.signal.aborted) { setPrinter(status); setPrinterFailed(false); } },
      () => { if (!controller.signal.aborted) setPrinterFailed(true); },
    );
    await Promise.all([queueRequest, printerRequest]);
    if (!controller.signal.aborted) setLoading(false);
  }, [query]);

  // Reload on filter or page change, then poll while the tab is visible.
  useEffect(() => {
    // Fetching on mount and on query change is the point of this effect; state is set after the awaited request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, POLL_MS);
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); abortRef.current?.abort(); };
  }, [load]);

  // Ages are measured against server time so a skewed device clock cannot distort them.
  const serverNow = data ? Date.parse(data.now) : 0;
  const age = (iso?: string) => {
    if (!iso) return "—";
    const { unit, n } = ageParts(serverNow - Date.parse(iso));
    return t(`printQueue.${unit}`, { n: String(n) });
  };
  const ago = (iso?: string) => (iso ? t("printQueue.relativeAgo", { age: age(iso) }) : "—");
  const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(lang) : "—");
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters((f) => ({ ...f, [key]: value }));
  const toggleStatus = (s: string) => set("statuses", filters.statuses.includes(s) ? filters.statuses.filter((x) => x !== s) : [...filters.statuses, s]);
  const filtered = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);
  const summary = data?.summary;

  return (
    <div className="page print-queue-page">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t("printQueue.eyebrow")}</p>
          <h1>{t("printQueue.title")}</h1>
          <p className="page-subtitle">{t("printQueue.subtitle")}</p>
        </div>
        <div className="pq-refresh">
          <BridgeBadge printer={printer} failed={printerFailed} />
          <small>{fetchedAt ? t("printQueue.lastUpdated", { time: fetchedAt.toLocaleTimeString(lang) }) : t("printQueue.autoRefresh")}</small>
          <Button variant="outline" size="sm" onClick={() => { setLoading(true); void load(); }}>
            <RefreshCw data-icon="inline-start" className={loading ? "animate-spin" : ""} />{t("printQueue.refresh")}
          </Button>
        </div>
      </div>

      {error && (
        <div className="device-result is-error" role="alert">
          <CircleAlert size={16} />
          <div>
            {error.kind === "forbidden" ? t("printQueue.errForbidden") : t("printQueue.errLoad")}
            {data && error.kind === "load" && <> {t("printQueue.errStale")}</>}
            <code className="pq-error-detail">{error.detail}</code>
          </div>
        </div>
      )}

      {notice && (
        <div className="device-result is-error" role="alert">
          <CircleAlert size={16} />
          <div>{notice}</div>
        </div>
      )}

      <div className="report-metrics pq-metrics">
        <article>
          <small>{t("printQueue.cardPending")}</small>
          <strong>{summary?.pending.count ?? "—"}</strong>
          <p>{summary?.pending.oldestCreatedAt ? t("printQueue.cardPendingOldest", { age: age(summary.pending.oldestCreatedAt) }) : t("printQueue.cardNone")}</p>
        </article>
        <article>
          <small>{t("printQueue.cardActive")}</small>
          <strong>{summary?.claimed.count ?? "—"}</strong>
          <p>{summary?.claimed.oldestClaimedAt ? t("printQueue.cardActiveOldest", { age: age(summary.claimed.oldestClaimedAt) }) : t("printQueue.cardNoneActive")}</p>
        </article>
        <article>
          <small>{t("printQueue.cardAttention")}</small>
          <strong>{summary ? summary.failed + summary.unknownOutcome : "—"}</strong>
          <p>{summary ? t("printQueue.cardAttentionDetail", { failed: String(summary.failed), unknown: String(summary.unknownOutcome) }) : ""}</p>
        </article>
        <article>
          <small><Printer size={12} /> {t("printQueue.cardPrinter")}</small>
          <strong>
            {printer ? <span className={`status ${HEALTH_CLASS[printer.health] ?? "status-inactive"}`}>{t(`printQueue.health.${printer.health}`)}</span> : "—"}
          </strong>
          <p>
            {printer && "lastHeartbeatAt" in printer ? (
              <>
                {printer.printerName ? `${printer.printerName} · ` : ""}{t("printQueue.printerHeartbeat", { age: age(printer.lastHeartbeatAt) })}
                <br />{printer.lastSuccessfulPrintAt ? t("printQueue.printerLastPrint", { time: ago(printer.lastSuccessfulPrintAt) }) : t("printQueue.printerNeverPrinted")}
              </>
            ) : printer ? t("printQueue.printerNoHeartbeat") : ""}
          </p>
        </article>
      </div>

      <section className="pq-filters" aria-label={t("printQueue.filterStatus")}>
        <div className="pq-chips" role="group" aria-label={t("printQueue.filterStatus")}>
          {STATUSES.map((s) => (
            <button key={s} type="button" aria-pressed={filters.statuses.includes(s)} className={filters.statuses.includes(s) ? "pq-chip active" : "pq-chip"} onClick={() => toggleStatus(s)}>
              {t(`printQueue.status.${s}`)}
            </button>
          ))}
        </div>
        <div className="pq-fields">
          <label htmlFor={`${uid}-order`}>{t("printQueue.filterOrder")}<input id={`${uid}-order`} className="page-search" value={filters.orderId} onChange={(e) => set("orderId", e.target.value)} maxLength={80} /></label>
          <label htmlFor={`${uid}-req`}>{t("printQueue.filterRequester")}<input id={`${uid}-req`} className="page-search" value={filters.requester} onChange={(e) => set("requester", e.target.value)} maxLength={80} /></label>
          <label htmlFor={`${uid}-bridge`}>{t("printQueue.filterBridge")}<input id={`${uid}-bridge`} className="page-search" value={filters.bridge} onChange={(e) => set("bridge", e.target.value)} maxLength={80} /></label>
          <label htmlFor={`${uid}-from`}>{t("printQueue.filterFrom")}<input id={`${uid}-from`} type="datetime-local" className="page-search" value={filters.from} onChange={(e) => set("from", e.target.value)} /></label>
          <label htmlFor={`${uid}-to`}>{t("printQueue.filterTo")}<input id={`${uid}-to`} type="datetime-local" className="page-search" value={filters.to} onChange={(e) => set("to", e.target.value)} /></label>
          <label className="pq-check"><input type="checkbox" checked={filters.attention} onChange={(e) => set("attention", e.target.checked)} />{t("printQueue.filterAttention")}</label>
          {filtered && <Button variant="ghost" size="sm" onClick={() => setFilters(EMPTY_FILTERS)}>{t("printQueue.filterClear")}</Button>}
        </div>
        {!filters.statuses.length && !filters.from && !filters.to && <small className="pq-hint">{t("printQueue.filterDefaultHint")}</small>}
      </section>

      <div className="page-table-wrap">
        <table className="page-table">
          <thead>
            <tr>
              {["colStatus", "colRequested", "colOrder", "colDestination", "colRequester", "colBridge", "colAttempts", "colUpdated", "colActions"].map((c) => <th key={c}>{t(`printQueue.${c}`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {data?.items.map((row) => (
              <tr key={row.id}>
                <td>
                  <span className={`status ${STATUS_CLASS[row.status]}`}>{t(`printQueue.status.${row.status}`)}</span>
                  {row.leaseExpired && <span className="status status-overdue pq-flag"><Timer size={10} /> {t("printQueue.leaseExpired")}</span>}
                </td>
                <td title={when(row.createdAt)}>{ago(row.createdAt)}</td>
                <td><code className="pq-order">{row.orderId}</code></td>
                <td>{t("printQueue.destinationKitchen")}</td>
                <td title={row.requestedBy}>{short(row.requestedBy)}</td>
                <td>
                  {row.claimedBy ? <><span title={row.claimedBy}>{short(row.claimedBy)}</span>{row.status === "claimed" && row.claimExpiresAt && <small className="pq-sub">{t("printQueue.leaseUntil", { time: new Date(row.claimExpiresAt).toLocaleTimeString(lang) })}</small>}</> : <span className="pq-muted">{t("printQueue.unassigned")}</span>}
                </td>
                <td>{row.attemptCount}{row.outcomeDetail && <small className="pq-sub">{row.outcomeDetail}</small>}</td>
                <td title={when(row.statusChangedAt)}>{ago(row.statusChangedAt)}</td>
                <td className="pq-actions">
                  <Button variant="outline" size="sm" onClick={() => setSelected(row)}>{t("printQueue.details")}</Button>
                  {availableActions(row).map((kind) => (
                    <Button key={kind} variant={kind === "cancel" ? "destructive" : "default"} size="sm" onClick={() => { setNotice(null); setAction({ kind, row }); }}>
                      {t(`printQueue.action${kind[0].toUpperCase()}${kind.slice(1)}`)}
                    </Button>
                  ))}
                </td>
              </tr>
            ))}
            {!data?.items.length && (
              <tr><td colSpan={9} className="report-message">{loading && !data ? t("printQueue.loading") : t("printQueue.empty")}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="pq-pager">
        <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>{t("printQueue.pagePrev")}</Button>
        <span>{t("printQueue.pageLabel", { page: String(page + 1) })}</span>
        <Button variant="outline" size="sm" disabled={!data?.nextCursor} onClick={() => {
          setCursors((c) => { const next = c.slice(0, page + 1); next.push(data?.nextCursor); return next; });
          setPage((p) => p + 1);
        }}>{t("printQueue.pageNext")}</Button>
      </div>

      {action && (
        <ActionDialog
          key={`${action.kind}:${action.row.id}`} kind={action.kind} row={action.row}
          onClose={() => setAction(null)}
          onDone={(outcome) => {
            setAction(null);
            setNotice(outcome === "conflict" ? t("printQueue.conflictNotice") : outcome === "gone" ? t("printQueue.goneNotice") : null);
            void load();
          }}
        />
      )}

      <JobDrawer row={selected} onClose={() => setSelected(null)} when={when} />
    </div>
  );
}

function JobDrawer({ row, onClose, when }: { row: QueueRow | null; onClose: () => void; when: (iso?: string) => string }) {
  const { t } = useTranslation();
  return (
    <Dialog open={!!row} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="pq-drawer">
        <DialogHeader><DialogTitle>{t("printQueue.detailTitle")}</DialogTitle></DialogHeader>
        {row && <DrawerBody key={row.id} row={row} when={when} />}
      </DialogContent>
    </Dialog>
  );
}

function DrawerBody({ row, when }: { row: QueueRow; when: (iso?: string) => string }) {
  const { t } = useTranslation();
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const id = row.id;
  useEffect(() => {
    const controller = new AbortController();
    fetchJobDetail(id, controller.signal).then(setDetail).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id]);
  const job = detail?.job ?? row;
  return (
    <>
        {(
          <dl className="pq-detail">
            <dt>{t("printQueue.colStatus")}</dt>
            <dd><span className={`status ${STATUS_CLASS[job.status]}`}>{t(`printQueue.status.${job.status}`)}</span>{job.leaseExpired && <span className="status status-overdue pq-flag">{t("printQueue.leaseExpired")}</span>}</dd>
            <dt>{t("printQueue.detailJobId")}</dt><dd><code>{job.id}</code></dd>
            <dt>{t("printQueue.detailOrder")}</dt><dd><code>{job.orderId}</code> <a href="#orders">{t("printQueue.detailOpenOrders")}</a></dd>
            <dt>{t("printQueue.colRequester")}</dt><dd>{job.requestedBy}</dd>
            <dt>{t("printQueue.colBridge")}</dt><dd>{job.claimedBy ?? t("printQueue.unassigned")}</dd>
            {job.claimExpiresAt && <><dt>{t("printQueue.detailLease")}</dt><dd>{when(job.claimExpiresAt)}</dd></>}
            <dt>{t("printQueue.colAttempts")}</dt><dd>{job.attemptCount}</dd>
            {job.outcomeDetail && <><dt>{t("printQueue.detailOutcome")}</dt><dd><code>{job.outcomeDetail}</code></dd></>}
            <dt>{t("printQueue.detailRequested")}</dt><dd>{when(job.createdAt)}</dd>
            <dt>{t("printQueue.detailLastAttempt")}</dt><dd>{when(job.lastAttemptAt)}</dd>
            <dt>{t("printQueue.detailChanged")}</dt><dd>{when(job.statusChangedAt)}</dd>
            {detail?.job.completedAt && <><dt>{t("printQueue.detailCompleted")}</dt><dd>{when(detail.job.completedAt)}</dd></>}
            {detail?.job.failedAt && <><dt>{t("printQueue.detailFailed")}</dt><dd>{when(detail.job.failedAt)}</dd></>}
            {detail?.job.cancelledAt && <><dt>{t("printQueue.detailCancelled")}</dt><dd>{when(detail.job.cancelledAt)}</dd></>}
            {detail?.job.resolvedAt && <><dt>{t("printQueue.detailResolved")}</dt><dd>{when(detail.job.resolvedAt)}{detail.job.resolvedBy ? ` · ${detail.job.resolvedBy}` : ""}</dd></>}
          </dl>
        )}
        <h3 className="pq-history-title">{t("printQueue.detailHistory")}</h3>
        {failed && <p className="device-result is-error" role="alert">{t("printQueue.errDetail")}</p>}
        {detail && (detail.events.length ? (
          <ol className="pq-history">
            {detail.events.map((e) => (
              <li key={e.eventId}>
                <time>{when(e.occurredAt)}</time>
                <span>{e.summary}</span>
                <small>{e.actor.name}</small>
              </li>
            ))}
          </ol>
        ) : <p className="pq-muted">{t("printQueue.detailNoHistory")}</p>)}
        <p className="pq-muted pq-note">{t("printQueue.detailNote")}</p>
    </>
  );
}

const REASON_MIN = 3;
const REASON_MAX = 200;

function ActionDialog({ kind, row, onClose, onDone }: { kind: ActionKind; row: QueueRow; onClose: () => void; onDone: (outcome: "ok" | "conflict" | "gone") => void }) {
  const { t } = useTranslation();
  const uid = useId();
  const [reason, setReason] = useState("");
  // Deliberately no default: the operator must choose.
  const [decision, setDecision] = useState<"printed" | "retry" | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = reason.trim();
  const valid = trimmed.length >= REASON_MIN && trimmed.length <= REASON_MAX && (kind !== "resolve" || (decision !== null && acknowledged));

  async function submit() {
    if (!valid || busy) return;
    setBusy(true); setError(null);
    try {
      await postAction(row.id, kind, {
        reason: trimmed, expectedVersion: row.version,
        ...(kind === "resolve" ? { decision: decision!, acknowledgeDuplicateRisk: acknowledged } : {}),
      });
      onDone("ok");
    } catch (e) {
      if (e instanceof ActionError && e.status === 409) return onDone("conflict");
      if (e instanceof ActionError && e.status === 404) return onDone("gone");
      setError(e instanceof ActionError && e.status === 403 ? t("printQueue.actionForbidden") : `${t("printQueue.actionError")}${e instanceof ActionError ? ` (HTTP ${e.status}${e.detail ? ` · ${e.detail}` : ""})` : e instanceof Error ? ` (${e.message})` : ""}`);
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="pq-drawer">
        <DialogHeader><DialogTitle>{t(`printQueue.${kind}Title`)}</DialogTitle></DialogHeader>
        <p>{t(`printQueue.${kind}Body`)}</p>
        <p className="pq-muted"><code>{row.orderId}</code> · {t(`printQueue.status.${row.status}`)}</p>
        {kind === "resolve" && (
          <fieldset className="pq-choices">
            {(["printed", "retry"] as const).map((value) => (
              <label key={value} className={decision === value ? "pq-choice active" : "pq-choice"}>
                <input type="radio" name={`${uid}-decision`} checked={decision === value} onChange={() => setDecision(value)} />
                <span><strong>{t(value === "printed" ? "printQueue.resolvePrinted" : "printQueue.resolveRetry")}</strong>
                  <small>{t(value === "printed" ? "printQueue.resolvePrintedHint" : "printQueue.resolveRetryHint")}</small></span>
              </label>
            ))}
          </fieldset>
        )}
        <label className="pq-reason" htmlFor={`${uid}-reason`}>
          {t("printQueue.reasonLabel")}
          <textarea id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} rows={3} disabled={busy} />
          <small>{t("printQueue.reasonHint")}</small>
        </label>
        {kind === "resolve" && (
          <label className="pq-check"><input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} disabled={busy} />{t("printQueue.resolveAck")}</label>
        )}
        {error && <p className="device-result is-error" role="alert">{error}</p>}
        <div className="pq-dialog-actions">
          <Button variant="outline" onClick={onClose} disabled={busy}>{t("printQueue.cancelDialog")}</Button>
          <Button variant={kind === "cancel" ? "destructive" : "default"} onClick={() => void submit()} disabled={!valid || busy}>
            {busy ? t("printQueue.working") : t("printQueue.confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const HEALTH_DOT: Record<string, string> = { ready: "ok", reconnecting: "warn", paused: "warn", error: "bad", offline: "off" };

/** Bridge connectivity at a glance. Independent of whether the queue itself loaded. */
function BridgeBadge({ printer, failed }: { printer: PrinterStatusView | null; failed: boolean }) {
  const { t } = useTranslation();
  const health = printer?.health;
  const label = failed && !printer ? t("printQueue.bridgeUnknown") : health ? t(`printQueue.health.${health}`) : "…";
  const dot = failed && !printer ? "off" : HEALTH_DOT[health ?? "offline"];
  return (
    <span className={`pq-bridge pq-bridge-${dot}`} role="status" title={printer && "errorCode" in printer && printer.errorCode ? printer.errorCode : undefined}>
      <i aria-hidden="true" />{t("printQueue.bridgeLabel")}: {label}
    </span>
  );
}
