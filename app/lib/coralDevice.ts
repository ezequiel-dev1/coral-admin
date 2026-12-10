// Client for the local attendance API served by the Coral Windows app.
// The browser talks to the Windows app directly (same machine); the cloud backend never does.
// The pairing key is a local device credential: keep it in memory only, never log or persist it.

export const CORAL_DEVICE_BASE_URL = "http://127.0.0.1:8765";

export class CoralDeviceError extends Error {
  /** HTTP status, or 0 when the Coral Windows app could not be reached. */
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type DeviceDashboard = {
  deviceTime: string;
  attendanceRecordCount: number;
  auditRecordCount: number;
  userCount: number;
};

export type DeviceStatus = {
  Listener?: Record<string, unknown> | null;
  Events?: number;
};

export type DeviceEvent = {
  receivedAt: string;
  source: string;
  length: number;
  payload: string;
};

export type AttendanceRecord = {
  deviceNumber: string;
  userId: string;
  status: string;
  verification: string;
  deviceTime: string;
};

/** Audit records are only loosely specified, so fields are optional. */
export type AuditRecord = Record<string, unknown>;

export type DeviceUser = { userId: string; name: string };

async function readError(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return "";
    try {
      const body = JSON.parse(text) as { error?: unknown; message?: unknown };
      const msg = body.error ?? body.message;
      if (typeof msg === "string") return msg;
    } catch {
      /* not JSON */
    }
    return text.slice(0, 300);
  } catch {
    return "";
  }
}

async function send(path: string, pairingKey: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${CORAL_DEVICE_BASE_URL}${path}`, {
      ...init,
      headers: { "X-Coral-Device-Key": pairingKey, ...init.headers },
    });
  } catch {
    throw new CoralDeviceError(0, "unreachable");
  }
  if (!response.ok) throw new CoralDeviceError(response.status, await readError(response));
  return response;
}

// The reader accepts one SDK session at a time, and each SDK-backed endpoint opens its own.
// Run those calls one after another. Listener-backed endpoints never touch the reader, so they skip the queue.
const LISTENER_ONLY = ["/attendance/status", "/attendance/events"];
let sdkQueue: Promise<unknown> = Promise.resolve();

function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = sdkQueue.then(task, task);
  sdkQueue = result.catch(() => undefined);
  return result;
}

export async function coralDeviceRequest<T>(path: string, pairingKey: string, init: RequestInit = {}): Promise<T> {
  const usesReader = !LISTENER_ONLY.some((p) => path === p || path.startsWith(`${p}?`));
  if (usesReader) return runExclusive(() => request<T>(path, pairingKey, init));
  return request<T>(path, pairingKey, init);
}

async function request<T>(path: string, pairingKey: string, init: RequestInit): Promise<T> {
  const response = await send(path, pairingKey, init);
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function rangeQuery(from?: string, to?: string) {
  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const coralDevice = {
  dashboard: (key: string) => coralDeviceRequest<DeviceDashboard>("/attendance/dashboard", key),
  status: (key: string) => coralDeviceRequest<DeviceStatus>("/attendance/status", key),
  events: (key: string) => coralDeviceRequest<DeviceEvent[]>("/attendance/events", key),
  history: (key: string, from?: string, to?: string) =>
    coralDeviceRequest<AttendanceRecord[]>(`/attendance/history${rangeQuery(from, to)}`, key),
  audit: (key: string, from?: string, to?: string) =>
    coralDeviceRequest<AuditRecord[]>(`/attendance/audit${rangeQuery(from, to)}`, key),
  users: (key: string) => coralDeviceRequest<DeviceUser[]>("/attendance/users", key),
  saveUser: (key: string, userId: number, name: string) =>
    coralDeviceRequest<unknown>("/attendance/users", key, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, name }),
    }),
  deleteUser: (key: string, userId: string) =>
    coralDeviceRequest<unknown>(`/attendance/users/${encodeURIComponent(userId)}`, key, {
      method: "DELETE",
      headers: { "X-Coral-Confirm-User-ID": userId },
    }),
  syncTime: (key: string) => coralDeviceRequest<unknown>("/attendance/device-time/sync", key, { method: "POST" }),
  exportEventsCsv: async (key: string): Promise<Blob> => (await send("/attendance/events/export", key)).blob(),
};

/**
 * Splits a decoded event payload ("Dispositivo: 1\nUsuario: 888\nEstado: ...") into values.
 * Returns null when the payload does not have the expected five lines.
 */
export function parseEventPayload(payload: string) {
  const values = payload.split(/\r?\n/).map((line) => line.slice(line.indexOf(":") + 1).trim());
  if (values.length < 5) return null;
  return { device: values[0], userId: values[1], status: values[2], verification: values[3], deviceTime: values[4] };
}
