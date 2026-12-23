/**
 * Trading an item should update the two owners without scanning the inventory.
 * The cost of destroying a chest should follow how many items it holds.
 *
 * Dimensions: light and cold data, uniform and dynamic traits, one parent that is rewired,
 * headless.
 * Axes tested: links from none to one parent (the field control) and traits from uniform to
 * varied (12 kinds).
 *
 * Items belong to an owner and no value of an item is ever written. At the app size there are 512
 * items and 32 owners. A frame hands 16 items to another owner, uses up 8 items and picks up 8,
 * replaces the oldest of 8 chests along with the 16 items inside it, and adds up what 8 owners
 * hold. The chest is the cascade: destroying it destroys its items.
 *
 * The groups vary two things apart from each other. Items share one set of traits or are spread
 * over 12, and the owner is held by a relation or by a plain field in the table. The field is the
 * control. It is cheap to change but has no list of items, so finding what an owner holds takes a
 * walk over every item.
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, R, Self, system, type Entity, type World } from 'koota';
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

type State = ReturnType<typeof createInventory>;

function spawnItem(
  world: World,
  { kinds, byRelation }: { kinds: 1 | 12; byRelation: boolean },
  slot: number,
  owner: Entity
) {
  const kind = (Math.imul(slot + 1, 0x85ebca6b) >>> 8) % kinds;
  return world.spawn(
    Price({ value: (slot % 64) + 0.5 }),
    Stack({ count: (slot % 8) + 1 }),
    Weight({ value: 1.5 }),
    Durability({ value: 100.5 }),
    categories[kind % 4],
    qualities[Math.floor(kind / 4)],
    byRelation ? OwnedBy(owner) : Owned({ owner })
  );
}

function spawnChest(world: World, layout: { kinds: 1 | 12; byRelation: boolean }) {
  const chest = world.spawn(Owner({ index: -1 }));
  for (let i = 0; i < 16; i++) spawnItem(world, layout, i, chest);
  return chest;
}

// Every part counts its own turns, so it makes the same changes alone as inside a frame.
const trade = system((_, state: State) => {
  const { items, owners, ownerOf, byRelation } = state;
  const base = (state.trades * (COUNT / 32)) & MASK;
  state.trades = (state.trades + 1) & MASK;
  for (let i = 0; i < COUNT / 32; i++) {
    const index = ((base + i) * 2731) & MASK;
    const next = (ownerOf[index] + 5) % OWNERS;
    ownerOf[index] = next;
    if (byRelation) items[index].add(OwnedBy(owners[next]));
    else items[index].set(Owned, { owner: owners[next] });
  }
});

const turnover = system((world, state: State) => {
  const { items, owners, ownerOf } = state;
  const base = (state.turnovers * (COUNT / 64)) & MASK;
  state.turnovers = (state.turnovers + 1) & MASK;
  for (let i = 0; i < COUNT / 64; i++) {
    const index = ((base + i) * 1365) & MASK;
    items[index].destroy();
    ownerOf[index] = (ownerOf[index] + 3) % OWNERS;
    items[index] = spawnItem(world, state, index, owners[ownerOf[index]]);
  }
});

const replaceChests = system((world, state: State) => {
  const { chests, found } = state;
  for (let i = 0; i < COUNT / 512; i++) {
    const chest = chests[state.oldest];
    if (!state.byRelation) {
      state.wanted = chest;
      found.length = 0;
      world.query(R(Owned), Self).each((owned, item) => {
        if (owned.owner === state.wanted) state.found.push(item);
      });
      for (let k = 0; k < found.length; k++) found[k].destroy();
    }
    chest.destroy();
    chests[state.oldest] = spawnChest(world, state);
    state.oldest = (state.oldest + 1) % chests.length;
  }
});

const open = system((world, state: State) => {
  const base = state.openings * (COUNT / 64);
  state.openings = (state.openings + 1) & MASK;
  const addItem = (price: Readonly<{ value: number }>, stack: Readonly<{ count: number }>) => {
    state.total += price.value * stack.count;
  };
  const addOwnItem = (
    price: Readonly<{ value: number }>,
    stack: Readonly<{ count: number }>,
    owned: Readonly<{ owner: number }>
  ) => {
    if (owned.owner === state.wanted) state.total += price.value * stack.count;
  };
  for (let i = 0; i < COUNT / 64; i++) {
    const owner = state.owners[(base + i) % OWNERS];
    if (state.byRelation) {
      world.query(OwnedBy(owner), R(Price), R(Stack)).each(addItem);
    } else {
      state.wanted = owner;
      world.query(R(Price), R(Stack), R(Owned)).each(addOwnItem);
    }
  }
});

const frame = system((world, state: State) => {
  trade(world, state);
  turnover(world, state);
  replaceChests(world, state);
  open(world, state);
});

function createInventory(kinds: 1 | 12, ownership: 'relation' | 'field') {
  const layout = { kinds, byRelation: ownership === 'relation' };
  const world = createWorld();
  const owners = Array.from({ length: OWNERS }, (_, index) => world.spawn(Owner({ index })));
  // Owners and kinds are mixed, so items of one owner are neither neighbors nor alike.
  const ownerOf = Uint16Array.from({ length: COUNT }, (_, i) => {
    return (Math.imul(i + 1, 0x9e3779b1) >>> 8) % OWNERS;
  });
  return {
    world,
    ...layout,
    owners,
    ownerOf,
    items: Array.from({ length: COUNT }, (_, i) => spawnItem(world, layout, i, owners[ownerOf[i]])),
    chests: Array.from({ length: COUNT / 64 }, () => spawnChest(world, layout)),
    trades: 0,
    turnovers: 0,
    oldest: 0,
    openings: 0,
    // Every price is a multiple of a half, so the sum is exact in whatever order it is added.
    total: 0.5,
    wanted: 0,
    found: [] as Entity[],
  };
}

const ownerOfItem = ({ byRelation }: State, item: Entity) =>
  (byRelation ? item.targetFor(OwnedBy)! : item.get(Owned)!.owner) as Entity;

/** What was added up so far, who owns what now and how many items are alive. */
function checksum(state: State) {
  let sum = state.total + state.world.query(Price).length;
  for (const item of state.items) {
    const value = item.get(Price)!.value * item.get(Stack)!.count;
    sum += value * (ownerOfItem(state, item).get(Owner)!.index + 1);
  }
  return sum;
}

