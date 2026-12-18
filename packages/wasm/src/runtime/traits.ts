import { trait, f32, f64, i8, i16, i32, u8, u16, u32, type Trait } from '@koota/core';
import { setLayout, type Column, type ColumnType } from './memory.ts';
import { register } from './module.ts';

/** A field as the schema lists it: name, element type, tuple length and default when not zero. */
export type FieldDefinition = readonly [
  name: string,
  type: ColumnType,
  len: number,
  initial?: number | boolean | readonly (number | boolean)[],
];

type Declared = { trait: Trait; signature: string };

/** Traits by Rust path, so a module evaluated again resolves to the trait the world already uses. */
const declared = new Map<string, Declared>();
const byTrait = new WeakMap<Trait, { path: string; fields: string[] }>();
/** Traits by the number Rust commands name them with, with the fields a command carries. */
const byKey = new Map<number, { trait: Trait; fields: readonly FieldDefinition[] }>();

/** FNV-1a over the path, the same hash the Rust side derives a trait's key with. */
function keyOf(path: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    hash = Math.imul(hash ^ path.charCodeAt(i), 0x01000193);
  }
  return hash >>> 0;
}

/** Creates the TS trait for a Rust struct. Its columns live in Wasm memory with the Rust types. */
export function defineTrait(
  path: string,
  fields: readonly FieldDefinition[],
  signature: string
): Trait {
  register('traits', path, signature);
  const existing = declared.get(path);
  if (existing !== undefined) return existing.trait;

  const schema: Record<string, unknown> = {};
  const layout: Record<string, Column> = {};
  for (const [name, type, len, initial] of fields) {
    // A field without a default starts at the zero of its type.
    const value = (given: number | boolean = 0) =>
      type === 'bool' ? given === true : type === 'i64' || type === 'u64' ? BigInt(given) : given;
    const fallback =
      len === 0
        ? value(initial as number | boolean | undefined)
        : Array.from({ length: len }, (_, i) =>
            value((initial as readonly (number | boolean)[] | undefined)?.[i])
          );
    // Use the same conversions as Koota when a watched cursor narrows a number.
    if (type === 'bool' || type === 'i64' || type === 'u64') schema[name] = fallback;
    else {
      const numeric = { f32, f64, i8, i16, i32, u8, u16, u32 }[type];
      // The length of an array is only known here, where the types ask for a fixed one.
      schema[name] = numeric(fallback as number);
    }
    layout[name] = { type, len };
  }
  setLayout(schema, layout);

  const created = (fields.length === 0 ? trait() : trait(schema as Record<string, number>)) as Trait;
  created.setStorage('table');
  declared.set(path, { trait: created, signature });
  byTrait.set(created, { path, fields: fields.map(([name]) => name) });
  byKey.set(keyOf(path), { trait: created, fields });
  return created;
}

function describe(trait: Trait) {
  const description = byTrait.get(trait);
  if (description === undefined) {
    throw new Error('Koota: a system can only read traits declared in Rust.');
  }
  return description;
}

/** Field names in declaration order, which is the column order a system reads. */
export function getFields(trait: Trait): string[] {
  return describe(trait).fields;
}

/** The trait's name in Rust, for messages. */
export function getName(trait: Trait): string {
  return describe(trait).path.split('::').pop()!;
}

/** The trait a command names, if a generated module has defined it. */
export function getByKey(key: number): Trait | undefined {
  return byKey.get(key)?.trait;
}

const readers: Record<
  ColumnType,
  [bytes: number, read: (view: DataView, at: number) => number | bigint | boolean]
> = {
  f32: [4, (view, at) => view.getFloat32(at, true)],
  f64: [8, (view, at) => view.getFloat64(at, true)],
  i8: [1, (view, at) => view.getInt8(at)],
  u8: [1, (view, at) => view.getUint8(at)],
  i16: [2, (view, at) => view.getInt16(at, true)],
  u16: [2, (view, at) => view.getUint16(at, true)],
  i32: [4, (view, at) => view.getInt32(at, true)],
  u32: [4, (view, at) => view.getUint32(at, true)],
  i64: [8, (view, at) => view.getBigInt64(at, true)],
  u64: [8, (view, at) => view.getBigUint64(at, true)],
  bool: [1, (view, at) => view.getUint8(at) !== 0],
};

/**
 * Reads the values a command carries for a trait: every field in order with no padding, rounded
 * up to whole words. Returns the trait, its values (undefined for a tag) and the words read.
 */
export function readPayload(key: number, view: DataView, byteOffset: number) {
  const entry = byKey.get(key);
  if (entry === undefined) return undefined;
  let at = byteOffset;
  const value: Record<string, unknown> = {};
  for (const [name, type, len] of entry.fields) {
    const [bytes, read] = readers[type];
    if (len === 0) {
      value[name] = read(view, at);
      at += bytes;
    } else {
      const elements = [];
      for (let i = 0; i < len; i++, at += bytes) elements.push(read(view, at));
      value[name] = elements;
    }
  }
  return {
    trait: entry.trait,
    value: entry.fields.length === 0 ? undefined : value,
    words: (at - byteOffset + 3) >> 2,
  };
}
