import type { CheckTuple } from './types';

// Consumers with older TypeScript libraries can still use the other numeric fields.
type HalfArray = typeof globalThis extends { Float16Array: infer A } ? A : never;
export type NumericArray =
  | Int8ArrayConstructor
  | Uint8ArrayConstructor
  | Int16ArrayConstructor
  | Uint16ArrayConstructor
  | Int32ArrayConstructor
  | Uint32ArrayConstructor
  | HalfArray
  | Float32ArrayConstructor
  | Float64ArrayConstructor;
type NumericDefault = number | readonly number[];
type NumericValue<T extends NumericDefault> = T extends number
  ? number
  : { -readonly [I in keyof T]: number };

declare const numericField: unique symbol;

/** The field's representation is private. Records expose its value and tables its column. */
export type NumericDescriptor<
  T extends NumericDefault = NumericDefault,
  A extends NumericArray = NumericArray,
  S extends boolean = boolean,
> = { readonly [numericField]: { value: NumericValue<T>; array: A; shared: S } };
export type NumericInfo<T extends NumericDescriptor> = T[typeof numericField];

/** A numeric default and the array constructor for its column. */
export class NumericField {
  readonly value: number | number[];
  readonly array: NumericArray;
  readonly shared: boolean;
  /** Whether the tuple was declared by its length. Its cursor then names no element. */
  readonly sized: boolean;

  constructor(value: NumericDefault, array: NumericArray, shared: boolean, sized = false) {
    const values = typeof value === 'number' ? [value] : value;
    if (!Array.isArray(values) || !values.length || values.some((n) => typeof n !== 'number')) {
      throw new TypeError('Koota: A numeric field needs a number or a nonempty tuple of numbers.');
    }
    const defaults = new array(values);
    this.value = typeof value === 'number' ? defaults[0] : Array.from(defaults);
    this.array = array;
    this.shared = shared;
    this.sized = sized;
  }
}

// Keep scalar schema literals numeric so V8 can still unbox ordinary records with the same keys.
// Reuse one token per array type, backing buffer kind and stored default.
// Reserve consecutive doubles just below -2^-970. Scaling by a power of two is exact.
const scalarBase = -(2 ** -970);
const scalars: NumericField[] = [];
type Tokens = Map<NumericArray, Map<number | '-0', number>>;
const tokens: Tokens = new Map();
const sharedTokens: Tokens = new Map();

function descriptor<T extends NumericDefault, A extends NumericArray, S extends boolean>(
  value: T,
  array: A,
  shared: S
): NumericDescriptor<T, A, S>;
function descriptor(value: NumericDefault, array: NumericArray, shared: boolean): unknown {
  const field = new NumericField(value, array, shared);
  // A tuple already occupies an object slot. Keep it owned by the schema.
  if (typeof field.value !== 'number') return field;

  const cache = field.shared ? sharedTokens : tokens;
  let defaults = cache.get(array);
  if (!defaults) {
    defaults = new Map();
    cache.set(array, defaults);
  }
  // A Map treats the two zeros as equal, but a floating-point column preserves their sign.
  const key = Object.is(field.value, -0) ? '-0' : field.value;
  let encoded = defaults.get(key);
  if (encoded === undefined) {
    const id = scalars.push(Object.freeze(field));
    encoded = scalarBase * (1 + id * Number.EPSILON);
    defaults.set(key, encoded);
  }
  return encoded;
}

export function decodeScalar(value: number) {
  if (value < scalarBase && value > scalarBase * 2) {
    const id = (value / scalarBase - 1) / Number.EPSILON;
    if (id <= scalars.length) return scalars[id - 1];
  }
}

type NumericFactory<A extends NumericArray> = {
  <const T extends NumericDefault>(value: T & CheckTuple<T>): NumericDescriptor<T, A, false>;
  /**
   * A tuple of a length the code works out, with every element starting at fill. Its length is
   * fixed like any tuple's. The type does not know it, so the tuple is typed as number[] and its
   * cursor reaches an element with at and set.
   */
  tuple(length: number, fill?: number): NumericDescriptor<number[], A, false>;
  /** Use a SharedArrayBuffer when available, otherwise an ArrayBuffer. */
  shared: {
    <const T extends NumericDefault>(value: T & CheckTuple<T>): NumericDescriptor<T, A, true>;
    tuple(length: number, fill?: number): NumericDescriptor<number[], A, true>;
  };
};

function sized(length: number, fill: number, array: NumericArray, shared: boolean) {
  if (!Number.isInteger(length) || length < 1) {
    throw new RangeError(`Koota: A tuple needs a length of one or more. Received ${length}.`);
  }
  return new NumericField(Array<number>(length).fill(fill), array, shared, true);
}

function numeric<A extends NumericArray>(getArray: () => A): NumericFactory<A> {
  return Object.assign(
    <const T extends NumericDefault>(value: T) => descriptor(value, getArray(), false),
    {
      tuple: (length: number, fill = 0) => sized(length, fill, getArray(), false),
      shared: Object.assign(
        <const T extends NumericDefault>(value: T) => descriptor(value, getArray(), true),
        { tuple: (length: number, fill = 0) => sized(length, fill, getArray(), true) }
      ),
    }
  ) as unknown as NumericFactory<A>;
}

/** Store a number or tuple in an Int8Array. */
export const i8 = /* @__PURE__ */ numeric(() => Int8Array);

/** Store a number or tuple in a Uint8Array. */
export const u8 = /* @__PURE__ */ numeric(() => Uint8Array);

/** Store a number or tuple in an Int16Array. */
export const i16 = /* @__PURE__ */ numeric(() => Int16Array);

/** Store a number or tuple in a Uint16Array. */
export const u16 = /* @__PURE__ */ numeric(() => Uint16Array);

/** Store a number or tuple in an Int32Array. */
export const i32 = /* @__PURE__ */ numeric(() => Int32Array);

/** Store a number or tuple in a Uint32Array. */
export const u32 = /* @__PURE__ */ numeric(() => Uint32Array);

/** Store a number or tuple in a Float16Array. */
export const f16: NumericFactory<HalfArray> = /* @__PURE__ */ numeric(() => {
  if (typeof Float16Array === 'undefined') {
    throw new Error('Koota: f16 requires Float16Array support.');
  }
  return Float16Array;
});

/** Store a number or tuple in a Float32Array. */
export const f32 = /* @__PURE__ */ numeric(() => Float32Array);

/** Store a number or tuple in a Float64Array. */
export const f64 = /* @__PURE__ */ numeric(() => Float64Array);

export function fieldDefault(field: unknown) {
  return field instanceof NumericField ? field.value : field;
}
