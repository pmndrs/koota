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
type NumericDefault = number | readonly [number, ...number[]];
type NumericValue<T extends NumericDefault> = T extends number
  ? number
  : { -readonly [I in keyof T]: number };

declare const numericField: unique symbol;

/** The field's representation is private. Records expose its value and eachRow its column. */
export type NumericDescriptor<
  T extends NumericDefault = NumericDefault,
  A extends NumericArray = NumericArray,
> = { readonly [numericField]: { value: NumericValue<T>; array: A } };
export type NumericInfo<T extends NumericDescriptor> = T[typeof numericField];

/** A numeric default and the array constructor for its column. */
export class NumericField {
  readonly value: number | number[];
  readonly array: NumericArray;

  constructor(value: NumericDefault, array: NumericArray) {
    const values = typeof value === 'number' ? [value] : value;
    if (!Array.isArray(values) || !values.length || values.some((n) => typeof n !== 'number')) {
      throw new TypeError('Koota: A numeric field needs a number or a nonempty tuple of numbers.');
    }
    const defaults = new array(values);
    this.value = typeof value === 'number' ? defaults[0] : Array.from(defaults);
    this.array = array;
  }
}

// Keep scalar schema literals numeric so V8 can still unbox ordinary records with the same keys.
// Reuse one token per array type and stored default, even across traits and worlds.
// Reserve consecutive doubles just below -2^-970. Scaling by a power of two is exact.
const scalarBase = -(2 ** -970);
const scalars: NumericField[] = [];
const tokens = new Map<NumericArray, Map<number | '-0', number>>();

function descriptor<T extends NumericDefault, A extends NumericArray>(
  value: T,
  array: A
): NumericDescriptor<T, A>;
function descriptor(value: NumericDefault, array: NumericArray): unknown {
  const field = new NumericField(value, array);
  // A tuple already occupies an object slot. Keep it owned by the schema.
  if (typeof field.value !== 'number') return field;

  let defaults = tokens.get(array);
  if (!defaults) {
    defaults = new Map();
    tokens.set(array, defaults);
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

/** Store a number or tuple in an Int8Array. */
export function i8<const T extends NumericDefault>(value: T) {
  return descriptor(value, Int8Array);
}

/** Store a number or tuple in a Uint8Array. */
export function u8<const T extends NumericDefault>(value: T) {
  return descriptor(value, Uint8Array);
}

/** Store a number or tuple in an Int16Array. */
export function i16<const T extends NumericDefault>(value: T) {
  return descriptor(value, Int16Array);
}

/** Store a number or tuple in a Uint16Array. */
export function u16<const T extends NumericDefault>(value: T) {
  return descriptor(value, Uint16Array);
}

/** Store a number or tuple in an Int32Array. */
export function i32<const T extends NumericDefault>(value: T) {
  return descriptor(value, Int32Array);
}

/** Store a number or tuple in a Uint32Array. */
export function u32<const T extends NumericDefault>(value: T) {
  return descriptor(value, Uint32Array);
}

/** Store a number or tuple in a Float16Array. */
export function f16<const T extends NumericDefault>(value: T): NumericDescriptor<T, HalfArray> {
  if (typeof Float16Array === 'undefined') {
    throw new Error('Koota: f16 requires Float16Array support.');
  }
  return descriptor(value, Float16Array);
}

/** Store a number or tuple in a Float32Array. */
export function f32<const T extends NumericDefault>(value: T) {
  return descriptor(value, Float32Array);
}

/** Store a number or tuple in a Float64Array. */
export function f64<const T extends NumericDefault>(value: T) {
  return descriptor(value, Float64Array);
}

export function fieldDefault(field: unknown) {
  return field instanceof NumericField ? field.value : field;
}
