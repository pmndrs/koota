import type { Trait } from '@koota/core';
import { readSparseSize } from '../../../storage/memory';
import { countEntities, type StorageBox } from '../../../storage/storage';
import { compareTraitNames, getTraitStorage, getTraitType } from '../../../traits/trait-info';
import {
  followLinkCount,
  followSparseShares,
  followStorageStrip,
  followTraitCounts,
} from '../app-data';
import { getAppWorld } from '../app-world';
import { TraitRow } from '../traits/trait-row';
import { Marks } from '../ui/bar';
import { withSize } from '../ui/format-size';
import { derive, once } from '../ui/refresh';
import { Row, RowCount, RowIcon, RowKey, RowMeta } from '../ui/row';
import { type Child, each, when } from '../ui/view';
import { countRoom, StorageBoxes } from './storage-strip';

/** Each sparse trait with a diagram of the storage that is marked where entities have it. */
export function SparseList(traits: () => Trait[]): Child {
  const strip = followStorageStrip(getAppWorld());
  const getRoom = once(() => countRoom(strip().flat()));
  const getSorted = derive(
    () => [traits()],
    (traits) => [...traits].sort(compareTraitNames)
  );
  return each(
    getSorted,
    (trait) => trait,
    (trait) => SparseRow(trait, strip, getRoom)
  );
}

function SparseRow(trait: Trait, strip: () => StorageBox[][], getRoom: () => number): Child {
  const world = getAppWorld();
  const counts = followTraitCounts(world);
  const count = () => counts().get(trait) ?? 0;

  return [
    TraitRow(
      { trait, bar: StorageBoxes(strip, (box) => BoxMarks(box, getRoom, trait)) },
      when(
        () => getTraitStorage(world, trait) === 'moved to sparse',
        () =>
          RowMeta('moved here', {
            title: 'Koota moved it out of the tables, since it churned',
          })
      ),
      RowCount(count, { title: () => withSize('Kept by entity id', readSparseSize(world, trait)) })
    ),
    getTraitType(trait) === 'rel' && LinkRow(trait, count),
  ];
}

function BoxMarks(box: () => StorageBox, getRoom: () => number, trait: Trait): HTMLElement {
  return Marks(
    followSparseShares(getAppWorld(), box, getRoom, trait),
    () => countEntities(box().tables) / box().capacity
  );
}

/** An entity can be linked to many others by one relation. */
function LinkRow(trait: Trait, count: () => number): Child {
  const links = followLinkCount(getAppWorld(), trait);
  return when(
    () => links() > count(),
    () => Row({}, RowIcon(null, { wide: true }), RowKey('links'), RowCount(links))
  );
}
