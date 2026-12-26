/** Shortens milliseconds to two digits, as in 1.2 ms, 0.21 ms and 48 µs. */
export function formatTime(ms: number) {
  if (ms >= 9.95) return `${Math.round(ms)} ms`;
  if (ms >= 0.995) return `${ms.toFixed(1)} ms`;
  if (ms >= 0.0995) return `${ms.toFixed(2)} ms`;
  const us = ms * 1000;
  return `${us >= 9.95 || us === 0 ? Math.round(us) : us.toFixed(1)} µs`;
}
