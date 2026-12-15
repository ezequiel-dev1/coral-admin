# Design: Printing Queue and Operations Dashboard

## Existing code (verified)
- `app/lib/kitchenPrintJobs.ts`: create (idempotent Put), `findJob` and `listClaimableKitchenJobs` use **Scan**, claim/finish via conditional Update, 90 s lease. Failure currently returns the job to `pending` with no attempt cap.
- `app/lib/kitchenPrinterStatus.ts`: heartbeat Put, `getPrinterHealth` derives `offline` after 90 s.
- Device routes: `app/api/kitchen/v1/{print-jobs,printer-status}`, `.../[jobId]/{claim,complete,fail}`. POS routes: `app/api/pos/v1/orders/[orderId]/print-jobs`, `.../kitchen-printer-status`.
- Infra: `infra/dynamodb-kitchen-print-jobs.tf` (hash key `idempotencyKey` only), `infra/kitchen-print-events.tf`, routes in `infra/api.tf` `local.api_routes`.
- Auth: `app/lib/adminAuth.ts`. `isAdminRequest` allows only Administrator/Overlord, so **Manager is not covered**; a new helper is needed.
- Dashboard: `app/Dashboard.tsx` hash-routed tab list; Management group items near line 227. Locales in `app/locales/{en,es}.json`.

## Data model
Job item gains: `statusChangedAt`, `lastAttemptAt`, `completedAt|failedAt|cancelledAt`, `outcomeDetail`, `resolution`, `resolvedBy`, `resolvedAt`, `expiresAt` (epoch seconds, set only on terminal), `version` (integer for optimistic concurrency). `status` adds `unknown-outcome`, `cancelled`. `updatedAt` is kept and mirrors `statusChangedAt` for compatibility.

Audit events reuse the existing `audit-events` table (PK `entityId` = `kitchen-print-job#<jobId>`, SK `eventId`), same shape as order audit events, plus an `expiresAt` TTL attribute (enabled on the table; only print-job events set it). Events written before a job is terminal carry a 7-day backstop that is shortened to terminal + 1 h when the job resolves. `unknown-outcome` jobs carry no TTL until an operator resolves them. Written with the same transaction as the state change where feasible (`TransactWriteItems`).

### Indexes on `kitchen-print-jobs`
- `GSI jobId-index`: PK `id`. Replaces `findJob` scan.
- `GSI location-status-index`: PK `locationId`, SK `statusChangedAt`. Dashboard list is one Query per range, filtered by status. Chosen over a status-partition key because the volume is one kitchen and one-hour terminal retention; the filter cost is trivial. Revisit if volume grows.
- Claimable listing: Query `location-status-index` for the location with filter `status = pending OR (claimed AND claimExpiresAt <= now)`; replaces the scan.
- TTL attribute `expiresAt` on the job table. Absent on active jobs, so they never expire. TTL deletion lag (up to ~48 h) means reads must also filter `expiresAt > now`.

Migration: GSIs are additive; existing items lacking `statusChangedAt` are backfilled by a one-off script using `updatedAt`. Back up the table first.

## State machine
```
pending --claim--> claimed --printed--> printed
                     |--known fail, attempts<4--> pending
                     |--known fail, attempts=4--> failed --retry(op)--> pending
                     |--timeout/ambiguous------> unknown-outcome --resolve(op)--> printed | pending
pending | expired claim --cancel(op)--> cancelled
claimed (lease expired) --claim--> claimed (attemptCount+1)
```
- All transitions are conditional `UpdateItem` with `status` (and for bridge calls `claimedBy` and `claimExpiresAt > now`) in the ConditionExpression; operator calls also require `version = :expected`.
- `attemptCount` increments on claim. Retry resets it to 0 for a new cycle. `fail` route: if `attemptCount >= 4` then `failed`, else `pending`.
- Lease expiry has no timer. A claimed job with `claimExpiresAt <= now` is treated as expired at read time; the next claim writes a `lease-expired` audit event. A lease-expired job reclaimed after the final attempt (attemptCount 4) becomes `unknown-outcome` rather than a fifth attempt (open: confirm, since the plan is silent).
- `fail` request body gains `outcome: "known-failure" | "ambiguous"` and `code` (enum, bounded). Bridge clients must send it; absent value is treated as `known-failure` for backward compatibility.

