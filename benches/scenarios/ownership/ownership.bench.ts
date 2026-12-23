/**
 * Items and owners that are looked up from each other, as an interface or an event handler does.
 *
 * Dimensions: light and cold data, uniform and steady traits, one parent that is fixed,
 * headless.
 * Axes tested: links from none to one parent (the field control) and traits from uniform to
 * varied (12 kinds).
 *
 * Items belong to an owner. At the app size there are 512 items and 32 owners. A frame looks up
 * the owner of 128 items and reads a value from both, lists the items of 4 owners and reads each
 * of them, writes the durability of 2 items and hands 1 item to another owner.
 *
 * The groups vary two things apart from each other. Items share one set of traits or are spread
 * over 12, and the owner is held by a relation or by a plain field in the table. The field is the
 * control. It has no list of items, so listing what an owner holds takes a walk over every item.
 *
 * The same workload is written for Flecs and Bevy in benches/native. All of them must reach the
 * same checksum, so a change to the work here has to be made there too.
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, R, Self, type Entity } from 'koota';
import { group } from '../../group';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import {
  categories,
  Durability,
  OwnedBy,
  Owned,
  Owner,
  Price,
  qualities,
  Stack,
  Weight,
} from './traits';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;
const OWNERS = COUNT / 16;

function createOwnership(kinds: 1 | 12, ownership: 'relation' | 'field') {
  const byRelation = ownership === 'relation';
  const world = createWorld();
  const owners = Array.from({ length: OWNERS }, (_, index) =>
    world.spawn(Owner({ index, discount: 1 - (index % 4) * 0.125 }))
  );
  // Owners and kinds are mixed, so items of one owner are neither neighbors nor alike.
  const ownerOf = Uint16Array.from({ length: COUNT }, (_, i) => {
    return (Math.imul(i + 1, 0x9e3779b1) >>> 8) % OWNERS;
  });
  const items = Array.from({ length: COUNT }, (_, i) => {
    const kind = (Math.imul(i + 1, 0x85ebca6b) >>> 8) % kinds;
    const owner = owners[ownerOf[i]];
    return world.spawn(
      Price({ value: (i % 64) + 0.5 }),
      Stack({ count: (i % 8) + 1 }),
      Weight({ value: 1.5 }),
      Durability({ value: 100.5 }),
      categories[kind % 4],
      qualities[Math.floor(kind / 4)],
      byRelation ? OwnedBy(owner) : Owned({ owner })
    );
  });

  let edits = 0;
  const edit = () => {
    const f = edits;
    edits = (edits + 1) & MASK;
    for (let i = 0; i < COUNT / 512; i++) {
      const index = ((((f * (COUNT / 512)) & MASK) + i) * 3277) & MASK;
      const next = (ownerOf[index] + 5) % OWNERS;
      ownerOf[index] = next;
      if (byRelation) items[index].add(OwnedBy(owners[next]));
      else items[index].set(Owned, { owner: owners[next] });
    }
    for (let i = 0; i < COUNT / 256; i++) {
      const index = ((((f * (COUNT / 256)) & MASK) + i) * 1365) & MASK;
      items[index].set(Durability, { value: (f % 64) + 0.5 });
    }
  };

  const ownerOfItem = (item: Entity) =>
    (byRelation ? item.targetFor(OwnedBy)! : item.get(Owned)!.owner) as Entity;

  // Every value is a multiple of a sixteenth, so the sum is exact in whatever order it is added.
  const total = { value: 0.5 };
  let lookups = 0;
  const lookUpOwners = () => {
    const base = (lookups * (COUNT / 4)) & MASK;
    lookups = (lookups + 1) & MASK;
    let sum = 0;
    for (let i = 0; i < COUNT / 4; i++) {
      const item = items[((base + i) * 2731) & MASK];
      sum += item.get(Price)!.value * ownerOfItem(item).get(Owner)!.discount;
    }
    total.value += sum;
  };

  const wanted = { owner: 0 };
  function addItem(item: Entity) {
    total.value += item.get(Price)!.value;
  }
  function addOwnItem(owned: Readonly<{ owner: number }>, item: Entity) {
    if (owned.owner === wanted.owner) total.value += item.get(Price)!.value;
  }
  let listings = 0;
  const listItems = () => {
    const base = listings * (COUNT / 128);
    listings = (listings + 1) & MASK;
    for (let i = 0; i < COUNT / 128; i++) {
      const owner = owners[(base + i) % OWNERS];
      if (byRelation) {
        world.query(OwnedBy(owner)).forEach(addItem);
      } else {
        wanted.owner = owner;
        world.query(R(Owned), Self).each(addOwnItem);
      }
    }
  };

  const frame = () => {
    edit();
    lookUpOwners();
    listItems();
  };

  /** What was added up so far, who owns what now and the durability of every item. */
  const checksum = () => {
    let sum = total.value;
    for (const item of items) {
      sum += item.get(Price)!.value * (ownerOfItem(item).get(Owner)!.index + 1);
      sum += item.get(Durability)!.value;
    }
    return sum;
  };

  const check = () => {
    for (let i = 0; i < COUNT; i++) assert.equal(ownerOfItem(items[i]), owners[ownerOf[i]]);
    return COUNT;
  };

  return { world, frame, lookUpOwners, listItems, checksum, check };
}

for (const kinds of [1, 12] as const) {
  for (const ownership of ['relation', 'field'] as const) {
    const title = `ownership ${COUNT}, ${kinds === 1 ? 'one kind' : '12 kinds'}, owner by ${ownership}`;
    const tags = ownership === 'relation' ? '@relation @cold @steady' : '@control';
    group(`${title} @ownership ${tags}`, () => {
      for (const [name, part] of [
        ['frame', 'frame'],
        ['owner of an item', 'lookUpOwners'],
        ['items of an owner', 'listItems'],
      ] as const) {
        bench(name, function* () {
          warmWalks();
          warmTraits();
          const items = createOwnership(kinds, ownership);
          for (let i = 0; i < 96; i++) items.frame();
          // The checksum that benches/native reaches after the same 96 frames
          assert.equal(items.checksum(), COUNT === 512 ? 820379.1875 : 286574598.5625);
          yield { bench: items[part], snapshot: items.check };
          items.world.destroy();
        });
      }
    });
  }
}
