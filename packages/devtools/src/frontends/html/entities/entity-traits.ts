import type { Entity } from '@koota/core';
import { compareTraitNames } from '../../../traits/trait-info';
import { followEntityTraits } from '../app-data';
import { getAppWorld } from '../app-world';
import { Section } from '../ui/page';
import { derive } from '../ui/refresh';
import { Empty } from '../ui/row';
import { type Child, each, when } from '../ui/view';
import { EntityTraitRow } from './entity-trait-row';

/** The traits on one entity with what they hold. */
export function EntityTraitRows(entity: Entity): Child {
  const traits = followEntityTraits(getAppWorld(), entity);
  const getSorted = derive(
    () => [traits()],
    (traits) => [...traits].sort(compareTraitNames)
  );
  return [
    when(
      () => traits().length === 0,
      () => Empty('No traits')
    ),
    each(
      getSorted,
      (trait) => trait,
      (trait) => EntityTraitRow(entity, trait)
    ),
  ];
}

export function EntityTraits(entity: Entity, label: string): Child {
  const traits = followEntityTraits(getAppWorld(), entity);
  return Section({ label, meta: () => traits().length }, () => EntityTraitRows(entity));
}
