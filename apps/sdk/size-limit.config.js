// size-limit's hard limit for openpurchase.js, on the folder of the current version only: a folder left by an older build is not measured.
import { OUT_DIRECTORY } from "./out-directories.js";

export default [
  {
    name: "openpurchase.js (loader, merchant page)",
    path: `${OUT_DIRECTORY}/openpurchase.js`,
    brotli: true,
    limit: "25 kB",
  },
];
