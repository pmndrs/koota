// @ts-nocheck
/**
 * Where every entity is. An entity's row is the one record of what it holds, so has, get, set and
 * matching all start from the two numbers kept here for its id. Archetype id 0 is nowhere.
 */
export const ID = 0xffffff;

export const space = {
  /** Archetype id and row, by entity id. */
  at: new Int32Array(2048),
  generations: new Uint8Array(1024),
  /** The world that leased each page of 1024 ids. */
  owners: [],
  freePages: [],
  archetypes: [null],
  freeArchetypes: [],
  /** Moves with every read of a tracking query. Stamps hold the value they were written at. */
  clock: 1,
  /** Moves when a trait changes how it is kept, which the compiled changes depend on. */
  layout: 0,
};

export function allocate(world) {
  let id = world.freeIds.pop();
  if (id === undefined) {
    if ((world.nextId & 1023) === 0) leasePage(world);
    id = world.nextId++;
  }
  return (space.generations[id] << 24) | id;
}

function leasePage(world) {
  const page = space.freePages.pop() ?? space.owners.length;
  if (page === 16383) throw new Error('Koota: All 16383 entity pages are in use.');
  space.owners[page] = world;
  world.pages.push(page);
  world.nextId = page << 10;
  const needed = (page + 1) << 10;
  if (needed > space.generations.length) {
    const at = new Int32Array(needed * 4);
    const generations = new Uint8Array(needed * 2);
    at.set(space.at);
    generations.set(space.generations);
    space.at = at;
    space.generations = generations;
  }
}

export function release(world, entity) {
  const id = entity & ID;
  space.generations[id]++;
  world.freeIds.push(id);
}

export const isAlive = (entity) =>
  space.at[(entity & ID) << 1] !== 0 && space.generations[entity & ID] === entity >>> 24;

/** Pads with undefined, since a gap would turn the list into a hash table. */
export function put(list, index, value) {
  while (list.length < index) list.push(undefined);
  list[index] = value;
  return value;
}
