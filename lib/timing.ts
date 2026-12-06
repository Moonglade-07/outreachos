/**
 * Logs API route durations cleanly to console only when LOG_TIMINGS=true.
 */
export function logApiTiming(
  route: string,
  startedMs: number,
  detail?: string
): void {
  if (process.env.LOG_TIMINGS?.trim().toLowerCase() !== "true") {
    return;
  }
  const elapsedMs = Math.round(performance.now() - startedMs);
  console.info(
    detail
      ? `[timing] ${route} ${elapsedMs}ms (${detail})`
      : `[timing] ${route} ${elapsedMs}ms`
  );
}
