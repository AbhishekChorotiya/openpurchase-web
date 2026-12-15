// Loads `wallet-host.js` from the SDK origin when an express checkout element mounts; card-only pages never fetch it.
import type { WalletHostModule } from "../../shared/protocol/wallet-host-module.js";

// Narrows what `import()` returned; the module is trusted exactly as much as this script, but its shape is still checked.
function isWalletHostModule(value: unknown): value is WalletHostModule {
  return (
    typeof value === "object" &&
    value !== null &&
    "mountWalletHost" in value &&
    typeof value.mountWalletHost === "function"
  );
}

/** The wallet host module, or undefined when it cannot load (blocked by the page's CSP, offline) or is not the expected module. */
export async function loadWalletHost(): Promise<WalletHostModule | undefined> {
  try {
    // A computed URL on purpose: `import()` hands back the module itself, so no global or event is needed.
    const loaded: unknown = await import(`${__OP_SDK_ORIGIN__}/v${__OP_VERSION__}/wallet-host.js`);
    return isWalletHostModule(loaded) ? loaded : undefined;
  } catch {
    return undefined;
  }
}
