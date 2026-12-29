/** Whether a value has its parts by number, as an array or a typed one. */
function isList(value: unknown): value is ArrayLike<unknown> {
  return Array.isArray(value) || (ArrayBuffer.isView(value) && 'length' in value);
}

/** How many parts there are to a value. */
export function countChildren(value: unknown): number {
  if (isList(value)) return value.length;
  return typeof value === 'object' && value !== null ? Object.keys(value).length : 0;
}

/** Some of the parts of a value, since an array can have more than there is time for. */
export function getChildEntries(value: unknown, from: number, to: number): [string, unknown][] {
  if (isList(value)) {
    const length = Math.max(0, Math.min(to, value.length) - from);
    return Array.from({ length }, (_, i) => [String(from + i), value[from + i]]);
  }
  if (typeof value !== 'object' || value === null) return [];
  const keys = Object.keys(value).slice(from, to);
  return keys.map((key) => [key, (value as Record<string, unknown>)[key]]);
}

export function getConstructorName(value: {}): string {
  return value.constructor?.name || 'Object';
}

export function truncate(text: string, max: number): string {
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

/** The first parts of a value, whole and as many as there is room for. There is always one. */
function previewChildren(value: unknown, room: number): string {
  const count = countChildren(value);
  let text = '';
  let shown = 0;
  // Each takes up three characters or more.
  for (const [key, child] of getChildEntries(value, 0, Math.max(1, Math.ceil(room / 3)))) {
    const part = isList(value) ? previewScalar(child, 20) : `${key}: ${previewScalar(child, 15)}`;
    const next = shown === 0 ? part : `${text}, ${part}`;
    if (shown > 0 && next.length + (shown + 1 < count ? 3 : 0) > room) break;
    text = next;
    shown++;
  }
  return shown < count ? `${text}, …` : text;
}

/**
 * One line for any value: what it is, and the first of its parts if it has any. The room is how many
 * characters fit.
 */
export function previewValue(value: unknown, room: number): [text: string, parts: string] {
  if (typeof value === 'function') return [`ƒ ${value.name || 'anonymous'}()`, ''];
  if (typeof value === 'string') return [`"${truncate(value, 50)}"`, ''];
  if (typeof value !== 'object' || value === null) return [truncate(String(value), 50), ''];

  const name = getConstructorName(value);
  const text = isList(value) ? `${name}(${value.length})` : name === 'Object' ? '' : name;
  const space = text && ' ';
  // Less the brackets.
  const parts = previewChildren(value, room - text.length - space.length - 2);
  return [text, space + (isList(value) ? `[${parts}]` : `{${parts}}`)];
}
