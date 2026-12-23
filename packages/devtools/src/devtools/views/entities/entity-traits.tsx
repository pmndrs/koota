import type { Entity, Trait } from '@koota/core';
import { useMemo, useState } from 'react';
import { removeTrait } from '../../model/entity-data';
import { compareTraitNames } from '../../model/trait-info';
import { useEntityTraits } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Empty } from '../../ui/empty';
import { Section } from '../../ui/page';
import { EntityTraitRow } from './entity-trait-row';
import { TraitPicker } from './trait-picker';

interface EntityTraitsProps {
  entity: Entity;
  onSelectTrait: (trait: Trait) => void;
  onSelectEntity: (entity: Entity) => void;
  /** Whether the add-trait picker is showing; the parent owns the button that opens it. */
  pickerOpen: boolean;
  onClosePicker: () => void;
}

/** The traits on one entity with their values, plus the picker for adding more. */
export function EntityTraits({
  entity,
  onSelectTrait,
  onSelectEntity,
  pickerOpen,
  onClosePicker,
}: EntityTraitsProps) {
  const world = useWorld();
  const traits = useEntityTraits(world, entity);
  const sortedTraits = useMemo(() => [...traits].sort(compareTraitNames), [traits]);
  const [expandedTraitId, setExpandedTraitId] = useState<number | null>(null);

  return (
    <>
      <Section label="Traits" count={sortedTraits.length}>
        {sortedTraits.length === 0 ? (
          <Empty inline>No traits on entity</Empty>
        ) : (
          sortedTraits.map((trait) => (
            <EntityTraitRow
              key={trait.id}
              entity={entity}
              trait={trait}
              expanded={expandedTraitId === trait.id}
              onToggle={() => setExpandedTraitId(expandedTraitId === trait.id ? null : trait.id)}
              onRemove={() => removeTrait(world, entity, trait)}
              onInspect={() => onSelectTrait(trait)}
              onSelectEntity={onSelectEntity}
            />
          ))
        )}
      </Section>

      {pickerOpen && (
        <TraitPicker
          entity={entity}
          currentTraits={traits}
          onSelect={(config) => world.has(entity) && world.add(entity, config)}
          onClose={onClosePicker}
        />
      )}
    </>
  );
}
