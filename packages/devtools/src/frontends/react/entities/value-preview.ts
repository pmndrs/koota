export function getChildEntries(value: unknown): [string, unknown][] {
  if (Array.isArray(value)) return value.map((item, index) => [String(index), item]);
  if (typeof value === 'object' && value !== null) return Object.entries(value);
  return [];
}

export function getConstructorName(value: {}): string {
  return value.constructor?.name || 'Object';
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * A number with a few significant digits, so one that changes every frame does not make the line
 * jitter or grow. All digits before the point are kept.
 */
export function roundNumber(value: number, digits: number): string {
  if (!Number.isFinite(value) || Number.isInteger(value)) return String(value);
  const whole = String(Math.trunc(Math.abs(value))).length;
  return String(Number(value.toPrecision(Math.max(digits, whole))));
}

function previewScalar(value: unknown, max: number): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return `"${truncate(value, max)}"`;
  if (typeof value === 'number') return roundNumber(value, 4);
  if (typeof value === 'object') return Array.isArray(value) ? '[…]' : '{…}';
  return truncate(String(value), max);
}

/**
 * A one line summary of the first couple of children, shown while a value is
 * collapsed so the shape is visible without expanding it.
 */
function previewChildren(value: unknown): string {
  const entries = getChildEntries(value);
  const isArray = Array.isArray(value);

  const shown = entries
    .slice(0, 2)
    .map(([key, child]) =>
      isArray ? previewScalar(child, 20) : `${key}: ${previewScalar(child, 15)}`
    );

  const text = shown.join(', ') + (entries.length > 2 ? ', …' : '');
  return truncate(text, 60);
}

/** One line for any value, with the class of an object that has one. */
export function previewValue(value: unknown): string {
  if (typeof value === 'function') return `ƒ ${value.name || 'anonymous'}()`;
  if (typeof value === 'string') return `"${truncate(value, 50)}"`;
  if (typeof value !== 'object' || value === null) return truncate(String(value), 50);
  if (Array.isArray(value)) return `Array(${value.length}) [${previewChildren(value)}]`;

  const name = getConstructorName(value);
  return `${name === 'Object' ? '' : `${name} `}{${previewChildren(value)}}`;
}