## Claim eligibility
`claim` route loads `getPrinterHealth(locationId)` for the caller's device and rejects with 409 `printer-unavailable` unless `bridgeState = active` and `health = ready`. Health is a pre-check, not atomic with the claim; the lease bounds the exposure.

## Admin API (`app/api/admin/v1/print-queue/...`)
New helper `isPrintQueueOperatorRequest(req)` in `adminAuth.ts` accepting Administrator, Manager, Overlord, and resolving `locationId` from claims (same mechanism the POS routes use; confirm the claim name during implementation). Printer device tokens are rejected.

| Route | Behavior |
| --- | --- |
| `GET /print-queue` | Query params: `status[]`, `from`, `to`, `orderId`, `requester`, `bridge`, `attention`, `limit` (default 25, max 100), `cursor`. Returns `{ summary, items, nextCursor }`. Cursor is base64url of the last row's `(statusChangedAt, id)` (keyset). It is not signed: it only sets the page position, and location and filters are re-applied from the token on every request. The location partition is loaded and filtered in memory, which is bounded by one-hour terminal retention. Default range is the last hour. |
| `GET /print-queue/{jobId}` | Job plus audit events, location-checked; 404 for other locations. |
| `GET /print-queue/printer-status` | Health, printer name, last heartbeat, last print. Omits `deviceId` secrets and URLs. |
| `POST /{jobId}/retry` | Body `{ reason, expectedVersion }`. |
| `POST /{jobId}/cancel` | Body `{ reason, expectedVersion }`. |
| `POST /{jobId}/resolve` | Body `{ decision: "printed"\|"retry", reason, acknowledgeDuplicateRisk: true, expectedVersion }`. |

`reason`: trimmed, 3-200 chars. Failed precondition returns `409 { error: "conflict", current }`. Summary counts come from a Query over the location's active and last-hour items (small set), not a separate counter.

Each route is added to `local.api_routes` in `infra/api.tf` with Cognito JWT required.

## Dashboard UI
- New `app/pages/PrintQueuePage.tsx`; tab key `"Print Queue"` in the Management group of `Dashboard.tsx`, visible when the user's group is Administrator, Manager, or Overlord (note `administrator: true` currently gates on Administrator/Overlord; check how Manager is handled in the tab filter).
- Components: summary cards, filter bar, results table with cursor pagination, detail drawer (read-only), action dialogs (phase 2, gated by the same roles).
- Data: polling hook with 10 s interval, paused when `document.hidden`, aborts in-flight requests on filter change, keeps previous data on error and shows an error banner.
- Strings under `printQueue.*` in `en.json` and `es.json`.
- Times: absolute plus relative age; stale claims show a "Lease expired" badge. Tests use fixed clocks.

## Alerts
In-app, not CloudWatch. `GET /api/admin/v1/print-queue/alerts` loads the location's jobs and printer health and runs `deriveAlerts` (pure, tested). `Dashboard.tsx` polls it every 10 s for Administrator, Manager and Overlord and lists the result at the top of the bell menu. Each alert has a `key` built from its earliest timestamp, so a dismissed alert returns only for a new incident. Publish failures are recorded as `publishFailedAt` on the job (no version bump) by the create route and by retry/resolve. A no-bridge alert needs aged pending work, so an idle printer after closing raises nothing.

## Security notes
- No request-supplied location anywhere. All queries and conditional writes include `locationId`.
- Reasons are stored as plain text and rendered escaped.
- Audit records are append-only (no update/delete IAM for the app role except TTL).

## Open decisions
1. ~~Order column identifier~~: decided, order ID.
2. Lease expiry on the final attempt: `unknown-outcome` (proposed) or another attempt.
3. Alarm thresholds. Decided: a pending job older than 2 minutes counts as needing attention (matches `PENDING_ATTENTION_MS`). Decided: expired claim 5 min, recurring failures 3 in 15 min, no bridge silent 3 min while work waits, publish errors 5 in 5 min.
4. Whether `Manager` location claim exists in the token today.
