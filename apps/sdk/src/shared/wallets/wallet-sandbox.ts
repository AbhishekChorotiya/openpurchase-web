// Sandbox flags of the express frame and of the wallet page it nests. A nested frame gets the intersection of the flags above it, so the
// loader's iframe (express frame) and the express frame's iframe (wallet page) read this one list: `allow-popups` for the vendor's own
// window, `allow-popups-to-escape-sandbox` so that window is not sandboxed. No `allow-forms`: both pages send `form-action 'none'`.
export const WALLET_SANDBOX =
  "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox";
