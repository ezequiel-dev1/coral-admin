import { authedFetch } from "./apiFetch";

/**
 * authedFetch for /api/attendance/*. CloudFront rewrites 403 and 404 responses (its SPA fallback) into a
 * 200 HTML page, which would make a rejected request look like a success. Turn that back into a 403.
 */
export async function attendanceFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const res = await authedFetch(input, init);
  if (res.ok && (res.headers.get("content-type") ?? "").includes("text/html")) {
    return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
  }
  return res;
}
