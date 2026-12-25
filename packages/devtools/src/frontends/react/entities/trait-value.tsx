import type { Entity, Trait } from '@koota/core';
import { useMemo, useState } from 'react';
import { type ValuePath, writeField } from '../../../entities/edits';
import { readValue } from '../../../entities/entity-data';
import { valueRevision } from '../../../changes/revision';
import { getChildEntries, getConstructorName } from './value-preview';
import { isTupleField } from '../../../traits/trait-info';
import { useAppWorld } from '../use-app-world';
import { useWorldVersion } from '../use-app-data';
import { Empty } from '../ui/row';
import { Field, Fields } from './fields';
import styles from './fields.module.css';

/** The live value of one trait on one entity. */
export function TraitValue({ entity, trait }: { entity: Entity; trait: Trait }) {
  const world = useAppWorld();
  const [, setEdits] = useState(0);
  // Renders again when the app writes to the trait.
  useWorldVersion(
    world,
    useMemo(() => valueRevision(trait), [trait])
  );

  const edit = (path: ValuePath, next: unknown) => {
    writeField(world, entity, trait, path, next);
    setEdits((prev) => prev + 1);
  };

  const value = readValue(world, entity, trait);
  if (value === undefined || value === null) return <Empty>No data</Empty>;

  // A plain object is no more than its fields. Anything else has a class or a length to show.
  const isPlain = getConstructorName(value) === 'Object' && getChildEntries(value).length > 0;
  const isTuple = (key: string) => isTupleField(trait, key);
  return (
    <div className={styles.fields}>
      {isPlain ? (
        <Fields data={value} onEdit={edit} isTuple={isTuple} />
      ) : (
        <Field name="value" data={value} onEdit={edit} defaultOpen />
      )}
    </div>
  );
}
