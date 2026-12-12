// Consumers with older TypeScript libraries can still use the other numeric fields.
type HalfArray = typeof globalThis extends { Float16Array: infer A } ? A : never;
type NumericArray =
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

/** A numeric default and the array constructor for its column. */
export class NumericField<
  T extends NumericDefault = NumericDefault,
  A extends NumericArray = NumericArray,
> {
  readonly value: NumericValue<T>;
  readonly array: A;

  constructor(value: T, array: A) {
    const values = typeof value === 'number' ? [value] : value;
    if (!Array.isArray(values) || !values.length || values.some((n) => typeof n !== 'number')) {
      throw new TypeError('Koota: A numeric field needs a number or a nonempty tuple of numbers.');
    }
    const defaults = new array(values);
    this.value = (typeof value === 'number' ? defaults[0] : Array.from(defaults)) as NumericValue<T>;
    this.array = array;
  }
}

export const $trait = Symbol('trait');

/** Spread first so V8 gives the descriptor literal a different shape from ordinary records. */
export const typed = Object.freeze({ [$trait]: true } as const);

type NumericSchema = Record<string, NumericDefault>;
type NumericInput = NumericDefault | NumericSchema;
type NumericFields<T extends NumericInput, A extends NumericArray> = T extends NumericSchema
  ? typeof typed & { -readonly [K in keyof T]: NumericField<T[K], A> }
  : T extends NumericDefault
    ? NumericField<T, A>
    : never;

function numeric<T extends NumericInput, A extends NumericArray>(
  value: T,
  array: A
): NumericFields<T, A>;
function numeric(value: NumericInput, array: NumericArray) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return new NumericField(value as NumericDefault, array);
  }
  const fields: Record<string, NumericField> = Object.assign(Object.create(null), typed);
  for (const key of Object.keys(value)) {
    fields[key] = new NumericField((value as NumericSchema)[key], array);
  }
  return fields;
}

/** Store a numeric field or group of fields in an Int8Array. */
export function i8<const T extends NumericInput>(value: T) {
  return numeric(value, Int8Array);
}

/** Store a numeric field or group of fields in a Uint8Array. */
export function u8<const T extends NumericInput>(value: T) {
  return numeric(value, Uint8Array);
}

/** Store a numeric field or group of fields in an Int16Array. */
export function i16<const T extends NumericInput>(value: T) {
  return numeric(value, Int16Array);
}

/** Store a numeric field or group of fields in a Uint16Array. */
export function u16<const T extends NumericInput>(value: T) {
  return numeric(value, Uint16Array);
}

/** Store a numeric field or group of fields in an Int32Array. */
export function i32<const T extends NumericInput>(value: T) {
  return numeric(value, Int32Array);
}

/** Store a numeric field or group of fields in a Uint32Array. */
export function u32<const T extends NumericInput>(value: T) {
  return numeric(value, Uint32Array);
}

/** Store a numeric field or group of fields in a Float16Array. */
export function f16<const T extends NumericInput>(value: T): NumericFields<T, HalfArray> {
  if (typeof Float16Array === 'undefined') {
    throw new Error('Koota: f16 requires Float16Array support.');
  }
  return numeric(value, Float16Array);
}

/** Store a numeric field or group of fields in a Float32Array. */
export function f32<const T extends NumericInput>(value: T) {
  return numeric(value, Float32Array);
}

/** Store a numeric field or group of fields in a Float64Array. */
export function f64<const T extends NumericInput>(value: T) {
  return numeric(value, Float64Array);
}

export function fieldDefault(field: unknown) {
  return field instanceof NumericField ? field.value : field;
}
