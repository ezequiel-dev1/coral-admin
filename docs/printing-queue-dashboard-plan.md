# Printing Queue and Operations Dashboard — Design Plan

## Status and purpose

**Planning only — no implementation is included in this document.**

Provide one durable, location-scoped kitchen-print queue. Any authorized web or POS client can submit a kitchen-print request, whether or not that client is capable of connecting to the physical printer. Only an active printer bridge with a working printer connection can receive and execute the work, and a job is printed by only one bridge. Administrators can inspect the queue and printer health from a dashboard without receiving printer credentials or direct printer control.

This plan deliberately builds on the kitchen-print work already present in this repository: durable `kitchen-print-jobs`, idempotent creation, conditional claiming, completion/failure endpoints, AppSync notification hints, and printer heartbeats. It specifies the remaining product and operational behavior, particularly the dashboard.

## Goals

- Accept print requests from any authorized client, including clients such as the iPad POS that cannot connect to the physical printer.
- Route execution only to a bridge that has an active, usable printer connection; network proximity is not a requirement or routing rule.
- Persist every accepted request until it has an explicit, auditable outcome.
- Ensure one eligible bridge claims a job before it prints it.
- Recover from lost events, bridge restarts, and temporary connectivity loss.
- Give administrators a clear view of pending, in-progress, completed, and problem jobs.
- Make printer availability and stale work visible without claiming that paper was physically produced.

## Non-goals for the first release

- Direct client-to-printer or client-to-bridge networking.
- Automatically reprinting a job whose physical-print outcome is unknown.
- Multiple independently configurable printer destinations, load balancing, or routing rules. This release is for the single kitchen.
- A dashboard control that sends arbitrary printer commands.
- Changing order, payment, receipt, or kitchen-ticket rendering rules.

## Core model

```text
Web/POS client
  -> creates idempotent print job in Coral
  -> optional event announces job ID

Printer-capable bridges for the same location
  -> reconcile queue / receive event hint
  -> race to conditionally claim next job
  -> one bridge wins the lease
  -> bridge prints canonical order, then records outcome

Admin dashboard
  -> reads queue and health from Coral only
```

### Meaning of “first connected device”

The reliable distributed interpretation is **the first eligible bridge with an active printer connection to successfully claim the next job**, not a permanent primary device elected when it first connects. A durable claim lease gives the desired result while allowing failover:

1. Every active bridge may learn about a queued job.
2. Each bridge calls `claim` for the oldest eligible job.
3. The conditional database update permits exactly one claimant.
4. The winner is the only bridge authorized to complete or release that lease.
5. If the winner disappears, its lease expires and another bridge can claim it.

This is safer than pinning the queue to the first connection, which would strand jobs whenever that device loses its printer connection or becomes unavailable. “First” cannot be inferred from WebSocket connection time across unreliable networks; the successful atomic claim is the authoritative ordering point. A bridge must not claim new work while its printer health is `error`, `paused`, or `offline`; its active/ready printer state is the eligibility signal.

## Queue lifecycle

| State | Meaning | Eligible next transition |
| --- | --- | --- |
| `pending` | Durable request waiting for an eligible bridge. | `claimed` |
| `claimed` | A bridge owns a time-limited lease and is attempting delivery. | `printed`, `pending`, `unknown-outcome` |
| `printed` | Bridge confirmed its printer SDK/spool accepted the ticket. Terminal. | None |
| `failed` | The initial delivery attempt and its three automatic retries have failed with known, non-ambiguous errors. | Explicit operator retry to `pending` |
| `unknown-outcome` | The printer call timed out or could have printed. Must not auto-retry. | Explicit operator resolution only |
| `cancelled` | An authorized operator stopped a job that had not been printed. Terminal. | None |

`failed`, `unknown-outcome`, and `cancelled` are proposed additions to the currently implemented behavior. Today a bridge failure returns a job to `pending`; that risks tight retry loops and makes the failure history invisible. The implementation should distinguish a bounded automatic retry from a terminal known failure before exposing dashboard actions.

### Delivery guarantees and retry rules

