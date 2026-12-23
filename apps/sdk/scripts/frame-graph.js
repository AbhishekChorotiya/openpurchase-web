// The module graph of a built frame page, shared by check-chunks.js and check-sizes.js.
// It starts from the scripts, preloads and stylesheets the page names, then follows the chunks those import: static
// imports, dynamic imports and the backtick form the build emits for lazy chunks. Chunk names play no part.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PAGE_ASSET = /(?:src|href)="[^"]*\/assets\/([^"/]+\.(?:js|css))"/g;
const CHUNK_IMPORT = /(?:from|import)\s*\(?\s*["'`]\.\/([^"'`/]+\.js)["'`]/g;

const matches = (text, pattern) => Array.from(text.matchAll(pattern), (match) => match[1]);

/** Returns the files a page loads (scripts, lazy chunks and stylesheets) as a map from file name to its bytes. */
export function frameGraph(directory, page) {
  const pending = matches(readFileSync(join(directory, page), "utf8"), PAGE_ASSET);
  const files = new Map();
  for (const name of pending) {
    if (files.has(name)) continue;
    const bytes = readFileSync(join(directory, "assets", name));
    files.set(name, bytes);
    if (name.endsWith(".js")) pending.push(...matches(bytes.toString("utf8"), CHUNK_IMPORT));
  }
  return files;
}

/** The scripts among a page's files, as [name, bytes] pairs (stylesheets left out). */
export const scriptsOf = (files) => Array.from(files).filter(([name]) => name.endsWith(".js"));
