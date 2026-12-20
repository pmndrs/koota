/** The objects of the value being copied and their copies, so one held twice is still one. */
const copies = new Map<object, unknown>();

/**
 * Copies a value so the copy shares no object with it. A plain object, a list, a map and a set
 * are copied here, with whatever they hold. An object of a class is copied field by field and
 * stays an object of its class. Any other built in object, such as a date or a typed array, is
 * the platform's to copy. A function is not data and is kept as it is.
 */
export function copyValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  try {
    return copyObject(value);
  } finally {
    copies.clear();
  }
}

function copyAny(value: unknown): unknown {
  return value !== null && typeof value === 'object' ? copyObject(value) : value;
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
  if (Object.prototype.toString.call(value) !== '[object Object]') {
    const copy = structuredClone(value);
    copies.set(value, copy);
    return copy;
  }
  const prototype = Object.getPrototypeOf(value);
  const fields: Record<string, unknown> =
    prototype === Object.prototype ? {} : Object.create(prototype);
  copies.set(value, fields);
  const from = value as Record<string, unknown>;
  for (const key of Object.keys(from)) fields[key] = copyAny(from[key]);
  return fields;
}
