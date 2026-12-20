// Request proxy (Next 16's name for middleware): sets a per-request CSP nonce for the dynamic pages.
import { NextResponse, type NextRequest } from "next/server";

import { LOCAL_SDK_ORIGIN } from "./dev-config";

export function proxy(request: NextRequest): NextResponse {
  const nonce = btoa(crypto.randomUUID());
  const isDev = process.env.NODE_ENV === "development";
  // No nonce goes to loadOpenPurchase: 'strict-dynamic' trusts the script that Next's nonced bundle inserts.
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // The wallet buttons (express element, the payment element's strip) are SDK frames too: the wallet page nests inside
    // them, so the page's CSP needs no wallet or vendor host.
    `frame-src ${LOCAL_SDK_ORIGIN}`,
    `connect-src 'self' ${LOCAL_SDK_ORIGIN}${isDev ? " ws:" : ""}`,
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");

  // Next reads the nonce from the request's CSP header and applies it to its own scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  // The page hands the same nonce to the resource hints (`OpResourceHints`), which are not Next's own scripts.
  requestHeaders.set("x-nonce", nonce);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
