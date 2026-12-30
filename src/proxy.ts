import { NextResponse, type NextRequest } from "next/server";
import { checkRequest, sessionToken } from "@/lib/server/auth";

/** Previews may only be framed from localhost, so a generated app is never loaded on the factory's cookie host. */
const CSP = "frame-src http://localhost:*; frame-ancestors 'none'";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const verdict = checkRequest(
    { method: request.method, pathname, search, headers: request.headers },
    sessionToken(),
  );

  if (verdict.kind === "deny") return NextResponse.json({ error: verdict.error }, { status: verdict.status });
  if (verdict.kind === "redirect") {
    // Not a 3xx: Next treats 127.0.0.1 and localhost as one host and would rewrite Location into a loop.
    const url = verdict.location.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
    return new Response(`<!doctype html><meta http-equiv="refresh" content="0;url=${url}">`, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }
  const response = NextResponse.next();
  response.headers.set("Content-Security-Policy", CSP);
  return response;
}
