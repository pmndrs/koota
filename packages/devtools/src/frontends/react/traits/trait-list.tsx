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
import { Filter, FilterOption } from '../ui/filter';
import { EntityIcon } from '../ui/icons';
import { PageBody, PageHeader } from '../ui/page';
import { Empty, RowCount } from '../ui/row';
import { TextInput } from '../ui/text-input';
import { useKeptState } from '../ui/use-kept-state';
import { TraitRow } from './trait-row';
import { TraitTypeBadge } from './trait-type-badge';

/** What the badges stand for. */
const TRAIT_TYPES: [TraitType, string][] = [
  ['tag', 'tag'],
  ['soa', 'struct of arrays'],
  ['aos', 'array of structs'],
  ['rel', 'relation'],
  ['id', 'identifier'],
  ['fsm', 'machine'],
];

export function TraitList({ traits }: { traits: Trait[] }) {
  const world = useAppWorld();
  const counts = useTraitCounts(world);
  const [text, setText] = useKeptState('search', '');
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
        <Filter tooltip="Filter traits" active={types.size > 0 || onlyUsed}>
          {TRAIT_TYPES.map(([type, name]) => (
            <FilterOption
              key={type}
              icon={<TraitTypeBadge type={type} />}
              picked={types.has(type)}
              onClick={() => toggleType(type)}
            >
              {name}
            </FilterOption>
          ))}
          <FilterOption
            icon={<EntityIcon />}
            picked={onlyUsed}
            onClick={() => setOnlyUsed(!onlyUsed)}
          >
            in use
          </FilterOption>
        </Filter>
      </PageHeader>
      <PageBody>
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
