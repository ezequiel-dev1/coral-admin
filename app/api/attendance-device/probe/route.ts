import { NextRequest, NextResponse } from "next/server";
import { Socket } from "node:net";
import { isAdminRequest } from "@/app/lib/adminAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

function probe(host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const socket = new Socket();
    const finish = (error?: Error) => { socket.destroy(); error ? reject(error) : resolve(Date.now() - startedAt); };
    socket.setTimeout(2_500);
    socket.once("connect", () => finish());
    socket.once("timeout", () => finish(new Error("timeout")));
    socket.once("error", (error) => finish(error));
    socket.connect(port, host);
  });
}

export async function POST(request: NextRequest) {
  if (!isAdminRequest(request)) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  let body: { host?: unknown; port?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ ok: false, code: "invalidInput" }, { status: 400 }); }
  const host = typeof body.host === "string" ? body.host.trim() : "";
  const port = typeof body.port === "number" ? body.port : Number.NaN;
  if (!IPV4.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) return NextResponse.json({ ok: false, code: "invalidInput" }, { status: 400 });
  try { return NextResponse.json({ ok: true, host, port, latencyMs: await probe(host, port) }); }
  catch (error) { return NextResponse.json({ ok: false, host, port, code: error instanceof Error && error.message === "timeout" ? "timeout" : "unreachable" }, { status: 502 }); }
}
