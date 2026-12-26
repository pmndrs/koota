import type { Entity } from '@koota/core';
import { compareTraitNames } from '../../../traits/trait-info';
import { useEntityTraits } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Section } from '../ui/page';
import { Empty } from '../ui/row';
import { EntityTraitRow } from './entity-trait-row';

/** The traits on one entity with what they hold. */
export function EntityTraitRows({ entity }: { entity: Entity }) {
  const traits = useEntityTraits(useAppWorld(), entity);
  if (traits.length === 0) return <Empty>No traits</Empty>;
  return [...traits]
    .sort(compareTraitNames)
    .map((trait) => <EntityTraitRow key={trait.id} entity={entity} trait={trait} />);
}

export function EntityTraits({ entity, label }: { entity: Entity; label: string }) {
  return (
    <Section label={label} meta={useEntityTraits(useAppWorld(), entity).length}>
      <EntityTraitRows entity={entity} />
    </Section>
  );
}
