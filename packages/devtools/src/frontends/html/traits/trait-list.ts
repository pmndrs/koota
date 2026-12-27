import type { Trait } from '@koota/core';
import {
  compareTraitNames,
  getTraitType,
  matchesTraitFilter,
  type TraitType,
} from '../../../traits/trait-info';
import { followTraitCounts, followTraits } from '../app-data';
import { getAppWorld } from '../app-world';
import { Filter } from '../ui/filter';
import { HideIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { Option } from '../ui/option';
import { PageBody, PageHeader } from '../ui/page';
import { derive } from '../ui/refresh';
import { RowCount, RowDivider } from '../ui/row';
import { TextInput } from '../ui/text-input';
import { type Child, when } from '../ui/view';
import { VirtualList } from '../ui/virtual-list';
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

export function TraitList(): Child {
  const world = getAppWorld();
  const traits = followTraits(world);
  const counts = followTraitCounts(world);
  const count = (trait: Trait) => counts().get(trait) ?? 0;

  const text = createKeptState('search', '');
  // Each filter narrows the list, so with none picked every trait shows.
  const types = createKeptState<ReadonlySet<TraitType>>('types', new Set());
  const hidesUnused = createKeptState('hides unused', false);
  const isLeftOut = (type: TraitType) => types().size > 0 && !types().has(type);

  const getMatches = derive(
    () => [traits(), types(), text().trim(), hidesUnused() && counts()],
    (traits, _types, text) =>
      traits
        .filter((trait) => {
          if (isLeftOut(getTraitType(trait)) || (hidesUnused() && count(trait) === 0)) return false;
          return matchesTraitFilter(trait, text);
        })
        .sort(compareTraitNames)
  );

  const toggleType = (type: TraitType) => {
    const next = new Set(types());
    if (!next.delete(type)) next.add(type);
    types.set(next);
  };

  const TypeOption = (type: TraitType, name: string) => {
    const getCount = () => traits().filter((trait) => getTraitType(trait) === type).length;
    return when(
      () => getCount() > 0 || types().has(type),
      () =>
        Option(name, {
          icon: TraitTypeBadge(type, () => isLeftOut(type)),
          count: getCount,
          picked: () => types().has(type),
          quiet: () => isLeftOut(type),
          onclick: () => toggleType(type),
        })
    );
  };

  return [
    PageHeader(
      {},
      TextInput({ text, placeholder: 'Search traits' }),
      Filter(
        {
          tooltip: 'Filter traits',
          label: 'Type',
          active: () => types().size > 0 || hidesUnused(),
          onClear: () => {
            types.set(new Set());
            hidesUnused.set(false);
          },
        },
        () => [
          TRAIT_TYPES.map(([type, name]) => TypeOption(type, name)),
          RowDivider(),
          Option('hide unused', {
            icon: HideIcon(),
            count: () => traits().filter((trait) => count(trait) === 0).length,
            picked: hidesUnused,
            onclick: () => hidesUnused.set(!hidesUnused()),
          }),
        ]
      )
    ),
    PageBody({}, () =>
      VirtualList(
        { items: getMatches, keyOf: (trait) => trait, emptyMessage: 'No traits' },
        (trait) =>
          TraitRow(
            { trait },
            RowCount(() => count(trait))
          )
      )
    ),
  ];
}
