import type { Entity, Trait } from '@koota/core';
import { compareTraitNames } from '../../model/trait-info';
import { useEntityTraits } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Section } from '../../ui/page';
import { Empty } from '../../ui/row';
import { EntityTraitRow } from './entity-trait-row';

interface EntityTraitsProps {
  entity: Entity;
  onSelectTrait: (trait: Trait) => void;
  onSelectEntity: (entity: Entity) => void;
}

/** The traits on one entity with what they hold. */
export function EntityTraits({ entity, onSelectTrait, onSelectEntity }: EntityTraitsProps) {
  const traits = useEntityTraits(useWorld(), entity);

  return (
    <Section label="Traits" count={traits.length}>
      {traits.length === 0 && <Empty>No traits</Empty>}
      {[...traits].sort(compareTraitNames).map((trait) => (
        <EntityTraitRow
          key={trait.id}
          entity={entity}
          trait={trait}
          onSelectTrait={onSelectTrait}
          onSelectEntity={onSelectEntity}
        />
      ))}
    </Section>
  );
}
