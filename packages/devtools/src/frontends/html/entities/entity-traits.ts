import type { Entity } from '@koota/core';
import { compareTraitNames } from '../../../traits/trait-info';
import { Held } from '../ui/held';
import { Section } from '../ui/page';
import { derive } from '../ui/refresh';
import { Empty } from '../ui/row';
import { type Child, each, when } from '../ui/view';
import { EntityTraitRow } from './entity-trait-row';
import { followLingeringTraits, type LingeringTraits } from './lingering-traits';

/** The traits on one entity with what they hold. */
export function EntityTraitRows(entity: Entity, traits: LingeringTraits): Child {
  const getSorted = derive(
    () => [traits.list()],
    (traits) => [...traits].sort(compareTraitNames)
  );
  return [
    when(
      () => traits.list().length === 0,
      () => Empty('No traits')
    ),
    each(
      getSorted,
      (trait) => trait,
      (trait) =>
        Held(
          () => traits.isGone(trait),
          () => EntityTraitRow(entity, trait, () => traits.drop(trait))
        )
    ),
  ];
}

export function EntityTraits(entity: Entity, label: string): Child {
  const traits = followLingeringTraits(entity);
  return Section({ label, meta: () => traits.list().length }, () => EntityTraitRows(entity, traits));
}
