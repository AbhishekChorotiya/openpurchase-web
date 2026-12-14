// Static HTML strings for the mock 3DS pages (method, authorize, ACS, redirect frame); no state, no request data.
// SECURITY: values reach the pages only through escapeHtml or JSON with `<` escaped; the pages post to their parent with "*" like the real backend pages.

export interface PollStatusMessage {
  readonly pollId: string;
  readonly returnUrl: string;
}

export interface AcsPageInput {
  readonly paymentId: string;
  // Where the Complete and Fail buttons go: the backend result page on the API origin.
  readonly resultUrl: string;
  // The negative scenario: this cross-origin page posts poll_status itself, which the SDK must ignore.
  readonly isRogue: boolean;
}

const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );

const json = (value: unknown): string => JSON.stringify(value).replaceAll("<", "\\u003c");

const postToParent = (message: unknown): string =>
  `<script>parent.postMessage(${json(message)}, "*");</script>`;

const page = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title>${body}`;

export function methodPage(): string {
  return page("mock 3DS method", `<p>3DS method done.</p>${postToParent("3ds_method_complete")}`);
}

// Poll delays are numeric strings, like the backend's poll_status message.
export function pollStatusPage(title: string, poll: PollStatusMessage): string {
  const message = {
    poll_status: {
      poll_id: poll.pollId,
      frequency: "3",
      delay_in_secs: "1",
      return_url_with_query_params: poll.returnUrl,
    },
  };
  return page(title, `<p>Authentication finished.</p>${postToParent(message)}`);
}

export function acsPage(input: AcsPageInput): string {
  const button = (outcome: string, label: string): string =>
    `<form method="get" action="${escapeHtml(input.resultUrl)}">` +
    `<input type="hidden" name="payment_id" value="${escapeHtml(input.paymentId)}">` +
    `<input type="hidden" name="outcome" value="${outcome}">` +
    `<button type="submit">${label}</button></form>`;
  const rogue = input.isRogue
    ? postToParent({
        poll_status: {
          poll_id: "poll_rogue",
          frequency: "1",
          delay_in_secs: "1",
          return_url_with_query_params: "",
        },
      })
    : "";
  return page(
    "mock ACS",
    `<h1>Mock bank</h1><p>Approve this payment?</p>${button("success", "Complete")}${button("failed", "Fail")}${rogue}`,
  );
}

// The DDC pages have no charset meta, like the backend's: they are the bare `<title>` plus body.
const ddcDocument = (body: string): string => `<!doctype html><title>mock ddc</title>${body}`;

export function ddcTimeoutPage(): string {
  return ddcDocument("<p>DDC never answers.</p>");
}

export function ddcPage(message: unknown): string {
  return ddcDocument(postToParent(message));
}

export function redirectFramePage(returnUrl: string): string {
  return page(
    "mock redirect",
    `<p>Redirecting.</p>${postToParent({ openurl_if_required: returnUrl })}`,
  );
}

export interface MethodPageInput {
  /** The method's wire type, shown as the page's title. */
  readonly type: string;
  readonly approveUrl: string;
  readonly declineUrl: string;
}

// The page a non-card method redirects to: two links that finish the payment, so a test chooses the outcome.
export function methodChoicePage(input: MethodPageInput): string {
  const link = (url: string, label: string): string =>
    `<p><a href="${escapeHtml(url)}">${label}</a></p>`;
  return page(
    `mock ${input.type}`,
    `<h1>Mock ${escapeHtml(input.type)}</h1>${link(input.approveUrl, "Approve payment")}${link(input.declineUrl, "Decline payment")}`,
  );
}
