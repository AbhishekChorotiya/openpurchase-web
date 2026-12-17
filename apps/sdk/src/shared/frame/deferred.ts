/** A promise that settles from outside, so a handler can signal "the first presentation is in". */
export function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((resolveNow) => {
    resolve = resolveNow;
  });
  return { promise, resolve };
}
