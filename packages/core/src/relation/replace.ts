import { IncompatibleEdit } from '../replace';
import { isRequired } from '../storage/schema';
import type { RelationSchema } from '../storage/types';
import { relation } from './relation';
import type { RelationDefinition } from './types';

type Options = RelationDefinition<RelationSchema>;

/** Only the factory of a pair record can change. Existing pairs keep their records. */
export function replaceableRelation(options: Options = {}) {
  const { store, ...settings } = options;
  if (typeof store !== 'function' || isRequired(store)) return { value: relation(options) };

  let initialize = store;
  const value = relation({ ...settings, store: () => initialize() });
  function prepare(next: Options, label: string) {
    const { store, ...other } = next ?? {};
    if (
      typeof store !== 'function' ||
      isRequired(store) ||
      other.exclusive !== settings.exclusive ||
      other.autoDestroy !== settings.autoDestroy ||
      other.autoRemoveTarget !== settings.autoRemoveTarget
    )
      throw new IncompatibleEdit(`${label} changed configuration.`);
    return () => {
      initialize = store;
    };
  }
  return { value, prepare };
}
