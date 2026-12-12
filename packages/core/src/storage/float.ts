type FloatDefault = number | readonly [number, ...number[]];
type FloatArray = Float32ArrayConstructor | Float64ArrayConstructor;
type FloatValue<T extends FloatDefault> = T extends number
  ? number
  : { -readonly [I in keyof T]: number };

/** A numeric default and the array constructor for its column. */
export class FloatField<T extends FloatDefault = FloatDefault, A extends FloatArray = FloatArray> {
  readonly value: FloatValue<T>;
  readonly array: A;

  constructor(value: T, array: A) {
    const values = typeof value === 'number' ? [value] : value;
    if (!Array.isArray(values) || !values.length || values.some((n) => typeof n !== 'number')) {
      throw new TypeError('Koota: A float field needs a number or a nonempty tuple of numbers.');
    }
    const defaults = new array(values);
    this.value = (typeof value === 'number' ? defaults[0] : Array.from(defaults)) as FloatValue<T>;
    this.array = array;
  }
}

/** Store a scalar or fixed-length tuple in a Float32Array. */
export function f32<const T extends FloatDefault>(value: T) {
  return new FloatField(value, Float32Array);
}

/** Store a scalar or fixed-length tuple in a Float64Array. */
export function f64<const T extends FloatDefault>(value: T) {
  return new FloatField(value, Float64Array);
}

export function fieldDefault(field: unknown) {
  return field instanceof FloatField ? field.value : field;
}
