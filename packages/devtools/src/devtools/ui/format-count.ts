/** Shortens a count to three digits at most, as in 9.2k, 12k and 1.2m. */
export function formatCount(count: number) {
  if (count < 1000) return String(count);
  return count.toLocaleString('en', { notation: 'compact' }).toLowerCase();
}

/** A count with what it counts, as in 1 row and 25 rows. */
export function formatAmount(count: number, one: string) {
  return `${formatCount(count)} ${one}${count === 1 ? '' : 's'}`;
}
