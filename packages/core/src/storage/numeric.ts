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

type NumericOptions<S extends boolean> = {
  /** Back the column with a SharedArrayBuffer. Defaults to false. */
  shared?: S;
};

declare const numericField: unique symbol;

/** The field's representation is private. Records expose its value and eachRow its column. */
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

  constructor(value: NumericDefault, array: NumericArray, shared: boolean) {
    if (shared && typeof SharedArrayBuffer === 'undefined') {
      throw new Error('Koota: Shared numeric fields require SharedArrayBuffer support.');
    }
    const values = typeof value === 'number' ? [value] : value;
    if (!Array.isArray(values) || !values.length || values.some((n) => typeof n !== 'number')) {
      throw new TypeError('Koota: A numeric field needs a number or a nonempty tuple of numbers.');
    }
    const defaults = new array(values);
    this.value = typeof value === 'number' ? defaults[0] : Array.from(defaults);
    this.array = array;
    this.shared = shared;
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
  options?: NumericOptions<S>
): NumericDescriptor<T, A, S>;
function descriptor(
  value: NumericDefault,
  array: NumericArray,
  options?: NumericOptions<boolean>
): unknown {
  const field = new NumericField(value, array, options?.shared ?? false);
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

/** Store a number or tuple in an Int8Array. */
export function i8<const T extends NumericDefault, S extends boolean = false>(
  value: T,
  options?: NumericOptions<S>
) {
  return descriptor(value, Int8Array, options);
}

/** Store a number or tuple in a Uint8Array. */
export function u8<const T extends NumericDefault, S extends boolean = false>(
  value: T,
  options?: NumericOptions<S>
) {
  return descriptor(value, Uint8Array, options);
}

/** Store a number or tuple in an Int16Array. */
export function i16<const T extends NumericDefault, S extends boolean = false>(
  value: T,
  options?: NumericOptions<S>
) {
  return descriptor(value, Int16Array, options);
}

/** Store a number or tuple in a Uint16Array. */
export function u16<const T extends NumericDefault, S extends boolean = false>(
  value: T,
  options?: NumericOptions<S>
) {
  return descriptor(value, Uint16Array, options);
}

/** Store a number or tuple in an Int32Array. */
export function i32<const T extends NumericDefault, S extends boolean = false>(
  value: T,
  options?: NumericOptions<S>
) {
  return descriptor(value, Int32Array, options);
}

/** Store a number or tuple in a Uint32Array. */
export function u32<const T extends NumericDefault, S extends boolean = false>(
  value: T,
  options?: NumericOptions<S>
) {
  return descriptor(value, Uint32Array, options);
}

/** Store a number or tuple in a Float16Array. */
export function f16<const T extends NumericDefault, S extends boolean = false>(
  value: T,
  options?: NumericOptions<S>
): NumericDescriptor<T, HalfArray, S> {
  if (typeof Float16Array === 'undefined') {
    throw new Error('Koota: f16 requires Float16Array support.');
  }
  return descriptor(value, Float16Array, options);
}

/** Store a number or tuple in a Float32Array. */
export function f32<const T extends NumericDefault, S extends boolean = false>(
  value: T,
  options?: NumericOptions<S>
) {
  return descriptor(value, Float32Array, options);
}

/** Store a number or tuple in a Float64Array. */
export function f64<const T extends NumericDefault, S extends boolean = false>(
  value: T,
  options?: NumericOptions<S>
) {
  return descriptor(value, Float64Array, options);
}

export function fieldDefault(field: unknown) {
  return field instanceof NumericField ? field.value : field;
}
