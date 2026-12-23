import { $internal, type ConfigurableTrait, type Entity, type Trait } from '@koota/core';
import { useEffect, useMemo, useState } from 'react';
import { parseKey } from '../../model/entity-data';
import { getEntityInfo, matchesEntityFilter } from '../../model/entity-info';
import {
  compareTraitNames,
  getTraitName,
  getTraitType,
  isTraitRequired,
  matchesTraitFilter,
} from '../../model/trait-info';
import { useEntityHover } from '../../state/use-highlight';
import { useWorldEntities, useWorldTraits } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Sheet } from '../../ui/sheet';
import { TraitTypeBadge } from '../traits/trait-type-badge';
import { EntityGlyph } from './entity-glyph';

/**
 * Picking a plain trait finishes in one step. A relation moves to a second step that asks for its
 * target and an identifier to one that asks for its key. Escape or back returns.
 */
type PickerStep = { step: 'trait' } | { step: 'target' | 'key'; trait: Trait };

interface TraitPickerProps {
  entity: Entity;
  currentTraits: Trait[];
  onSelect: (config: ConfigurableTrait) => void;
  onClose: () => void;
}

export function TraitPicker({ entity, currentTraits, onSelect, onClose }: TraitPickerProps) {
  const world = useWorld();
  const hover = useEntityHover();
  const allTraits = useWorldTraits(world);
  const allEntities = useWorldEntities(world);
  const [filter, setFilter] = useState('');
  const [step, setStep] = useState<PickerStep>({ step: 'trait' });

  const traits = useMemo(
    () => allTraits.filter((trait) => matchesTraitFilter(trait, filter)).sort(compareTraitNames),
    [allTraits, filter]
  );

  const entities = useMemo(
    () =>
      allEntities.filter((candidate) => matchesEntityFilter(getEntityInfo(world, candidate), filter)),
    [allEntities, filter, world]
  );

  const goToTraits = () => {
    setStep({ step: 'trait' });
    setFilter('');
  };

  const finish = (config: ConfigurableTrait) => {
    onSelect(config);
    onClose();
  };

  const pickTrait = (trait: Trait) => {
    const type = getTraitType(trait);
    if (type === 'rel' || type === 'id') {
      setStep({ step: type === 'rel' ? 'target' : 'key', trait });
      setFilter('');
      return;
    }
    // Traits that need a value are disabled in the list.
    finish(trait as ConfigurableTrait);
  };

  useEffect(() => {
    if (step.step === 'trait') return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      goToTraits();
    };
    document.addEventListener('keydown', handleEscape, true);
    return () => document.removeEventListener('keydown', handleEscape, true);
  }, [step.step]);

  if (step.step === 'target') {
    const { trait } = step;
    const relation = trait[$internal].relation!;
    return (
      <Sheet onClose={onClose}>
        <Sheet.Header onBack={goToTraits}>
          Select target for <strong>{getTraitName(trait)}</strong>
        </Sheet.Header>
        <Sheet.Search value={filter} onChange={setFilter} placeholder="Search entities..." />
        <Sheet.List emptyMessage="No entities match filter">
          {entities.map((candidate) => {
            const info = getEntityInfo(world, candidate);
            return (
              <Sheet.Item
                key={candidate}
                icon={<EntityGlyph isWorld={info.isWorld} />}
                hint={candidate === entity ? 'self' : undefined}
                onClick={() => finish(relation(candidate))}
                onMouseEnter={() => hover.hover(candidate)}
                onMouseLeave={() => hover.unhover(candidate)}
              >
                {info.label}
              </Sheet.Item>
            );
          })}
        </Sheet.List>
      </Sheet>
    );
  }

  if (step.step === 'key') {
    const { trait } = step;
    const identifier = trait[$internal].identifier!;
    return (
      <Sheet onClose={onClose}>
        <Sheet.Header onBack={goToTraits}>
          Enter key for <strong>{getTraitName(trait)}</strong>
        </Sheet.Header>
        <Sheet.Search value={filter} onChange={setFilter} placeholder="Key..." />
        <Sheet.List emptyMessage="Type a key">
          {filter === ''
            ? []
            : [
                <Sheet.Item
                  key="key"
                  icon={<TraitTypeBadge type="id" />}
                  onClick={() => finish(identifier(parseKey(world, trait, filter)))}
                >
                  {filter}
                </Sheet.Item>,
              ]}
        </Sheet.List>
      </Sheet>
    );
  }

  return (
    <Sheet onClose={onClose}>
      <Sheet.Search value={filter} onChange={setFilter} placeholder="Search traits..." />
      <Sheet.List emptyMessage="No traits match filter">
        {traits.map((trait) => {
          const type = getTraitType(trait);
          const isTerm = type === 'rel' || type === 'id';
          const isRequired = isTraitRequired(trait);
          // Relations and identifiers can be added again with another term, other traits cannot
          const disabled = isRequired || (!isTerm && currentTraits.includes(trait));
          return (
            <Sheet.Item
              key={trait.id}
              icon={<TraitTypeBadge type={type} />}
              hint={isRequired ? 'needs a value' : isTerm ? '→' : undefined}
              disabled={disabled}
              onClick={() => pickTrait(trait)}
            >
              {getTraitName(trait)}
            </Sheet.Item>
          );
        })}
      </Sheet.List>
    </Sheet>
  );
}
