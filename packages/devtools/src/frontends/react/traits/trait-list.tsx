import type { Trait } from '@koota/core';
import { useMemo } from 'react';
import {
  compareTraitNames,
  getTraitType,
  matchesTraitFilter,
  type TraitType,
} from '../../../traits/trait-info';
import { useTraitCounts } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { FilterIcon } from '../ui/icons';
import { PageBody, PageHeader } from '../ui/page';
import { Empty, RowCount } from '../ui/row';
import { TextInput } from '../ui/text-input';
import { Toolbar } from '../ui/toolbar';
import { useKeptState } from '../ui/use-kept-state';
import { TraitRow } from './trait-row';

const TRAIT_TYPES: TraitType[] = ['tag', 'soa', 'aos', 'rel', 'id', 'fsm'];

export function TraitList({ traits }: { traits: Trait[] }) {
  const world = useAppWorld();
  const counts = useTraitCounts(world);
  const [text, setText] = useKeptState('search', '');
  const [showFilters, setShowFilters] = useKeptState('filters', false);
  // Each filter narrows the list, so with none picked every trait shows.
  const [types, setTypes] = useKeptState('types', new Set<TraitType>());
  const [onlyUsed, setOnlyUsed] = useKeptState('used', false);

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
      <PageHeader>
        <TextInput value={text} onChange={setText} placeholder="Search traits" />
        <Button
          icon
          active={showFilters || types.size > 0 || onlyUsed}
          tooltip="Filter traits"
          aria-expanded={showFilters}
          onClick={() => setShowFilters(!showFilters)}
        >
          <FilterIcon />
        </Button>
      </PageHeader>
      <PageBody>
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

        {visibleTraits.length === 0 && <Empty>No traits</Empty>}

        {visibleTraits.map((trait) => (
          <TraitRow key={trait.id} trait={trait}>
            <RowCount>{counts.get(trait) ?? 0}</RowCount>
          </TraitRow>
        ))}
      </PageBody>
    </>
  );
}
