import { $internal } from '../internal';
import { IncompatibleEdit } from '../replace';
import { isRequired } from '../storage/schema';
import type { RelationSchema, RowSchema } from '../storage/types';
import { prepareRowEdit } from '../trait/replace';
import { relation } from './relation';
import type { RelationDefinition } from './types';

type Settings = Omit<RelationDefinition<RelationSchema>, 'store'>;
type Options = Settings & { store?: RelationSchema | readonly [RowSchema] };

/** Only what makes a pair record can change. Existing pairs keep their records. */
export function replaceableRelation(options: Options = {}) {
  const { store, ...settings } = options;
  const isTable = Array.isArray(store);
  if (!isTable && (typeof store !== 'function' || isRequired(store))) {
    return { value: relation(options as RelationDefinition<RelationSchema>) };
  }

  let initialize = store as () => object | null;
  const value = isTable
    ? relation(options as RelationDefinition<RelationSchema>)
    : relation({ ...settings, store: () => initialize() });
  function prepare(next: Options, label: string) {
    const { store, ...other } = next ?? {};
    if (
      other.exclusive !== settings.exclusive ||
      other.autoDestroy !== settings.autoDestroy ||
      other.autoRemoveTarget !== settings.autoRemoveTarget
    )
      throw new IncompatibleEdit(`${label} changed configuration.`);
    if (isTable) return prepareRowEdit(value[$internal].trait, store, label);
    if (typeof store !== 'function' || isRequired(store))
      throw new IncompatibleEdit(`${label} changed configuration.`);
    return () => {
      initialize = store as () => object | null;
    };
  }
  return { value, prepare };
}
