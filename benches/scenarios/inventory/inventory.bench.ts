/**
 * Items that change owner, get used up and go down with their chest.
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

function createInventory(kinds: 1 | 12, ownership: 'relation' | 'field') {
  const byRelation = ownership === 'relation';
  const world = createWorld();

  const spawnItem = (slot: number, owner: Entity) => {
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
  };
  const spawnChest = () => {
    const chest = world.spawn(Owner({ index: -1 }));
    for (let i = 0; i < 16; i++) spawnItem(i, chest);
    return chest;
  };

  const owners = Array.from({ length: OWNERS }, (_, index) => world.spawn(Owner({ index })));
  // Owners and kinds are mixed, so items of one owner are neither neighbors nor alike.
  const ownerOf = Uint16Array.from({ length: COUNT }, (_, i) => {
    return (Math.imul(i + 1, 0x9e3779b1) >>> 8) % OWNERS;
  });
  const items = Array.from({ length: COUNT }, (_, i) => spawnItem(i, owners[ownerOf[i]]));
  const chests = Array.from({ length: COUNT / 64 }, spawnChest);

  // Every part counts its own turns, so it makes the same changes alone as inside a frame.
  let trades = 0;
  const trade = () => {
    const base = (trades * (COUNT / 32)) & MASK;
    trades = (trades + 1) & MASK;
    for (let i = 0; i < COUNT / 32; i++) {
      const index = ((base + i) * 2731) & MASK;
      const next = (ownerOf[index] + 5) % OWNERS;
      ownerOf[index] = next;
      if (byRelation) items[index].add(OwnedBy(owners[next]));
      else items[index].set(Owned, { owner: owners[next] });
    }
  };

  let turnovers = 0;
  const turnover = () => {
    const base = (turnovers * (COUNT / 64)) & MASK;
    turnovers = (turnovers + 1) & MASK;
    for (let i = 0; i < COUNT / 64; i++) {
      const index = ((base + i) * 1365) & MASK;
      items[index].destroy();
      ownerOf[index] = (ownerOf[index] + 3) % OWNERS;
      items[index] = spawnItem(index, owners[ownerOf[index]]);
    }
  };

  const wanted = { owner: 0 };
  const found: Entity[] = [];
  function findItem(owned: Readonly<{ owner: number }>, item: Entity) {
    if (owned.owner === wanted.owner) found.push(item);
  }
  let oldest = 0;
  const replaceChests = () => {
    for (let i = 0; i < COUNT / 512; i++) {
      const chest = chests[oldest];
      if (!byRelation) {
        wanted.owner = chest;
        found.length = 0;
        world.query(R(Owned), Self).each(findItem);
        for (let k = 0; k < found.length; k++) found[k].destroy();
      }
      chest.destroy();
      chests[oldest] = spawnChest();
      oldest = (oldest + 1) % chests.length;
    }
  };

  // Every price is a multiple of a half, so the sum is exact in whatever order it is added.
  const total = { value: 0.5 };
  function addItem(price: Readonly<{ value: number }>, stack: Readonly<{ count: number }>) {
    total.value += price.value * stack.count;
  }
  function addOwnItem(
    price: Readonly<{ value: number }>,
    stack: Readonly<{ count: number }>,
    owned: Readonly<{ owner: number }>
  ) {
    if (owned.owner === wanted.owner) total.value += price.value * stack.count;
  }
  let openings = 0;
  const open = () => {
    const base = openings * (COUNT / 64);
    openings = (openings + 1) & MASK;
    for (let i = 0; i < COUNT / 64; i++) {
      const owner = owners[(base + i) % OWNERS];
      if (byRelation) {
        world.query(OwnedBy(owner), R(Price), R(Stack)).each(addItem);
      } else {
        wanted.owner = owner;
        world.query(R(Price), R(Stack), R(Owned)).each(addOwnItem);
      }
    }
  };

  const frame = () => {
    trade();
    turnover();
    replaceChests();
    open();
  };

  const ownerOfItem = (item: Entity) =>
    (byRelation ? item.targetFor(OwnedBy)! : item.get(Owned)!.owner) as Entity;

  /** What was added up so far, who owns what now and how many items are alive. */
  const checksum = () => {
    let sum = total.value + world.query(Price).length;
    for (const item of items) {
      const value = item.get(Price)!.value * item.get(Stack)!.count;
      sum += value * (ownerOfItem(item).get(Owner)!.index + 1);
    }
    return sum;
  };

  const check = () => {
    for (let i = 0; i < COUNT; i++) assert.equal(ownerOfItem(items[i]), owners[ownerOf[i]]);
    assert.equal(world.query(Price).length, COUNT + chests.length * 16);
    return COUNT;
  };

  return { world, frame, trade, turnover, replaceChests, open, checksum, check };
}

for (const kinds of [1, 12] as const) {
  for (const ownership of ['relation', 'field'] as const) {
    const title = `inventory ${COUNT}, ${kinds === 1 ? 'one kind' : '12 kinds'}, owner by ${ownership}`;
    const tags = ownership === 'relation' ? '@relation @cold @dynamic' : '@control';
    group(`${title} @inventory ${tags}`, () => {
      for (const [name, part] of [
        ['frame', 'frame'],
        ['trade', 'trade'],
        ['use and pick up', 'turnover'],
        ['replace a chest', 'replaceChests'],
        ['open', 'open'],
      ] as const) {
        bench(name, function* () {
          warmWalks();
          warmTraits();
          const inventory = createInventory(kinds, ownership);
          for (let i = 0; i < 96; i++) inventory.frame();
          // The checksum that benches/native reaches after the same 96 frames
          assert.equal(inventory.checksum(), COUNT === 512 ? 3110240.5 : 1312182727);
          yield { bench: inventory[part], snapshot: inventory.check };
          inventory.world.destroy();
        });
      }
    });
  }
}
