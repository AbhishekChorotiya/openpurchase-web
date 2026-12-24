// Vite plugin: the message catalogs, parsed when they are loaded. The frames build, the unit tests and Storybook share it, so the
// code reads one shape of a message everywhere.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { parse } from "@formatjs/icu-messageformat-parser";

const require = createRequire(import.meta.url);
const CATALOG_IMPORT = /^@openpurchase\/assets\/locales\/(en|ar)\.json$/;
const VIRTUAL_CATALOG = "\0op-catalog:";

// The catalogs are parsed at build time (the ICU parser throws on malformed ICU), keyed in sorted order, so the
// frames ship no ICU parser: the parser import inside intl-messageformat is pointed at its no-parser entry.
export function precompiledCatalogs() {
  return {
    name: "op:precompiled-catalogs",
    enforce: "pre",
    async resolveId(source, importer, options) {
      const catalog = CATALOG_IMPORT.exec(source);
      if (catalog) return `${VIRTUAL_CATALOG}${catalog[1]}`;
      if (source === "@formatjs/icu-messageformat-parser" && importer) {
        return this.resolve("@formatjs/icu-messageformat-parser/no-parser.js", importer, {
          ...options,
          skipSelf: true,
        });
      }
      return null;
    },
    load(id) {
      if (!id.startsWith(VIRTUAL_CATALOG)) return null;
      const file = require.resolve(
        `@openpurchase/assets/locales/${id.slice(VIRTUAL_CATALOG.length)}.json`,
      );
      this.addWatchFile(file);
      const messages = JSON.parse(readFileSync(file, "utf8"));
      const ast = Object.fromEntries(
        Object.keys(messages)
          .sort()
          .map((key) => [key, parse(messages[key])]),
      );
      return `export default ${JSON.stringify(ast)};`;
    },
  };
}
