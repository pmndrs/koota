import type { Entity, Trait } from '@koota/core';
import { getStride } from '@koota/core/src/storage/schema';
import { useMemo, useState } from 'react';
import { readValue } from '../../model/entity-data';
import { valueRevision } from '../../model/revision';
import { getChildEntries, getConstructorName } from '../../model/value-preview';
import { useWorld } from '../../state/use-world';
import { useWorldVersion } from '../../state/use-world-data';
import { Empty } from '../../ui/row';
import { Field, Fields, type ValuePath } from './fields';

/** Writes one field along a path inside a value, in place. */
function assignAt(root: unknown, path: ValuePath, value: unknown) {
  let target = root as Record<string, unknown>;
  for (const key of path.slice(0, -1)) {
    target = target[key] as Record<string, unknown>;
    if (typeof target !== 'object' || target === null) return;
  }
  target[path[path.length - 1]] = value;
}

/**
 * The live value of one trait on one entity. Edits go through the world so its change tracking
 * and every subscriber, systems and devtools alike, see them as a normal update.
 */
export function TraitValue({ entity, trait }: { entity: Entity; trait: Trait }) {
  const world = useWorld();
  const [, setEdits] = useState(0);
  // Renders again when the app writes to the trait.
  useWorldVersion(
    world,
    useMemo(() => valueRevision(trait), [trait])
  );

  const edit = (path: ValuePath, next: unknown) => {
    if (!world.has(entity)) return;
    world.set(entity, trait, ((current: unknown) => {
      assignAt(current, path, next);
      return current;
    }) as never);
    setEdits((prev) => prev + 1);
  };

  const value = readValue(world, entity, trait);
  if (value === undefined || value === null) return <Empty>No data</Empty>;

  // A plain object is no more than its fields. Anything else has a class or a length to show.
  const isPlain = getConstructorName(value) === 'Object' && getChildEntries(value).length > 0;
  const isTuple = (key: string) => getStride(trait.schema, key) > 0;
  if (isPlain) return <Fields data={value} onEdit={edit} isTuple={isTuple} />;
  return <Field name="value" data={value} onEdit={edit} defaultOpen />;
}
