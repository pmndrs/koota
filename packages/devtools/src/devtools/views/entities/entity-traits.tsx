import type { Entity } from '@koota/core';
import { compareTraitNames } from '../../model/trait-info';
import { useEntityTraits } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Section } from '../../ui/page';
import { Empty } from '../../ui/row';
import { EntityTraitRow } from './entity-trait-row';

/** The traits on one entity with what they hold. */
export function EntityTraits({ entity, label }: { entity: Entity; label: string }) {
  const traits = useEntityTraits(useWorld(), entity);

  return (
    <Section label={label} count={traits.length}>
      {traits.length === 0 && <Empty>No traits</Empty>}
      {[...traits].sort(compareTraitNames).map((trait) => (
        <EntityTraitRow key={trait.id} entity={entity} trait={trait} />
      ))}
    </Section>
  );
}
