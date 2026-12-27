import type { Trait } from '@koota/core';
import { readSparseSize } from '../../../storage/memory';
import { countEntities, hasManyTargets, type StorageBox } from '../../../storage/storage';
import { compareTraitNames, getTraitStorage } from '../../../traits/trait-info';
import {
  followLinkCount,
  followList,
  followSparseHolders,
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

type ReadHolders = ReturnType<typeof followSparseHolders>;

/** Each sparse trait with a diagram of the storage that is marked where entities have it. */
export function SparseList(traits: () => Trait[]): Child {
  const world = getAppWorld();
  const strip = followStorageStrip(world);
  const getRoom = once(() => countRoom(strip().flat()));
  /** What each box holds, which all of the traits share. */
  const boxes = new WeakMap<StorageBox, ReadHolders>();
  const readShares = (box: StorageBox, trait: Trait): number[] => {
    let readHolders = boxes.get(box);
    if (!readHolders) {
      const getWidth = () => countEntities(box.tables) / getRoom();
      boxes.set(box, (readHolders = followSparseHolders(world, box.tables, getWidth)));
    }
    return readHolders().find(([held]) => held === trait)?.[1].shares ?? [];
  };
  const getSorted = derive(
    () => [traits()],
    (traits) => [...traits].sort(compareTraitNames)
  );
  return each(
    getSorted,
    (trait) => trait,
    (trait) => SparseRow(trait, strip, (box) => readShares(box, trait))
  );
}

function SparseRow(
  trait: Trait,
  strip: () => StorageBox[][],
  readShares: (box: StorageBox) => number[]
): Child {
  const world = getAppWorld();
  const counts = followTraitCounts(world);
  const count = () => counts().get(trait) ?? 0;

  return [
    TraitRow(
      { trait, bar: StorageBoxes(strip, (box) => BoxMarks(box, readShares)) },
      when(
        () => getTraitStorage(world, trait) === 'moved to sparse',
        () =>
          RowMeta('moved here', {
            title: 'Koota moved it out of the tables, since it churned',
          })
      ),
      RowCount(count, { title: () => withSize('Kept by entity id', readSparseSize(world, trait)) })
    ),
    hasManyTargets(trait) && LinkRow(trait, count),
  ];
}

function BoxMarks(box: () => StorageBox, readShares: (box: StorageBox) => number[]): HTMLElement {
  return Marks(
    followList(() => readShares(box())),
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
