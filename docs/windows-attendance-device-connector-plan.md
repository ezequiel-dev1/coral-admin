# Coral Windows App — Device Event Sync Plan

## Goal

Extend `coral-windows-app` into a local attendance connector:

```text
Realand fingerprint device
  → local TCP / vendor SDK
  → coral-windows-app
  → POST /api/attendance/v1/device-events
  → Coral Admin attendance records
```

The Windows app is responsible for reliably collecting every device event available through the Realand protocol and delivering it to Coral Admin. It must work through temporary internet outages without losing or duplicating events.

## Boundary and privacy

- The fingerprint device remains the system that stores biometric templates.
- The Windows app must never upload fingerprint templates, biometric images, passwords, or device-admin credentials.
- Coral Admin receives normalized event data plus limited raw metadata needed for troubleshooting.
- The connector must communicate with Coral Admin over HTTPS.
- The device remains reachable only on the local restaurant LAN; do not expose it to the internet.

## Event model

The Realand protocol may return only an attendance log with a user ID and timestamp. It may also expose verification method, direction, door/access outcome, alarms, and system status depending on firmware.

The connector must preserve everything it receives while translating known event codes into Coral's canonical event types.

### Canonical event types

| Category | `eventType` | Purpose |
|---|---|---|
| Attendance | `clock_in` | Employee starts a shift |
| Attendance | `clock_out` | Employee ends a shift |
| Attendance | `break_start` | Employee begins a break |
| Attendance | `break_end` | Employee returns from a break |
| Attendance | `attendance_punch` | Device provided a timestamp but no reliable direction/type |
| Identification | `verification` | Successful identity verification not classified as attendance |
| Access | `access_granted` | Door/access approval, if enabled later |
| Access | `access_denied` | Door/access rejection, if available |
| Device | `device_online` | Reader became reachable |
| Device | `device_offline` | Reader became unreachable after previously being online |
| Device | `device_restart` | Reader restart/reboot detected |
| Device | `device_configuration_changed` | Relevant configured value changed |
| Device | `device_alarm` | Tamper, duress, forced-door, or other alarm if available |
| Sync | `sync_started` | Connector began an import cycle |
| Sync | `sync_completed` | Connector completed an import cycle |
| Sync | `sync_failed` | Connector could not retrieve or process device logs |
| Unknown | `device_event` | Any vendor event not yet mapped to a canonical type |

For the initial attendance rollout, the likely primary types are `attendance_punch`, `clock_in`, and `clock_out`.

If the device does not provide a trustworthy entry/exit field, the connector must send `attendance_punch`, not guess. Coral Admin can later classify it based on shift state or manager review.

## Request payload

The connector should submit events in batches, such as 25–100 events per request.

```json
{
  "connectorId": "coral-windows-restaurant-01",
  "locationId": "coral-restaurant-main",
  "sentAt": "2026-12-09T18:00:00.000Z",
  "events": [
    {
      "eventId": "01JEF3JYM54BEH2A0AKAXW8F7M",
      "deviceId": "realand-front-clock-01",
      "deviceLogId": "483920",
      "deviceUserId": "123",
      "eventType": "attendance_punch",
      "occurredAt": "2026-12-09T17:45:00-08:00",
      "receivedAt": "2026-12-10T01:45:04.000Z",
      "verificationMethod": "fingerprint",
      "direction": null,
      "rawEventCode": "0",
      "rawMetadata": {
        "vendor": "Realand",
        "model": "M-F151",
        "firmware": "FTRAC v1.0.2359SA"
      }
    }
  ]
}
```

### Field requirements

| Field | Required | Notes |
|---|---:|---|
| `eventId` | Yes | Connector-generated UUID/ULID. Stable across retries. |
| `connectorId` | Yes | Identifies the installed Windows connector. |
| `locationId` | Yes | Restaurant/location derived from connector registration. |
| `deviceId` | Yes | Stable local identifier for the physical reader. |
| `deviceLogId` | Preferred | Native event/log ID from the reader; best deduplication key. |
| `deviceUserId` | Optional | Device enrollment/user ID; absent for device-only events. |
| `eventType` | Yes | One canonical type from the list above. |
| `occurredAt` | Yes | Original device timestamp, including timezone offset. |
| `receivedAt` | Yes | Time the connector retrieved the event. |
| `verificationMethod` | Optional | `fingerprint`, `card`, `password`, `face`, `unknown`. |
| `direction` | Optional | `in`, `out`, `unknown`; do not infer without a reliable source. |
| `rawEventCode` | Optional | Vendor code kept for debugging/mapping evolution. |
| `rawMetadata` | Optional | Small, non-biometric diagnostic fields only. |

## Authentication and connector registration

Do not use an employee or administrator Cognito token in the Windows app.

Instead, provision a dedicated connector identity.

### Registration flow

1. An administrator opens a Coral Admin **Attendance devices** page.
2. Coral creates a one-time activation code or QR code.
3. An administrator enters or scans it in `coral-windows-app`.
4. The app exchanges it for a connector credential.
5. The credential is stored using Windows DPAPI or Credential Manager.
6. The API returns the connector's allowed `locationId`, `connectorId`, and permitted device configuration.

The API derives `locationId` from the connector credential. The connector should not be able to claim another restaurant location by changing request JSON.

## Local persistence and retry queue

The app needs a durable local outbox, preferably SQLite.

Suggested tables:

```text
connector_settings
device_configurations
device_sync_cursors
outbound_events
sync_attempts
```

### `outbound_events`

```text
event_id             primary key
device_id
device_log_id
occurred_at
payload_json
status               pending | sending | accepted | rejected
attempt_count
next_attempt_at
last_error
created_at
accepted_at
```

