// The build folders the checks scan, shared by check-chunks.js and check-sizes.js.
// Arguments (both scripts): `[dist-dir [wallet-dist-dir]]`; with none, every `dist/v*` and `dist-wallet/v*`.
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const versionDirs = (root) =>
  readdirSync(root)
    .filter((name) => name.startsWith("v"))
    .map((name) => join(root, name));

/** The SDK-origin folders and the wallet-origin folders to check, from the script's arguments. */
export function distFolders(args) {
  const [dist, walletDist] = args;
  if (!dist) {
    return {
      directories: versionDirs(resolve("dist")),
      walletDirectories: versionDirs(resolve("dist-wallet")),
    };
  }
  return {
    directories: [resolve(dist)],
    walletDirectories: walletDist ? [resolve(walletDist)] : [],
  };
}
