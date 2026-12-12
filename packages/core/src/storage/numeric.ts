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

type NumericSchema = Record<string, NumericDefault>;
type NumericFields<T extends NumericSchema, A extends NumericArray> = {
  -readonly [K in keyof T]: NumericField<T[K], A>;
};

function numeric<T extends NumericSchema, A extends NumericArray>(
  schema: T,
  array: A
): NumericFields<T, A> {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new TypeError('Koota: Pass a schema of numeric defaults, such as f32({ x: 0, y: 0 }).');
  }
  // Keep descriptors off the object shape used by numeric records with the same keys.
  const fields = Object.create(null) as NumericFields<T, A>;
  for (const key in schema) {
    if (Object.hasOwn(schema, key)) fields[key] = new NumericField(schema[key], array);
  }
  return fields;
}

/** Store each field in an Int8Array. */
export function i8<const T extends NumericSchema>(schema: T) {
  return numeric(schema, Int8Array);
}

/** Store each field in a Uint8Array. */
export function u8<const T extends NumericSchema>(schema: T) {
  return numeric(schema, Uint8Array);
}

/** Store each field in an Int16Array. */
export function i16<const T extends NumericSchema>(schema: T) {
  return numeric(schema, Int16Array);
}

/** Store each field in a Uint16Array. */
export function u16<const T extends NumericSchema>(schema: T) {
  return numeric(schema, Uint16Array);
}

/** Store each field in an Int32Array. */
export function i32<const T extends NumericSchema>(schema: T) {
  return numeric(schema, Int32Array);
}

/** Store each field in a Uint32Array. */
export function u32<const T extends NumericSchema>(schema: T) {
  return numeric(schema, Uint32Array);
}

/** Store each field in a Float16Array. */
export function f16<const T extends NumericSchema>(schema: T): NumericFields<T, HalfArray> {
  if (typeof Float16Array === 'undefined') {
    throw new Error('Koota: f16 requires Float16Array support.');
  }
  return numeric(schema, Float16Array);
}

/** Store each field in a Float32Array. */
export function f32<const T extends NumericSchema>(schema: T) {
  return numeric(schema, Float32Array);
}

/** Store each field in a Float64Array. */
export function f64<const T extends NumericSchema>(schema: T) {
  return numeric(schema, Float64Array);
}

export function fieldDefault(field: unknown) {
  return field instanceof NumericField ? field.value : field;
}
