import type { Trait } from '@koota/core';
import {
  compareTraitNames,
  getTraitType,
  matchesTraitFilter,
  type TraitType,
} from '../../../traits/trait-info';
import { followList, followTraitCounts, followTraits } from '../app-data';
import { getAppWorld } from '../app-world';
import { createEmptyCheck } from '../ui/empty-check';
import { Filter } from '../ui/filter';
import { HideIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { Option } from '../ui/option';
import { PageBody, PageHeader } from '../ui/page';
import { isLeftOut, PickOption } from '../ui/pick-option';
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
  ['tbl', 'table'],
  ['rel', 'relation'],
  ['id', 'identifier'],
  ['fsm', 'machine'],
];

export function TraitList(): Child {
  const world = getAppWorld();
  const traits = followTraits(world);
  const counts = followTraitCounts(world);
  const count = (trait: Trait) => counts().get(trait) ?? 0;
  const isEmpty = createEmptyCheck<Trait>();
  const unused = followList(() => traits().filter((trait) => isEmpty(trait, count(trait) === 0)));

  const text = createKeptState('search', '');
  // Each filter narrows the list, so with none picked every trait shows.
  const types = createKeptState<ReadonlySet<TraitType>>('types', new Set());
  const hidesUnused = createKeptState('hides unused', false);

  const getMatches = derive(
    () => [traits(), types(), text().trim(), hidesUnused() && unused()],
    (traits, _types, text, hidden) =>
      traits
        .filter((trait) => {
          if (isLeftOut(types, getTraitType(trait)) || (hidden && hidden.includes(trait)))
            return false;
          return matchesTraitFilter(trait, text);
        })
        .sort(compareTraitNames)
  );

  const TypeOption = (type: TraitType, name: string) => {
    const getCount = () => traits().filter((trait) => getTraitType(trait) === type).length;
    return when(
      () => getCount() > 0 || types().has(type),
      () =>
        PickOption(name, {
          picks: types,
          value: type,
          icon: TraitTypeBadge(type, () => isLeftOut(types, type)),
          count: getCount,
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
            count: () => unused().length,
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
            { trait, quiet: () => unused().includes(trait) },
            RowCount(() => count(trait))
          )
      )
    ),
  ];
}
