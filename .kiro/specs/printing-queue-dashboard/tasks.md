# Tasks: Printing Queue and Operations Dashboard

Each task lists the requirements it satisfies. Order follows the plan's rollout sequence.

## Phase 0: Decisions
- [~] 0.1 (order identifier = order ID, confirmed; rest open) Confirm open decisions in design.md (order identifier, final-attempt lease expiry, alarm thresholds, Manager location claim). (R6.7, R3)

## Phase 1: Data and bridge hardening
- [x] 1.1 Terraform: add `jobId-index` and `location-status-index` GSIs, TTL on `expiresAt`, and the audit table with TTL. (R4.4, R4.5)
- [x] 1.2 Backfill script for `statusChangedAt` on existing items; back up the table first. Dry-run flag. (R4.6)
- [x] 1.3 Extend `KitchenPrintJob` type and statuses; add `version`. (R2.1, R4.1)
- [x] 1.4 Replace scans in `findJob` and `listClaimableKitchenJobs` with index queries. Unit tests. (R4.4)
- [x] 1.5 Audit writer (`kitchenPrintAudit.ts`, reusing the existing audit-events table instead of a new one) and transactional writes on create, claim, outcome. (R4.3)
- [x] 1.6 Claim: reject unless printer health is `ready` and bridge `active`; record `lease-expired` event on reclaim. Tests with two concurrent claimants. (R2.2, R2.3, R2.5)
- [x] 1.7 Fail route: `outcome` and `code` body, 4-attempt cap, `failed` and `unknown-outcome` transitions, operational error log. Tests for each branch. (R3)
- [x] 1.8 Terminal timestamps and `expiresAt = terminalAt + 1h`; reads filter expired items. (R2.6, R4.5)
- [ ] 1.9 Update the external bridge client to send `outcome: "ambiguous"` on timeouts (the API defaults to `known-failure`, so old builds keep working). `printAgent.ts` is not the bridge. (R3)

## Phase 2: Admin read API
- [x] 2.1 `isPrintQueueOperatorRequest` helper with location resolution; tests for each role and printer principal. (R5)
- [x] 2.2 `GET /print-queue` with filters, signed cursor, summary. (R6.2-R6.4)
- [x] 2.3 `GET /print-queue/{jobId}` and `printer-status`. (R5.4, R6.6)
- [x] 2.4 Register routes in `infra/api.tf`. (R5.5)
- [x] 2.5 Authorization tests: staff, printer principal, cross-location access. (R5)

## Phase 3: Read-only dashboard
- [x] 3.1 Add Print Queue tab to `Dashboard.tsx` with role gating and fallback. (R6.1)
- [x] 3.2 `PrintQueuePage.tsx`: cards, filters, table, pagination. (R6.2-R6.4)
- [x] 3.3 Polling hook (10 s, visibility-aware, abortable) and refresh button. (R6.5)
- [x] 3.4 Detail drawer with history. (R6.6)
- [x] 3.5 `en.json` and `es.json` strings. (R6.1)
- [~] 3.6 Formatting/URL tests done; component render tests not added (no DOM test environment in the repo); manual UAT checklist for counts matching DynamoDB. (Acceptance)

## Phase 4: Operator actions (after UAT of phases 1-3)
- [x] 4.1 Retry, cancel, resolve endpoints with `version` precondition, reason validation, 409 body, audit. (R7)
- [x] 4.2 Confirmation dialogs (no preselected resolve choice, duplicate-risk checkbox). (R7.1-R7.3)
- [x] 4.3 Conflict handling in UI: reload row and show message. (R7.5)
- [x] 4.4 Tests: concurrent bridge/operator race, ineligible-state rejection, audit record content. (R7)

## Phase 5: Alarms
- [x] 5.1 In-app alerts in the notification bell (`GET /api/admin/v1/print-queue/alerts`, `kitchenPrintAlerts.ts`) instead of CloudWatch alarms. Publish failures are recorded on the job as `publishFailedAt`. (R8)

## Final verification
- [ ] 6.1 Walk every acceptance criterion in requirements.md against UAT. 
