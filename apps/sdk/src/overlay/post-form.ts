// Builds and submits a hidden POST form into a named frame with DOM APIs only (no HTML sinks).
import { frameUrlRejection } from "../shared/url/frame-url.js";

/** Whether a URL may load in a nested frame: http(s) only, never this (the SDK's) origin. */
export function isFrameUrl(url: string): boolean {
  return frameUrlRejection(url, location.origin) === undefined;
}

/** Navigates the frame to `url`; false when the URL is refused. */
export function navigateFrameTo(frame: HTMLIFrameElement, url: string): boolean {
  // SECURITY: http(s) only; the engine already applied the URL policy.
  if (!isFrameUrl(url)) return false;
  frame.src = url;
  return true;
}

/** POSTs `{ [fieldName]: value }` to `url` in the frame called `target`; false when the URL is refused. */
export function postFormToFrame(options: {
  url: string;
  fieldName: string;
  value: string;
  target: string;
}): boolean {
  const { url, fieldName, value, target } = options;
  // SECURITY: the nested frame shares our origin until it navigates, so a script URL would run with it.
  if (!isFrameUrl(url)) return false;
  const form = document.createElement("form");
  form.method = "post";
  form.action = url;
  form.target = target;
  const input = document.createElement("input");
  input.type = "hidden";
  input.name = fieldName;
  input.value = value;
  form.append(input);
  // A form that is not in the document does not submit in every browser.
  document.body.append(form);
  try {
    form.submit();
  } finally {
    form.remove();
  }
  return true;
}
