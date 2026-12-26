// The build folders the checks scan, shared by check-chunks.js and check-sizes.js.
// Arguments (both scripts): `[dist-dir [wallet-dist-dir]]`; with none, the folders of the current version. No build removes the folder of an
// older version, so those are never checked.
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { OUT_DIRECTORY, WALLET_OUT_DIRECTORY } from "../out-directories.js";

const builtFolders = (directory) => [resolve(directory)].filter((path) => existsSync(path));

/** The SDK-origin folders and the wallet-origin folders to check, from the script's arguments. */
export function distFolders(args) {
  const [dist, walletDist] = args;
  if (!dist) {
    return {
      directories: builtFolders(OUT_DIRECTORY),
      walletDirectories: builtFolders(WALLET_OUT_DIRECTORY),
    };
  }
  return {
    directories: [resolve(dist)],
    walletDirectories: walletDist ? [resolve(walletDist)] : [],
  };
}
