// Runs a dev command in HTTPS mode: sets the three origins and the cert/key paths, then runs the command unchanged (doc 19 §4).
// Apple Pay needs every frame in the chain on HTTPS, so the playground, the SDK and the wallet origin all serve TLS from one local cert.
// Usage: node scripts/dev-https.js <command> [args...]
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const cert = process.env.OP_TLS_CERT_FILE ?? resolve(root, ".certs/localhost.pem");
const key = process.env.OP_TLS_KEY_FILE ?? resolve(root, ".certs/localhost-key.pem");

const missing = [cert, key].filter((file) => !existsSync(file));
if (missing.length > 0) {
  console.error(
    `Missing ${missing.join(" and ")}.\nCreate the local certificate once (mkcert's root CA must be installed):\n` +
      "  mkcert -install && mkcert -cert-file .certs/localhost.pem -key-file .certs/localhost-key.pem localhost 127.0.0.1 ::1\n" +
      "Run it in the repo root. OP_TLS_CERT_FILE and OP_TLS_KEY_FILE override the paths.",
  );
  process.exit(1);
}

const [command, ...args] = process.argv.slice(2);
if (command === undefined) throw new Error("usage: node scripts/dev-https.js <command> [args...]");

const child = spawn(command, args, {
  stdio: "inherit",
  env: {
    ...process.env,
    OP_TLS_CERT_FILE: cert,
    OP_TLS_KEY_FILE: key,
    OP_SDK_ORIGIN: "https://localhost:9050",
    // Same site as the SDK in this mode (the owner asked for localhost); a release uses a separate domain. Still another origin.
    OP_WALLET_ORIGIN: "https://localhost:9051",
    OP_PLAYGROUND_ORIGIN: "https://localhost:5252",
  },
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
