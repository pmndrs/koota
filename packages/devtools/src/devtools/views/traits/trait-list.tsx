import type { Trait } from '@koota/core';
import { useMemo, useState } from 'react';
import {
  compareTraitNames,
  getTraitType,
  matchesTraitFilter,
  type TraitType,
} from '../../model/trait-info';
import { useTraitCounts } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Button } from '../../ui/button';
import { FilterIcon } from '../../ui/icons';
import { Empty, RowCount } from '../../ui/row';
import { TextInput } from '../../ui/text-input';
import { Toolbar } from '../../ui/toolbar';
import { TraitRow } from './trait-row';

const TRAIT_TYPES: TraitType[] = ['tag', 'soa', 'aos', 'rel', 'id', 'fsm'];

interface TraitListProps {
  traits: Trait[];
  onSelect: (trait: Trait) => void;
}

export function TraitList({ traits, onSelect }: TraitListProps) {
  const world = useWorld();
  const counts = useTraitCounts(world);
  const [text, setText] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  // Each filter narrows the list, so with none picked every trait shows.
  const [types, setTypes] = useState<Set<TraitType>>(new Set());
  const [onlyUsed, setOnlyUsed] = useState(false);

  const toggleType = (type: TraitType) => {
    setTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  const visibleTraits = useMemo(() => {
    const filter = text.trim();
    return traits
      .filter((trait) => {
        if (types.size > 0 && !types.has(getTraitType(trait))) return false;
        if (onlyUsed && (counts.get(trait) ?? 0) === 0) return false;
        return matchesTraitFilter(trait, filter);
      })
      .sort(compareTraitNames);
  }, [traits, text, types, onlyUsed, counts]);

  return (
    <>
      <Toolbar>
        <TextInput value={text} onChange={setText} placeholder="Search traits" />
        <Button
          icon
          active={showFilters || types.size > 0 || onlyUsed}
          title="Filter traits"
          onClick={() => setShowFilters(!showFilters)}
        >
          <FilterIcon />
        </Button>
      </Toolbar>

      {showFilters && (
        <Toolbar>
          {TRAIT_TYPES.map((type) => (
            <Button key={type} active={types.has(type)} onClick={() => toggleType(type)}>
              {type}
            </Button>
          ))}
          <Button
            active={onlyUsed}
            title="Only traits that an entity has"
            onClick={() => setOnlyUsed(!onlyUsed)}
          >
            used
          </Button>
        </Toolbar>
      )}

      {visibleTraits.length === 0 && (
        <Empty>{traits.length === 0 ? 'No traits registered' : 'No traits match'}</Empty>
      )}

      {visibleTraits.map((trait) => (
        <TraitRow key={trait.id} trait={trait} onSelect={onSelect}>
          <RowCount>{counts.get(trait) ?? 0}</RowCount>
        </TraitRow>
      ))}
    </>
  );
}
