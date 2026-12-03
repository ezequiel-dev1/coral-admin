import { NextRequest, NextResponse } from "next/server";
import { createUberOrder, markUberOrderCancelled, setUberWorkflowStatus } from "@/app/lib/dynamodb-server";
import { acceptUberOrder, getUberOrder, toCoralUberOrder, verifyUberSignature } from "@/app/lib/uber-eats";
import { APP_ENV } from "@/app/lib/tables";
export const dynamic = "force-dynamic";
type UberEvent = { event_type?: string; meta?: { resource_id?: string }; resource_id?: string };
/** Uber sends the environment the event came from. UAT takes sandbox only, production takes live only. */
const EXPECTED_SANDBOX = APP_ENV !== "production";
export async function POST(req: NextRequest) {
  // Uber signs with the webhook Signing Key set in the dashboard (the Secondary key
  // covers rotation). Without one configured, fall back to the client secret.
  const keys = [process.env.UBER_EATS_WEBHOOK_SIGNING_KEY, process.env.UBER_EATS_WEBHOOK_SIGNING_KEY_SECONDARY].filter((key): key is string => Boolean(key));
  if (!keys.length && process.env.UBER_EATS_CLIENT_SECRET) keys.push(process.env.UBER_EATS_CLIENT_SECRET);
  if (!keys.length) return NextResponse.json({ error: "Uber Eats webhook is not configured" }, { status: 500 });
  const rawBody = await req.text();
  const signature = req.headers.get("x-uber-signature");
  if (!keys.some((key) => verifyUberSignature(rawBody, signature, key))) {
    return NextResponse.json({ error: "Invalid Uber signature" }, { status: 401 });
  }
  let event: UberEvent;
  try { event = JSON.parse(rawBody) as UberEvent; } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const orderId = event.meta?.resource_id ?? event.resource_id;
  if (!orderId) return NextResponse.json({ error: "Missing Uber order id" }, { status: 400 });
  const environment = req.headers.get("x-environment");
  if ((environment === "sandbox") !== EXPECTED_SANDBOX) {
    return NextResponse.json({ error: `This webhook accepts ${EXPECTED_SANDBOX ? "sandbox" : "production"} events only` }, { status: 400 });
  }
  try {
    if (event.event_type === "orders.cancel" || event.event_type === "orders.failure") {
      await markUberOrderCancelled(orderId);
      return new NextResponse(null, { status: 200 });
    }
    if (event.event_type !== "orders.notification" && event.event_type !== "orders.scheduled.notification") {
      return new NextResponse(null, { status: 200 });
    }
    const order = toCoralUberOrder(await getUberOrder(orderId, environment));
    await createUberOrder(order);
    // Accept right away or Uber auto-cancels the order. Both steps are idempotent
    // (accept tolerates 409), so an Uber retry after a partial failure finishes the job.
    // Printing is manual: staff get an alert in the app and print the ticket themselves.
    await acceptUberOrder(orderId, order.id, environment);
    await setUberWorkflowStatus(order.id, "preparing");
    return new NextResponse(null, { status: 200 });
  } catch (err) {
    console.error("[uber-eats] webhook processing failed:", err);
    return NextResponse.json({ error: "Uber order processing failed" }, { status: 500 });
  }
}
