import type { Entity, Trait } from '@koota/core';
import { valueRevision } from '../../../changes/revision';
import { type ValuePath, writeField } from '../../../entities/edits';
import { readValue } from '../../../entities/entity-data';
import { isTupleField, ownsTable } from '../../../traits/trait-info';
import { followVersion } from '../app-data';
import { getAppWorld } from '../app-world';
import { createState, derive } from '../ui/refresh';
import { Empty } from '../ui/row';
import { type Child, when } from '../ui/view';
import { Field, FieldList, Fields } from './fields';
import { readLast } from './lingering-traits';
import { countChildren, getConstructorName } from './value-preview';

/** The live value of one trait on one entity. */
export function TraitValue(entity: Entity, trait: Trait): Child {
  const world = getAppWorld();
  const getVersion = followVersion(world, valueRevision(trait));
  const edits = createState(0);
  const read = derive(
    () => [getVersion(), edits()],
    readLast(world, entity, trait, () => ({ value: readValue(world, entity, trait) }))
  );
  const onEdit = (path: ValuePath, next: unknown) => {
    writeField(world, entity, trait, path, next);
    edits.set(edits() + 1);
  };

  // A plain object is no more than its fields, and so is a table that the entity owns. Anything else
  // has a class or a length to show.
  const isTable = ownsTable(trait);
  const getKind = derive(
    () => [read()],
    ({ value }) => {
      if (value === undefined || value === null) return 'nothing';
      const isPlain = getConstructorName(value) === 'Object' && countChildren(value) > 0;
      return isPlain || isTable ? 'fields' : 'value';
    }
  );
  return when(getKind, (kind) => {
    if (kind === 'nothing') return Empty('No data');
    return FieldList(() =>
      kind === 'fields'
        ? Fields({
            read,
            onEdit,
            isTuple: (key) => !isTable && isTupleField(trait, key),
            // Only the app resizes a table, so its count is not to be set.
            isLocked: isTable,
          })
        : Field({ name: 'value', read, onEdit, defaultOpen: true })
    );
  });
}