- Creation is idempotent by `locationId + destination + clientRequestId`. A client must retain and reuse its UUID after a timeout.
- Events are wake-up hints only. Every bridge also reconciles the durable queue at startup, reconnect, and a bounded interval.
- A bridge processes one job at a time per physical printer and claims jobs oldest first.
- `complete` is valid only while the caller owns a non-expired lease.
- A known pre-print failure is retried automatically up to three times after the initial attempt (four attempts maximum per delivery cycle). After the final failed attempt, mark the job `failed`, preserve the error code/history, and log an operational error. A timeout or unclear printer result becomes `unknown-outcome` immediately and is never automatically retried.
- A stale claim becomes eligible only after its lease expires. The dashboard labels it `lease expired`; it does not silently describe it as printed or failed.

The system's completion boundary is printer/driver acknowledgement, not proof that paper left the device.

## Data and audit design

Retain the existing job identity, idempotency key, order reference, location, destination, requester, state, timestamps, owner, lease, failure code, and attempt count. Add the following fields before dashboard work:

| Field | Purpose |
| --- | --- |
| `statusChangedAt` | Sort and age state transitions consistently. |
| `lastAttemptAt` | Show when the bridge last tried delivery. |
| `completedAt` / `failedAt` / `cancelledAt` | Accurate terminal-state timestamps. |
| `outcomeDetail` | Bounded, non-sensitive failure/unknown code; never ticket notes or credentials. |
| `resolution` / `resolvedBy` / `resolvedAt` | Audit operator retry, cancellation, or unknown-outcome decision. |
| `history` (separate audit records preferred) | Immutable create, claim, lease-expiry, outcome, and operator-action trail. |

Use a queryable access pattern rather than full-table scans for the operational page:

- primary idempotency key remains unchanged;
- add a GSI keyed by `locationId` and ordered by `statusChangedAt` (or a status-location partition plus time sort key if queue-state filtering must be efficient);
- retain an explicit `id -> idempotencyKey` lookup strategy for claim/complete routes, avoiding scans by job ID;
- paginate dashboard history with opaque cursors and apply a bounded default time range.

Retain terminal queue records and their operational/audit history for **one hour**. Do not TTL-delete `pending`, `claimed`, or otherwise active jobs; start the one-hour retention clock only after a terminal resolution. The dashboard's default range is therefore the previous hour.

## Access control

| Actor | Permissions |
| --- | --- |
| POS/web requester | Create a job for its server-derived location; see only its request result where required. |
| `KitchenPrinter` device principal | List claimable jobs and claim/complete/release only jobs for its location. No dashboard actions. |
| Administrator / Manager / Overlord | Read queue and printer status for authorized locations; retry failed work, cancel a pending job, and resolve unknown outcomes, each with an audit record. |

Location must always come from authenticated claims/device registration, never request JSON. The dashboard must use an admin-only API; it must not call kitchen device routes and must never expose device refresh tokens, bridge URLs, or printer credentials.

## Dashboard page

### Placement and access

Add **Print Queue** under **Management** in the existing hash-routed dashboard. Show it to Administrator, Manager, and Overlord users; preserve the established unauthorized-tab fallback. Add English and Spanish labels as part of implementation.

### Default view

At the top, show compact operational cards:

- pending count and age of oldest pending job;
- active/claimed count and oldest lease age;
- failed and unknown-outcome count for the selected time range;
- printer bridge health: `ready`, `reconnecting`, `error`, `paused`, or server-calculated `offline`, including bridge/printer label, last heartbeat, and last successful print.

Below, show a paginated, newest-first table with server-side filters. Default filters: the single kitchen, all non-terminal states, and the previous hour. “Latest to last” is the selected ordering: the most recently requested or updated jobs appear first. Columns:

| Column | Detail |
| --- | --- |
| Status | Colored state badge; stale claims visibly flagged. |
| Requested | Time and relative age. |
| Order | Canonical order/sale identifier linking to the existing order view when available. |
| Destination | `Kitchen` for this release. |
| Requester | Staff/device display value without token data. |
| Assigned bridge | Device/printer label and lease expiry when claimed. |
| Attempts | Attempt count plus latest outcome code. |
| Updated | Last state change timestamp. |
| Actions | Contextual, role-gated actions described below. |

Filters: status (including terminal states), requested/updated date range, order ID or sale code, requester, bridge/device, and “needs attention.” The page refreshes every 10 seconds while visible and has an explicit refresh button; it should preserve filters, current cursor, and user-facing error state.

