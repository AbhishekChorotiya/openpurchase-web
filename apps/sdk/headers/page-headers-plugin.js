// A Vite preview-server plugin for the dev servers: it answers each page with the headers the table declares for it, so a CSP violation
// shows up in the browser console while developing. `site` picks the pages this server owns: the SDK origin serves the frames, the wallet origin
// the vendor pages.
import { pageHeaders } from "./page-headers.js";

export function pageHeadersPlugin(site, defines) {
  const table = pageHeaders(defines);
  return {
    name: "op:page-headers",
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        const page = table[new URL(request.url, "http://x").pathname.split("/").pop()];
        if (page?.site === site) {
          for (const [name, value] of Object.entries(page.headers)) response.setHeader(name, value);
          // Pages are rebuilt on every change, so the table's cache lifetime would serve stale ones.
          response.setHeader("Cache-Control", "no-store");
        }
        next();
      });
    },
  };
}
