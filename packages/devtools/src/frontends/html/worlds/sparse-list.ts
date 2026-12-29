import type { Trait } from '@koota/core';
import { readArchetypes } from '../../../archetypes/archetypes';
import { readSparseSize } from '../../../storage/memory';
import { hasManyTargets } from '../../../relations/targets';
import { countEntities } from '../../../storage/storage';
import { compareTraitNames, getTraitStorage } from '../../../traits/trait-info';
import { followLinkCount, followTraitCounts } from '../app-data';
import { getAppWorld } from '../app-world';
import { TraitRow } from '../traits/trait-row';
import { Bar } from '../ui/bar';
import { formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { derive, once } from '../ui/refresh';
import { Row, RowCount, RowIcon, RowKey, RowMeta, RowMeter } from '../ui/row';
import { type Child, each, when } from '../ui/view';

/** Each sparse trait with how many of the entities have it. */
export function SparseList(traits: () => Trait[]): Child {
  const world = getAppWorld();
  const getTotal = once(() => countEntities(readArchetypes(world)));
  const getSorted = derive(
    () => [traits()],
    (traits) => [...traits].sort(compareTraitNames)
  );
  return each(
    getSorted,
    (trait) => trait,
    (trait) => SparseRow(trait, getTotal)
  );
}

function SparseRow(trait: Trait, getTotal: () => number): Child {
  const world = getAppWorld();
  const counts = followTraitCounts(world);
  const count = () => counts().get(trait) ?? 0;
  const describe = () =>
    withSize(
      `${formatCount(count())} of ${formatCount(getTotal())} entities`,
      readSparseSize(world, trait)
    );

  return [
    TraitRow(
      { trait, quiet: () => count() === 0 },
      when(
        () => getTraitStorage(world, trait) === 'moved to sparse',
        () =>
          RowMeta('moved here', {
            title: 'Koota moved it out of the tables, since it churned',
          })
      ),
      RowMeter({
        bar: Bar({ used: count, capacity: getTotal, isSparse: true }),
        count,
        most: getTotal,
        title: describe,
      })
    ),
    hasManyTargets(trait) && LinkRow(trait, count),
  ];
}

/** An entity can be linked to many others by one relation. */
function LinkRow(trait: Trait, count: () => number): Child {
  const links = followLinkCount(getAppWorld(), trait);
  return when(
    () => links() > count(),
    () => Row({}, RowIcon(null, { wide: true }), RowKey('links'), RowCount(links))
  );
}
