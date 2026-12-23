/**
 * With fixed ownership, looking up an owner and listing its items by relation should
 * cost about the same at one kind and at 12. The field control scans every item.
 *
 * Dimensions: light and cold data, uniform and steady traits, one parent that is fixed,
 * headless.
 * Axes tested: links from none to one parent (the field control) and traits from uniform to
 * varied (12 kinds).
 *
 * Items belong to an owner. At the app size there are 512 items and 32 owners. A frame looks up
 * the owner of 128 items and reads a value from both, lists the items of 4 owners and reads each
 * of them and writes the durability of 2 items. Each item keeps its owner for life.
 *
 * The groups vary two things apart from each other. Items share one set of traits or are spread
 * over 12, and the owner is held by a relation or by a plain field in the table. The field is the
 * control. It has no list of items, so listing what an owner holds takes a walk over every item.
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, R, Self, system, type Entity } from 'koota';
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

type State = ReturnType<typeof createOwnership>;

const ownerOfItem = (item: Entity, byRelation: boolean) =>
  (byRelation ? item.targetFor(OwnedBy)! : item.get(Owned)!.owner) as Entity;

const edit = system((_, state: State) => {
  const f = state.edits;
  state.edits = (f + 1) & MASK;
  for (let i = 0; i < COUNT / 256; i++) {
    const index = ((((f * (COUNT / 256)) & MASK) + i) * 1365) & MASK;
    state.items[index].set(Durability, { value: (f % 64) + 0.5 });
  }
});

const lookUpOwners = system((_, state: State) => {
  const { items, byRelation } = state;
  const base = (state.lookups * (COUNT / 4)) & MASK;
  state.lookups = (state.lookups + 1) & MASK;
  let sum = 0;
  for (let i = 0; i < COUNT / 4; i++) {
    const item = items[((base + i) * 2731) & MASK];
    sum += item.get(Price)!.value * ownerOfItem(item, byRelation).get(Owner)!.discount;
  }
  state.total += sum;
});

const listItems = system((world, state: State) => {
  const base = state.listings * (COUNT / 128);
  state.listings = (state.listings + 1) & MASK;
  const addItem = (item: Entity) => {
    state.total += item.get(Price)!.value;
  };
  const addOwnItem = (owned: Readonly<{ owner: number }>, item: Entity) => {
    if (owned.owner === state.wanted) state.total += item.get(Price)!.value;
  };
  for (let i = 0; i < COUNT / 128; i++) {
    const owner = state.owners[(base + i) % OWNERS];
    if (state.byRelation) {
      world.query(OwnedBy(owner)).forEach(addItem);
    } else {
      state.wanted = owner;
      world.query(R(Owned), Self).each(addOwnItem);
    }
  }
});

const frame = system((world, state: State) => {
  edit(world, state);
  lookUpOwners(world, state);
  listItems(world, state);
});

// Owners and kinds are mixed, so items of one owner are neither neighbors nor alike.
const ownerAt = (owners: Entity[], i: number) =>
  owners[(Math.imul(i + 1, 0x9e3779b1) >>> 8) % OWNERS];

function createOwnership(kinds: 1 | 12, ownership: 'relation' | 'field') {
  const byRelation = ownership === 'relation';
  const world = createWorld();
  const owners = Array.from({ length: OWNERS }, (_, index) =>
    world.spawn(Owner({ index, discount: 1 - (index % 4) * 0.125 }))
  );
  const items = Array.from({ length: COUNT }, (_, i) => {
    const kind = (Math.imul(i + 1, 0x85ebca6b) >>> 8) % kinds;
    const owner = ownerAt(owners, i);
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
  return {
    world,
    owners,
    items,
    byRelation,
    edits: 0,
    lookups: 0,
    listings: 0,
    // Every value is a multiple of a sixteenth, so the sum is exact in whatever order it is added.
    total: 0.5,
    wanted: 0,
  };
}

/** What was added up so far, who owns each item and its durability. */
function checksum({ items, byRelation, total }: State) {
  let sum = total;
  for (const item of items) {
    sum += item.get(Price)!.value * (ownerOfItem(item, byRelation).get(Owner)!.index + 1);
    sum += item.get(Durability)!.value;
  }
  return sum;
}

function check({ items, owners, byRelation }: State) {
  for (let i = 0; i < COUNT; i++) {
    assert.equal(ownerOfItem(items[i], byRelation), ownerAt(owners, i));
  }
  return COUNT;
}

for (const kinds of [1, 12] as const) {
  for (const ownership of ['relation', 'field'] as const) {
    const title = `ownership ${COUNT}, ${kinds === 1 ? 'one kind' : '12 kinds'}, owner by ${ownership}`;
    const tags = ownership === 'relation' ? '@relation @cold @steady' : '@control';
    group(`${title} @ownership ${tags}`, () => {
      for (const [name, run] of Object.entries({
        frame,
        'owner of an item': lookUpOwners,
        'items of an owner': listItems,
      })) {
        bench(name, function* () {
          warmWalks();
          warmTraits();
          const state = createOwnership(kinds, ownership);
          const { world } = state;
          for (let i = 0; i < 96; i++) frame(world, state);
          // The checksum after 96 frames, which pins the work a frame does
          assert.equal(checksum(state), COUNT === 512 ? 820202.5 : 286641376.5);
          yield { bench: () => run(world, state), snapshot: () => check(state) };
          world.destroy();
        });
      }
    });
  }
}
