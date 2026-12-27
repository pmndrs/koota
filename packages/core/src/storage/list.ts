import {
  decodeScalar,
  type NumericArray,
  type NumericDescriptor,
  NumericField,
  type NumericInfo,
} from './numeric';

type ListFields = Record<string, NumericDescriptor>;

/**
 * The elements of a list, as one typed array per field. A tuple field holds its numbers next to
 * each other. The arrays have room for at least `length` elements, and `resize` can replace them.
 */
export type List<T extends ListFields = ListFields> = {
  readonly [K in keyof T]: InstanceType<NumericInfo<T[K]>['array']>;
} & {
  /** How many elements the list has. */
  readonly length: number;
  /**
   * Sets how many elements the list has. The ones it keeps stay as they are and new ones hold the
   * defaults. Read the arrays again after it, since a list that outgrows its memory gets new ones.
   */
  resize(length: number): void;
};

type Column = InstanceType<NumericArray>;
type PackedField = { name: string; field: NumericField; stride: number };

/**
 * Makes the elements of a trait a packed list. Elements have no identity and are found by their
 * index, so a list suits bulk data such as grids, meshes and samples. The fields lie one after the
 * other in one block of memory without gaps.
 */
export function list<const T extends ListFields>(fields: T): () => List<T> {
  const packed: PackedField[] = [];
  for (const [name, value] of Object.entries(fields)) {
    if (name === 'length' || name === 'resize') {
      throw new Error(`Koota: [LIST_FIELD] A list has a ${name} of its own. Rename the field.`);
    }
    const encoded: unknown = value;
    const field = typeof encoded === 'number' ? decodeScalar(encoded) : encoded;
    if (!(field instanceof NumericField)) {
      throw new Error(
        `Koota: [LIST_FIELD] The list field ${name} needs a numeric type such as f32(0).`
      );
    }
    packed.push({ name, field, stride: Array.isArray(field.value) ? field.value.length : 1 });
  }
  // The widest numbers come first, so every field starts where its numbers are aligned.
  packed.sort((a, b) => b.field.array.BYTES_PER_ELEMENT - a.field.array.BYTES_PER_ELEMENT);

  return () => {
    const elements = { length: 0, resize } as Record<string, unknown>;
    let capacity = 0;
    allocate(elements, packed, 0, 0);

    function resize(length: number) {
      if (!Number.isInteger(length) || length < 0) {
        throw new RangeError(`Koota: A list cannot have a length of ${length}.`);
      }
      const kept = Math.min(elements.length as number, length);
      const reused = Math.min(capacity, length);
      if (length > capacity) {
        capacity = Math.max(length, capacity * 2);
        allocate(elements, packed, capacity, kept);
        // New memory holds zeros already.
        fillDefaults(elements, packed, kept, length, true);
      } else fillDefaults(elements, packed, kept, reused, false);
      elements.length = length;
    }

    return elements as List<T>;
  };
}

/** Gives a list new arrays and copies the elements it keeps. */
function allocate(
  elements: Record<string, unknown>,
  fields: PackedField[],
  capacity: number,
  kept: number
) {
  for (const shared of [false, true]) {
    const members = fields.filter(({ field }) => field.shared === shared);
    let bytes = 0;
    for (const { field, stride } of members) bytes += field.array.BYTES_PER_ELEMENT * stride;
    const Buffer =
      shared && typeof SharedArrayBuffer !== 'undefined' ? SharedArrayBuffer : ArrayBuffer;
    const block = new Buffer(bytes * capacity);
    let offset = 0;
    for (const { name, field, stride } of members) {
      const column = new field.array(block as ArrayBuffer, offset, capacity * stride) as Column;
      if (kept !== 0) column.set((elements[name] as Column).subarray(0, kept * stride));
      elements[name] = column;
      offset += column.byteLength;
    }
  }
}

function fillDefaults(
  elements: Record<string, unknown>,
  fields: PackedField[],
  start: number,
  end: number,
  zeroed: boolean
) {
  if (start === end) return;
  for (const { name, field, stride } of fields) {
    const column = elements[name] as Column;
    const { value } = field;
    if (typeof value === 'number' || value.every((number) => Object.is(number, value[0]))) {
      const number = typeof value === 'number' ? value : value[0];
      if (!zeroed || !Object.is(number, 0)) column.fill(number, start * stride, end * stride);
    } else for (let i = start; i < end; i++) column.set(value, i * stride);
  }
}
