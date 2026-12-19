// Where the loader appends its frames.

// May run from a `<head>` script before `<body>` exists, though the DOM types say it is never null.
const bodyOrRoot = (body: HTMLElement | null): HTMLElement => body ?? document.documentElement;

export const documentHost = (): HTMLElement => bodyOrRoot(document.body);