Create a unique index when a device log ID exists:

```text
UNIQUE(device_id, device_log_id)
```

For devices without a usable native log ID, deduplicate with a deterministic local key based on:

```text
device_id + device_user_id + occurred_at + raw_event_code
```

That fallback should be documented as less reliable than a native device record ID.

### Retry behavior

- Persist the event locally before calling Coral Admin.
- Retry transient failures using exponential backoff.
- Example schedule: 15 sec, 1 min, 5 min, 15 min, 1 hr, then every 6 hr.
- Treat timeouts, DNS errors, connection failures, `429`, and `5xx` as retryable.
- Treat malformed payloads and unsupported event types as non-retryable; surface them in the connector UI.
- Keep accepted records for a short audit window, then prune them.
- Never delete a pending record solely because it is old.

## API contract

### Endpoint

```http
POST /api/attendance/v1/device-events
```

### Headers

```http
Authorization: Bearer <connector-token>
Content-Type: application/json
Idempotency-Key: <batch-id>
X-Coral-Connector-Version: 1.0.0
```

### Success response

The endpoint should return per-event results, not only a single batch success flag.

```json
{
  "accepted": [
    {
      "eventId": "01JEF3JYM54BEH2A0AKAXW8F7M",
      "attendanceEventId": "att_evt_01JEF3KX7B7P8Y5F1W7V6E3X1A",
      "status": "created"
    }
  ],
  "duplicates": [
    {
      "eventId": "01JEF3JYN1JMSYE2S4PGR7Q4BR",
      "status": "already_processed"
    }
  ],
  "rejected": []
}
```

The connector marks both `created` and `already_processed` events as accepted locally.

### Rejection response

```json
{
  "accepted": [],
  "duplicates": [],
  "rejected": [
    {
      "eventId": "01JEF3JYM54BEH2A0AKAXW8F7M",
      "code": "UNKNOWN_DEVICE_USER",
      "message": "No Coral employee is mapped to device user 123."
    }
  ]
}
```

The connector retains the event, marks it `rejected`, and presents it to an administrator. It should not silently discard it.

## Coral API responsibilities

The endpoint should:

1. Authenticate the connector identity.
2. Derive the permitted restaurant location from the credential.
3. Verify each device belongs to that connector and location.
4. Validate the event schema and timestamp.
5. Deduplicate using `eventId`, then `deviceId + deviceLogId`.
6. Map `deviceUserId` to a Coral employee when applicable.
7. Save the original device event immutably.
8. Return per-event results.
9. Audit connector/device metadata, failures, and administration actions.

Attendance calculation—such as “this is a clock out because the employee is currently clocked in”—should happen in Coral Admin as a separate derived rule. Preserve the original device event unchanged.

## Device polling flow

```text
Every 30–60 seconds:
  1. Confirm the reader TCP connection.
  2. Ask the reader for records newer than its persisted sync cursor.
  3. Save every received record to the local outbox.
  4. Advance the cursor only after durable local storage succeeds.
  5. Post pending records to Coral Admin in batches.
  6. Mark accepted/duplicate records complete.
  7. Retry only unresolved records later.
```

Avoid advancing the cursor only after a cloud upload. That could cause a large repeated import after an internet failure. The local durable outbox is the source of truth between device and cloud.

## Windows app UI

Add an **Attendance Connector** area with:

- Device name, IP address, port, and connection state
- Last reader contact time
- Last successful Coral upload
- Last device log imported
- Pending event count
- Rejected event count
- Manual **Sync now** action
- Device-user-to-employee mapping link
- Copyable diagnostics for support

Example status:

```text
Reader: Connected · 192.168.132.175:4370
Last reader sync: 12 seconds ago
Cloud sync: Healthy · 4 events uploaded today
Pending uploads: 0
Needs review: 2 unknown device-user IDs
```

## Implementation phases

### Phase 1 — Connectivity

- Add device IP/port configuration.
- Implement a safe TCP reachability test.
- Persist status and diagnostics.
- Do not alter reader settings.

### Phase 2 — Vendor protocol proof

- Integrate the Realand 2911 SDK/protocol.
- Retrieve one “new log” record.
- Record the raw payload locally.
- Identify available fields: log ID, user ID, timestamp, verification method, direction/event code.

### Phase 3 — Local outbox

- Add SQLite event storage, cursor storage, deduplication, and retry logic.
- Build a test mode that can replay saved raw device responses.
- Ensure a network outage cannot lose a punch.

### Phase 4 — Coral API

- Implement `POST /api/attendance/v1/device-events`.
- Add connector registration and connector-scoped authentication.
- Validate, deduplicate, map, and persist events.
- Return per-event statuses.

### Phase 5 — Operations UI

- Add connector health and error views in both the Windows app and Coral Admin.
- Add employee/device-user mapping.
- Add alerting for prolonged offline state or growing queue.

### Phase 6 — Pilot

- Enroll a small set of employees.
- Run alongside the current attendance process for at least two pay periods.
- Compare source device logs against Coral records daily.
- Resolve ambiguous device event mapping before relying on automated payroll calculations.

## Acceptance criteria

The integration is ready for a pilot when it can demonstrate all of the following:

- A device event appears in Coral Admin within two minutes.
- Removing the internet connection does not lose device punches.
- Reconnecting uploads queued events exactly once.
- Restarting the Windows app does not lose its queue or sync cursor.
- A repeated device log does not create a duplicate Coral attendance event.
- Unknown employee/device-user mappings are visible and actionable.
- No biometric template, fingerprint image, or device administrator credential is sent to Coral Admin.
