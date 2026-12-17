// Test data for the parts compiler.

/** Every selector this module emits looks like this (checked again in the tests). */
export const EMITTED_SELECTOR =
  /^\[data-part="[a-z-]+"\](\[data-[a-z-]+\]|:[a-z-]+|\[aria-(invalid|selected)="true"\])*(::placeholder|::selection)?$/;
