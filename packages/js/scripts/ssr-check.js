// SSR check for @openpurchase/js, called by scripts/ssr-smoke.js with the built module (ESM or CJS).
const publishableKey = `pk_snd_${"a".repeat(32)}`;

export async function check(module) {
  for (const name of ["loadOpenPurchase", "IntegrationError", "isOpError"]) {
    if (typeof module[name] !== "function") throw new Error(`\`${name}\` is not exported`);
  }
  const op = await module.loadOpenPurchase(publishableKey);
  if (op !== null) throw new Error(`loadOpenPurchase() resolved to ${String(op)}, expected null`);
}
