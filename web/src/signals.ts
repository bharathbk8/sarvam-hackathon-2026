/** Like AbortSignal.any and AbortSignal.timeout, which older phones do not have. */
export function linked(signals: AbortSignal[], limit?: number): AbortSignal {
  const controller = new AbortController();
  const stop = () => controller.abort();
  for (const signal of signals) {
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  }
  if (limit !== undefined) setTimeout(stop, limit);
  return controller.signal;
}