function check(state: State) {
  const { world, items, owners, ownerOf, chests } = state;
  for (let i = 0; i < COUNT; i++) {
    assert.equal(ownerOfItem(state, items[i]), owners[ownerOf[i]]);
  }
  assert.equal(world.query(Price).length, COUNT + chests.length * 16);
  return COUNT;
}

for (const kinds of [1, 12] as const) {
  for (const ownership of ['relation', 'field'] as const) {
    const title = `inventory ${COUNT}, ${kinds === 1 ? 'one kind' : '12 kinds'}, owner by ${ownership}`;
    const tags = ownership === 'relation' ? '@relation @cold @dynamic' : '@control';
    group(`${title} @inventory ${tags}`, () => {
      for (const [name, run] of Object.entries({
        frame,
        trade,
        'use and pick up': turnover,
        'replace a chest': replaceChests,
        open,
      })) {
        bench(name, function* () {
          warmWalks();
          warmTraits();
          const state = createInventory(kinds, ownership);
          const { world } = state;
          for (let i = 0; i < 96; i++) frame(world, state);
          // The checksum after 96 frames, which pins the work a frame does
          assert.equal(checksum(state), COUNT === 512 ? 3110240.5 : 1312182727);
          yield { bench: () => run(world, state), snapshot: () => check(state) };
          world.destroy();
        });
      }
    });
  }
}
