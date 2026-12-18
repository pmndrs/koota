import { required } from './schema';
import type { RequiredField } from './types';

// The part of StandardJSONSchemaV1 Koota consumes.
type Convert = (options: { target: 'draft-2020-12' }) => Record<string, unknown>;
type StandardJSONSchema<Input, Output> = {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly types?: { input: Input; output: Output } | undefined;
    readonly jsonSchema: { input: Convert; output: Convert };
  };
};

// Input decides which fields need a value on add. Records always hold output values.
type Fields<Input, Output> = {
  [K in keyof Input & keyof Output & string]: {} extends Pick<Input, K>
    ? Output[K]
    : RequiredField<Output[K]>;
};

/**
 * Read a Standard JSON Schema once and return fields for trait(). A caller can spread the
 * fields and wrap individual defaults in numeric descriptors. Writes never run the validator.
 */
export function fromStandardSchema<Input extends object, Output extends object>(
  schema: StandardJSONSchema<Input, Output>
): Fields<Input, Output> {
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

    // Some converters only describe defaults on the input side.
    const value = Object.hasOwn(field, 'default') ? field.default : input.properties[key].default;
    if (value === undefined && output.required.has(key)) {
      throw new TypeError(`Koota: Missing default for output field "${key}".`);
    }
    if (field.type === 'array' || Array.isArray(value)) {
      const elements = field.prefixItems;
      if (
        !Array.isArray(value) ||
        !value.length ||
        elements?.length !== value.length ||
        field.items ||
        !value.every((part, i) => matchesScalar(part, elements[i].type))
      ) {
        throw new TypeError(`Koota: "${key}" needs a fixed tuple of primitive values.`);
      }
      fields[key] = value.slice();
    } else if (field.type !== 'object' && (value === undefined || matchesScalar(value, field.type))) {
      fields[key] = value;
    } else {
      throw new TypeError(
        `Koota: Unsupported default for "${key}". Provide a primitive output value.`
      );
    }
  }
  return fields as Fields<Input, Output>;
}

// An input default may need a transformation before it can be stored.
function matchesScalar(value: unknown, type: unknown): boolean {
  const kind = value === null ? 'null' : typeof value;
  if (kind !== 'number' && kind !== 'string' && kind !== 'boolean' && kind !== 'null') return false;
  if (type === undefined) return true;
  if (Array.isArray(type)) return type.some((item) => matchesScalar(value, item));
  return type === 'integer' ? Number.isInteger(value) : type === kind;
}

type Property = { type?: unknown; default?: unknown; prefixItems?: Property[]; items?: unknown };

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
    properties: properties as Record<string, Property>,
    required: new Set<string>(Array.isArray(required) ? required : []),
  };
}
