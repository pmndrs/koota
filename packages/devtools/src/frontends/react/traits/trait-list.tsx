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
import { Filter } from '../ui/filter';
import { Option } from '../ui/option';
import { HideIcon } from '../ui/icons';
import { PageBody, PageHeader } from '../ui/page';
import { Empty, RowCount, RowDivider } from '../ui/row';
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
  const [hidesUnused, setHidesUnused] = useKeptState('hides unused', false);

  const isFiltered = types.size > 0 || hidesUnused;
  const clear = () => {
    setTypes(new Set());
    setHidesUnused(false);
  };

  const toggleType = (type: TraitType) => {
    setTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  /** Whether the world knows it but no entity has it now. */
  const isUnused = (trait: Trait) => (counts.get(trait) ?? 0) === 0;

  const visibleTraits = useMemo(() => {
    const filter = text.trim();
    return traits
      .filter((trait) => {
        if (types.size > 0 && !types.has(getTraitType(trait))) return false;
        if (hidesUnused && isUnused(trait)) return false;
        return matchesTraitFilter(trait, filter);
      })
      .sort(compareTraitNames);
  }, [traits, text, types, hidesUnused, counts]);

  return (
    <>
      <PageHeader>
        <TextInput value={text} onChange={setText} placeholder="Search traits" />
        <Filter tooltip="Filter traits" label="Type" active={isFiltered} onClear={clear}>
          {TRAIT_TYPES.map(([type, name]) => {
            const count = traits.filter((trait) => getTraitType(trait) === type).length;
            const isLeftOut = types.size > 0 && !types.has(type);
            if (count === 0 && !types.has(type)) return null;
            return (
              <Option
                key={type}
                icon={<TraitTypeBadge type={type} quiet={isLeftOut} />}
                count={count}
                picked={types.has(type)}
                quiet={isLeftOut}
                onClick={() => toggleType(type)}
              >
                {name}
              </Option>
            );
          })}
          <RowDivider />
          <Option
            icon={<HideIcon />}
            count={traits.filter(isUnused).length}
            picked={hidesUnused}
            onClick={() => setHidesUnused(!hidesUnused)}
          >
            hide unused
          </Option>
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
