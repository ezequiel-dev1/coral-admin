# Requirements: Printing Queue and Operations Dashboard

Source: `docs/printing-queue-dashboard-plan.md`. Scope is a single kitchen per location; no configurable destinations or routing.

## Glossary
- **Job**: a durable kitchen-print request in `coral-kitchen-print-jobs`.
- **Bridge**: a `KitchenPrinter` device principal connected to the physical printer.
- **Lease**: time-limited claim a bridge holds on a job.
- **Operator**: Administrator, Manager, or Overlord user.
- **Terminal state**: `printed`, `failed`, `unknown-outcome`, `cancelled` once resolved (see R2.6).

## R1. Job submission and idempotency
1. WHEN an authorized web or POS client submits a print request, THE system SHALL persist a job in `pending` and return it, whether or not the client can reach the printer.
2. THE system SHALL derive `locationId` from authenticated claims or device registration, never from request JSON.
3. WHEN a request repeats the same `locationId + destination + clientRequestId`, THE system SHALL return the existing job and create no second job.
4. WHEN no bridge is online, THE job SHALL remain `pending` until an eligible bridge claims it.

## R2. Queue lifecycle
1. THE system SHALL support states `pending`, `claimed`, `printed`, `failed`, `unknown-outcome`, `cancelled`.
2. WHEN a bridge claims a job, THE system SHALL use a conditional write so exactly one claimant succeeds, oldest job first, and set a lease expiry.
3. THE system SHALL reject claims from a bridge whose printer health is `error`, `paused`, or `offline`.
4. THE system SHALL accept `complete`, `fail`, and release only from the lease owner while the lease is unexpired.
5. WHEN a lease expires, THE job SHALL become claimable by another bridge and the dashboard SHALL label it `lease expired`.
6. WHEN a job reaches `printed`, `failed`, `unknown-outcome` (until resolved), or `cancelled`, THE system SHALL stamp the terminal timestamp and start the retention clock.
7. Events SHALL be wake-up hints only. Bridges SHALL also reconcile the durable queue at startup, reconnect, and on a bounded interval.

## R3. Retry and outcome handling
1. WHEN a bridge reports a known pre-print failure, THE system SHALL return the job to `pending` until the initial attempt plus three automatic retries (4 attempts) have failed.
2. WHEN the fourth attempt fails, THE system SHALL set `failed`, store the error code and history, and log an operational error.
3. WHEN a bridge reports a timeout or ambiguous result, THE system SHALL set `unknown-outcome` immediately and SHALL NOT auto-retry.
4. `printed` SHALL mean printer/driver acknowledgement only.

## R4. Data, audit, retention
1. THE job record SHALL add `statusChangedAt`, `lastAttemptAt`, `completedAt`/`failedAt`/`cancelledAt`, `outcomeDetail`, `resolution`, `resolvedBy`, `resolvedAt`.
2. `outcomeDetail` SHALL be a bounded non-sensitive code and SHALL NOT contain ticket notes or credentials.
3. THE system SHALL write immutable audit events for create, claim, lease expiry, outcome, and each operator action.
4. THE system SHALL NOT scan the table for dashboard queries or for lookup by job ID; it SHALL use indexes.
5. Terminal jobs and their audit events SHALL expire one hour after terminal resolution. Active jobs (`pending`, `claimed`) SHALL NOT have a TTL.
6. Existing `pending`, `claimed`, `printed` records SHALL keep working after migration.

## R5. Access control
1. Requesters SHALL create jobs only for their derived location.
2. `KitchenPrinter` principals SHALL list, claim, complete, and release only their location's jobs and SHALL have no admin access.
3. Only Administrator, Manager, and Overlord SHALL read the admin queue API or perform actions. Other staff and printer principals SHALL receive 403.
4. Admin responses SHALL NOT include device refresh tokens, bridge URLs, or printer credentials.
5. Admin routes SHALL be separate from `/api/kitchen/v1/*`.

## R6. Dashboard page
1. THE dashboard SHALL add **Print Queue** under **Management**, visible to Administrator, Manager, Overlord, with the existing unauthorized-tab fallback and English and Spanish labels.
2. THE page SHALL show cards: pending count and oldest pending age; claimed count and oldest lease age; failed plus unknown-outcome count for the range; printer health (`ready`, `reconnecting`, `error`, `paused`, `offline`) with label, last heartbeat, last successful print.
3. THE page SHALL show a paginated table, newest first, with columns Status, Requested, Order, Destination, Requester, Assigned bridge, Attempts, Updated, Actions.
4. Default filters SHALL be: the location's kitchen, non-terminal states, previous hour. Available filters: status, requested/updated range, order ID or sale code, requester, bridge/device, needs attention.
5. THE page SHALL poll every 10 seconds while visible, offer a refresh button, and preserve filters, cursor, and error state.
6. Selecting a row SHALL open a drawer with identifiers, order link, timestamps, requester, bridge, lease expiry, attempts, outcome code, and chronological history. It SHALL NOT show ticket contents.
7. THE Order column SHALL show the canonical order/sale identifier linking to the existing order view. **OPEN: which identifier is canonical (order ID vs sale code) is unconfirmed.**

## R7. Operator actions (phase 2)
1. **Retry**: only `failed`; confirmation dialog; returns job to `pending` with attempt count reset for a new cycle.
2. **Cancel**: only `pending` or expired/unowned claim; reason required; prevents later printing.
3. **Resolve unknown outcome**: choose "confirmed printed" or "safe to retry"; no default selection; reason and duplicate-print acknowledgement required.
4. Each action SHALL require a bounded reason, a status precondition, and SHALL record actor, timestamp, and audit event.
5. WHEN the job changed since the dashboard loaded it, THE API SHALL return `409 Conflict`.
6. THE system SHALL NOT offer force-claim, force-print, or force-complete.

## R8. Alerts
1. THE dashboard notification bell (Administrator, Manager, Overlord) SHALL show an alert while each condition holds, listed above other notifications and counted in the badge until the operator opens it:
   - **aged pending**: a pending job older than 2 minutes.
   - **no bridge**: aged pending work exists and no bridge can take it (none reported, in `error` or `paused`, or silent for 3 minutes).
   - **expired claim**: a lease expired more than 5 minutes ago.
   - **recurring failures**: 3 or more `failed` or `unknown-outcome` jobs within 15 minutes.
   - **publish errors**: 5 or more jobs whose event could not be published within 5 minutes.
2. Alerts SHALL clear on their own when the condition clears, and SHALL NOT fire when the printer is idle with nothing waiting.
3. Alerts SHALL be derived from current queue state; none are stored. No email, SNS or CloudWatch alarm is part of this release.

## Acceptance criteria
- Two active bridges see one request; exactly one claims and prints it.
- A request made while all bridges are offline prints after one reconnects.
- A duplicate request UUID yields one job.
- A bridge restart or missed event loses no work.
- An ambiguous outcome never auto-reprints and appears as actionable.
- Dashboard counts, filters, pagination, health, and history match durable records for the caller's location.
- Unauthorized staff and printer principals get 403 on admin routes.
- Operator actions are conflict-safe and audited.
