const compact = new Intl.NumberFormat('en', { notation: 'compact' });

/** Shortens a count to three digits at most, as in 9.2k, 12k and 1.2m. */
export function formatCount(count: number) {
  return count < 1000 ? String(count) : compact.format(count).toLowerCase();
}

/** A part of a whole. Only nothing is 0% and only all of it is 100%. */
export function formatPercent(part: number) {
  if (part <= 0 || part >= 1) return part <= 0 ? '0%' : '100%';
  return `${Math.min(99, Math.max(1, Math.round(100 * part)))}%`;
}

/** A count with what it counts, as in 1 row and 25 rows. */
export function formatAmount(count: number, one: string, many = `${one}s`) {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}
