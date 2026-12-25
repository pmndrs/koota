interface Size {
  bytes: number;
  isEstimate: boolean;
}

/**
 * Shortens a size to what can be told at a glance, as in ~10 KB. An estimate is rounded more, and
 * nothing is left empty since it says no more than the lack of a size.
 */
export function formatSize({ bytes, isEstimate }: Size) {
  if (bytes === 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  // From here on the figure would round up to four digits.
  while (value >= 995 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${isEstimate ? '~' : ''}${Number(value.toPrecision(isEstimate ? 2 : 3))} ${units[unit]}`;
}

/** Ends a text with the size of what it is about, if that stores anything. */
export function withSize(text: string, size: Size | null) {
  return size && size.bytes > 0 ? `${text}, ${formatSize(size)}` : text;
}
