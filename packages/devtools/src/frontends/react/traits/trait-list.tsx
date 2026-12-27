import type { Trait } from '@koota/core';
import { useMemo } from 'react';
import {
  compareTraitNames,
  getTraitType,
  matchesTraitFilter,
  type TraitType,
} from '../../../traits/trait-info';
import { useTraitCount, useUnusedTraits, useWorldTraits } from '../use-app-data';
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

function TraitCount({ trait }: { trait: Trait }) {
  return <RowCount>{useTraitCount(useAppWorld(), trait)}</RowCount>;
}

export function TraitList() {
  const world = useAppWorld();
  const traits = useWorldTraits(world);
  /** Those that the world knows but no entity has now. */
  const unused = useUnusedTraits(world);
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

  const visibleTraits = useMemo(() => {
    const filter = text.trim();
    return traits
      .filter((trait) => {
        if (types.size > 0 && !types.has(getTraitType(trait))) return false;
        if (hidesUnused && unused.includes(trait)) return false;
        return matchesTraitFilter(trait, filter);
      })
      .sort(compareTraitNames);
  }, [traits, text, types, hidesUnused, unused]);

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
            count={unused.length}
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
            <TraitCount trait={trait} />
          </TraitRow>
        ))}
      </PageBody>
    </>
  );
}
