import { required } from './schema';
import type { RequiredField, TraitSchema } from './types';

// The part of StandardJSONSchemaV1 Koota consumes.
type Convert = (options: { target: 'draft-2020-12' }) => Record<string, unknown>;

export type StandardJSONSchema<Input = {}, Output = Input> = {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly types?: { input: Input; output: Output } | undefined;
    readonly jsonSchema: { input: Convert; output: Convert };
  };
} & NamedObject<Input> &
  NamedObject<Output> &
  (StandardFields<Input, Output> extends TraitSchema ? unknown : never);

// A trait needs named fields or an empty object for a tag.
type NamedObject<T> = [T] extends [Record<string, never>]
  ? unknown
  : keyof T extends never
    ? never
    : Extract<string | number, keyof T> extends never
      ? unknown
      : never;

// Input decides which fields need a value on add. Records always hold output values.
export type StandardFields<Input, Output> = {
  [K in keyof Input & keyof Output & string]: {} extends Pick<Input, K>
    ? Output[K]
    : RequiredField<Output[K]>;
};

export function isStandardJSONSchema(value: object): value is StandardJSONSchema {
  const standard = (value as Partial<StandardJSONSchema>)['~standard'];
  if (standard?.version !== 1) return false;
  const { jsonSchema } = standard;
  return typeof jsonSchema?.input === 'function' && typeof jsonSchema.output === 'function';
}

/**
 * Read a Standard JSON Schema once and return fields for trait(). A caller can spread the
 * fields and wrap individual defaults in numeric descriptors. Writes never run the validator.
 */
export function fromStandardSchema<Input extends object, Output extends object>(
  schema: StandardJSONSchema<Input, Output>
): StandardFields<Input, Output> {
  const jsonSchema = schema['~standard']?.jsonSchema;
  if (!jsonSchema) {
    throw new TypeError(
      'Koota: fromStandardSchema needs a schema that implements Standard JSON Schema.'
    );
  }
  const input = readObject(jsonSchema.input({ target: 'draft-2020-12' }));
  const output = readObject(jsonSchema.output({ target: 'draft-2020-12' }));
  const fields: Record<string, unknown> = {};

  for (const [key, field] of Object.entries(output.properties)) {
    // Generated accessors use field names as property identifiers.
    if (!/^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u.test(key) || key in Object.prototype) {
      throw new TypeError(`Koota: Unsupported trait field name "${key}".`);
    }
    if (!Object.hasOwn(input.properties, key)) {
      throw new TypeError(`Koota: No input field for "${key}" in the Standard JSON Schema.`);
    }
    if (input.required.has(key)) {
      fields[key] = required();
      continue;
    }

    // An input default may still need a transformation before it can be stored.
    const value = field.default;
    if (value === undefined && output.required.has(key)) {
      throw new TypeError(`Koota: Missing output default for "${key}".`);
    }
    if (field.type === 'array' || Array.isArray(value)) {
      // A tuple needs both bounds. prefixItems alone permits shorter and longer arrays.
      const length = Array.isArray(field.prefixItems) ? field.prefixItems.length : 0;
      const maxItems = field.maxItems ?? (field.items === false ? length : undefined);
      if (
        !Array.isArray(value) ||
        !length ||
        value.length !== length ||
        field.minItems !== length ||
        maxItems !== length ||
        !value.every(isPrimitive)
      ) {
        throw new TypeError(`Koota: "${key}" needs a fixed tuple of primitive values.`);
      }
      fields[key] = value.slice();
    } else if (field.type !== 'object' && (value === undefined || isPrimitive(value))) {
      fields[key] = value;
    } else {
      throw new TypeError(
        `Koota: Unsupported default for "${key}". Provide a primitive output value.`
      );
    }
  }
  return fields as StandardFields<Input, Output>;
}

function isPrimitive(value: unknown) {
  return (
    value === null ||
    typeof value === 'number' ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  );
}

function readObject(schema: Record<string, unknown>) {
  const { properties, required } = schema;
  if (
    schema.type !== 'object' ||
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  ) {
    throw new TypeError(
      'Koota: Expected a Standard JSON Schema for an object with named properties.'
    );
  }
  return {
    properties: properties as Record<string, Record<string, unknown>>,
    required: new Set<string>(Array.isArray(required) ? required : []),
  };
}
