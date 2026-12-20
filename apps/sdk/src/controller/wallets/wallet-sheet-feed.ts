// The sheets one wallet page is sent: what the engine builds for the element's intent, pushed to the page when the host enables the
// wallet and again whenever E3 and E5 settle or the merchant's `collect` changes. The newest answer wins.
import type { WalletType } from "@openpurchase/core/public";
import type { SessionEngine } from "@openpurchase/core/session";
import type * as z from "zod/mini";

import type { walletIntentSchema } from "../../shared/protocol/messages/express-intent.js";
import type { WalletSiblingLink } from "../../shared/protocol/controller-wallet-links.js";
import type { SheetTexts } from "../messages/payment-labels.js";
import type { createWalletTelemetry } from "./wallet-telemetry.js";

type WalletIntent = z.output<typeof walletIntentSchema>;
export type WalletCollect = NonNullable<WalletIntent["collect"]>;
export interface ElementIntent {
  readonly collect: WalletCollect;
  readonly confirmation: "auto" | "manual";
}
export const DEFAULT_INTENT: ElementIntent = { collect: {}, confirmation: "auto" };
const NOTHING_REQUESTED = {
  email: false,
  billingAddress: false,
  shippingAddress: false,
};

export function createSheetFeed({
  link,
  wallets,
  wallet,
  owner,
  intent,
  labels,
  telemetry,
  signal,
}: {
  link: WalletSiblingLink;
  wallets: SessionEngine["wallets"];
  wallet: WalletType;
  /** This link instance: the sheets it is sent are bound to it. */
  owner: string;
  /** What the element's sheets collect and how they pay, now. */
  intent: () => ElementIntent;
  labels: () => SheetTexts;
  telemetry: ReturnType<typeof createWalletTelemetry>;
  /** Aborts when the host goes away. */
  signal: AbortSignal;
}) {
  // What the host's options show; set by its first `wallet.enabled`, and nothing is prepared or sent before it.
  let isEnabled = false;
  // The newest answer wins: building a sheet awaits the form, so two can overlap.
  let latest = 0;
  // Whether the host holds a sheet it could open.
  let isOffered = false;
  // What the newest sheet asks the customer for: the booleans an `approve` event reports, never an answer.
  let offered: { id: string; contacts: typeof NOTHING_REQUESTED } | undefined;
  const push = async (): Promise<void> => {
    const mine = ++latest;
    const texts = labels();
    const { collect, confirmation } = intent();
    const result = await wallets.sheet(wallet, { labels: texts, collect, confirmation }, owner);
    if (mine !== latest || signal.aborted || !isEnabled) return;
    // Not answered yet: `subscribe` calls back when E3 and E5 settle, and a host told "unavailable" now would hide for good.
    if (result.status === "pending") {
      // The sheets issued so far are forgotten: a click on the old one would be approved by the customer and then refused.
      if (isOffered) link.emit("wallet.stale", { wallet });
      isOffered = false;
      return;
    }
    if (result.status !== "ready") {
      isOffered = false;
      link.emit("wallet.unavailable", { wallet });
      return;
    }
    const { contacts, ...payload } = result.sheet;
    const { failed, unknown } = texts;
    isOffered = true;
    offered = {
      id: payload.id,
      contacts: {
        email: contacts.email,
        billingAddress: contacts.billingAddress,
        shippingAddress: contacts.shippingAddress,
      },
    };
    link.emit("wallet.sheet", { ...payload, failed, unknown });
  };
  const send = (): void => {
    if (!isEnabled) return;
    push().catch((error: unknown) => {
      telemetry.exception(error);
      link.emit("wallet.unavailable", { wallet });
    });
  };
  const unsubscribe = wallets.subscribe(send);
  return {
    send,
    /** The host's `wallet.enabled`: only a wallet it shows costs an E3 call, and a page asks for its own. */
    enable(enabled: readonly WalletType[]): void {
      isEnabled = enabled.includes(wallet);
      wallets.prepare(enabled.filter((one) => one === wallet));
      send();
    },
    /** What the sheet `sheetId` asked the customer for. */
    requestedBy: (sheetId: string): typeof NOTHING_REQUESTED =>
      offered?.id === sheetId ? offered.contacts : NOTHING_REQUESTED,
    stop: unsubscribe,
  };
}
