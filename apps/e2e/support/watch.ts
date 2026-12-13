// Page-level watchers shared by the example specs.
import { type Page, type Request } from "@playwright/test";

declare global {
  interface Window {
    /** CSP violations the init script below records in the page. */
    __cspViolations: string[];
  }
}

/** Mock E1 (payment methods list): GET /payments/<id>/client on the mock backend. */
const E1_PATH = /^\/payments\/[^/]+\/client$/;

/** Mock E2 (SDK config): GET /v1/sdk/configs/web/sdk_config.json on the mock backend. */
const E2_PATH = "/v1/sdk/configs/web/sdk_config.json";

/** Counts the GETs of one mock backend path from the page and its frames. */
function countGets(page: Page, matches: (pathname: string) => boolean): () => number {
  let count = 0;
  page.on("request", (request: Request) => {
    if (request.method() !== "GET") return;
    const url = new URL(request.url());
    if (url.origin === "http://localhost:5252" && matches(url.pathname)) count += 1;
  });
  return () => count;
}

/** Counts E1 GETs from the page and its frames. */
export const countListRequests = (page: Page): (() => number) =>
  countGets(page, (pathname) => E1_PATH.test(pathname));

/** Counts E2 GETs (retries included) from the page and its frames. */
export const countSdkConfigRequests = (page: Page): (() => number) =>
  countGets(page, (pathname) => pathname === E2_PATH);

export interface PageProblems {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  readonly cspViolations: () => Promise<string[]>;
}

/** Collects console errors, uncaught page errors and `securitypolicyviolation` events of the top document. */
export async function watchProblems(page: Page): Promise<PageProblems> {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  await page.addInitScript(() => {
    const violations: string[] = [];
    Object.defineProperty(window, "__cspViolations", { value: violations });
    document.addEventListener("securitypolicyviolation", (event) => {
      violations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return {
    consoleErrors,
    pageErrors,
    cspViolations: () => page.evaluate(() => window.__cspViolations),
  };
}