### Detail drawer

Selecting a job opens a read-only-first drawer: job identifiers, order summary/link, all timestamps, requester, bridge owner, lease expiry, retry/attempt information, outcome code, and chronological history. Ticket contents should not be duplicated in the queue record or exposed unnecessarily; the order page remains the source for order details.

### Operator actions

- **Retry:** only for `failed`; requires a confirmation explaining that it starts a new delivery cycle with one initial attempt and up to three automatic retries. It returns the job to `pending` and records who/why.
- **Cancel:** only for `pending` or an expired/unowned claim; requires a reason and prevents later printing.
- **Resolve unknown outcome:** requires the operator to choose “confirmed printed” or “safe to retry,” record a reason, and acknowledge duplicate-print risk. No default action is preselected.
- **No force-complete / no force-print:** the dashboard must not claim a job for a bridge or declare a ticket printed without an explicit resolution trail.

Initial delivery can ship the read-only dashboard first, then state-changing actions for Administrator, Manager, and Overlord users once audit and retention behavior are verified.

## API plan

Keep device APIs separate from dashboard APIs. Add an admin namespace rather than broadening `GET /api/kitchen/v1/print-jobs`.

| Proposed route | Purpose |
| --- | --- |
| `GET /api/admin/v1/print-queue` | Paginated queue rows, summary counts, filters, and cursor for the caller's location. |
| `GET /api/admin/v1/print-queue/{jobId}` | Job detail and audit/history. |
| `GET /api/admin/v1/print-queue/printer-status` | Admin-safe bridge status, including server-derived offline state. |
| `POST /api/admin/v1/print-queue/{jobId}/retry` | Administrator-, Manager-, or Overlord-authorized retry of an eligible failed job. |
| `POST /api/admin/v1/print-queue/{jobId}/cancel` | Administrator-, Manager-, or Overlord-authorized cancellation of eligible unprinted work. |
| `POST /api/admin/v1/print-queue/{jobId}/resolve` | Administrator-, Manager-, or Overlord-authorized explicit resolution of unknown outcome. |

All state-changing requests need a bounded reason, optimistic-concurrency/status precondition, actor identity, timestamp, and audit event. Return `409 Conflict` if a bridge or another operator changed the job after the dashboard loaded it.

## Rollout sequence

1. Confirm product decisions in the review checklist below.
2. Migrate job schema/access patterns and add immutable queue audit events; maintain compatibility with existing pending/claimed/printed records.
3. Harden bridge outcome handling: an initial attempt plus up to three automatic retries, terminal error logging, `failed`, `unknown-outcome`, and lease-expiry recovery.
4. Add admin read APIs, pagination, and authorization tests.
5. Deliver the read-only Print Queue page with localization, filters, health cards, and polling.
6. Add audited Administrator, Manager, and Overlord actions after operational UAT confirms the display and state transitions.
7. Add alarms for aged pending jobs, expired claims, recurring failures, no active bridge, and event-publish errors.

## Acceptance criteria

- Two active bridges observe the same request, but exactly one receives the claim and prints it.
- A request made while every bridge is offline remains pending and prints after an eligible bridge starts/reconnects.
- A duplicate client submission using the same request UUID creates one job only.
- A bridge restart or missed event does not lose queued work.
- A job with ambiguous printer outcome never auto-reprints and is visibly actionable in the dashboard.
- Dashboard counts, filters, pagination, health, and detail history agree with durable records for the caller's location.
- Unauthorized staff and printer principals cannot access admin queue data or actions.
- Operator retries/cancellations/resolutions are conflict-safe and auditable.

## Confirmed decisions

1. The first release supports one kitchen only; it has no configurable destinations or routing.
2. Known failures retry automatically up to three times after the initial attempt. After that, the job becomes `failed` and an error is logged.
3. Administrator, Manager, and Overlord users can access the dashboard and its state-changing actions.
4. Terminal jobs and their audit history are retained for one hour; active jobs are never TTL-deleted.
5. The worker is the first eligible bridge to successfully claim the job, with lease-based failover.
6. Queue presentation is latest to last (newest first). The canonical order identifier/detail to display in each row still needs confirmation.
