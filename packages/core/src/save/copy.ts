/** The objects of the value being copied and their copies, so one held twice is still one. */
const copies = new Map<object, unknown>();

/**
 * Copies a value as structured clone does, so the copy shares nothing with it. An object of a
 * class comes out as a plain object of its own fields. Records are small and a save copies one
 * per entity, which is why the common kinds are copied here and not by the platform.
 */
export function copyValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return copyAny(value);
  try {
    return copyObject(value);
  } finally {
    copies.clear();
  }
}

function copyAny(value: unknown): unknown {
  if (value !== null && typeof value === 'object') return copyObject(value);
  // The platform names the value it cannot copy, such as a function.
  if (typeof value === 'function' || typeof value === 'symbol') return structuredClone(value);
  return value;
}

function copyObject(value: object): unknown {
  const known = copies.get(value);
  if (known !== undefined) return known;
  if (Array.isArray(value)) {
    const list = new Array(value.length);
    copies.set(value, list);
    for (let i = 0; i < value.length; i++) list[i] = copyAny(value[i]);
    return list;
  }
  if (value instanceof Map) {
    const map = new Map();
    copies.set(value, map);
    for (const [key, held] of value) map.set(copyAny(key), copyAny(held));
    return map;
  }
  if (value instanceof Set) {
    const set = new Set();
    copies.set(value, set);
    for (const held of value) set.add(copyAny(held));
    return set;
  }
  // Any other built in kind, such as a date or a typed array, is the platform's to copy.
  if (Object.prototype.toString.call(value) !== '[object Object]') {
    const copy = structuredClone(value);
    copies.set(value, copy);
    return copy;
  }
  const fields: Record<string, unknown> = {};
  copies.set(value, fields);
  const from = value as Record<string, unknown>;
  for (const key of Object.keys(from)) fields[key] = copyAny(from[key]);
  return fields;
}
