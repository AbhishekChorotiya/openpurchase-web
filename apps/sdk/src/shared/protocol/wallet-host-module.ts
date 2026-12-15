// The contract between the loader and the wallet host build (`wallet-host.js`): what the loader hands in and what the module exports.
// The loader reads the imported module as `unknown` and narrows it to this; moving the host to its own origin replaces the import, not this.

interface WalletHostInput {
  /** A closed shadow root the loader created inside the merchant's mount element; the host renders only into it. */
  readonly container: ShadowRoot;
  /** The host's end of link C (controller). */
  readonly controller: MessagePort;
  /** The host's end of link H (loader). */
  readonly host: MessagePort;
  readonly boot: {
    readonly locale: string;
    /** The accessible name of the element, already in the locale. */
    readonly title: string;
    /** The CSP nonce of the loader's own script tag; the host gives it to the vendor script and its styles. Absent when the page has none. */
    readonly nonce?: string;
  };
}

export interface WalletHostModule {
  mountWalletHost(input: WalletHostInput): { destroy(): void };
}
