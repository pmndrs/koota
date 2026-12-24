/** Shortens a count to three digits at most, as in 9.2k, 12k and 1.2m. */
export function formatCount(count: number) {
  if (count < 1000) return String(count);
  return count.toLocaleString('en', { notation: 'compact' }).toLowerCase();
}
