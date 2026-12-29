/**
 * Following links from entity to entity should stay close to reading them from a table, even
 * while parts of the map are replaced under the agents that walk on it.
 *
 * Dimensions: light and cold data, uniform and dynamic traits, up to 4 rewired links and one
 * parent that is fixed, headless.
 * Axes tested: links from none to many (the table control).
 *
 * This is a navigation mesh as a game keeps one. Polygons belong to tiles of 16 and link to the
 * polygons beside them, and each link holds what it costs to take and where to cross over. At the
 * app size there are 512 polygons in 32 tiles and 64 agents. A frame replaces one tile, as when
 * something is built there, sends 4 agents to a new goal and moves every agent along its route.
 *
 * An agent keeps the polygons of its route as entities. It checks every frame that they are all
 * still there and searches for another way when one is gone. The search goes on from the nearest
 * polygon it has found, so it hops between entities in no order. What it remembers is in plain
 * arrays by the place of a polygon, which leaves the links as most of its time.
 *
 * The control keeps the links in a table that the world owns, where each polygon knows its rows.
 * It has to unlink the neighbors of a tile itself before the tile goes. Tiles own their polygons
 * by a relation in both.
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, system, type Entity, type World } from 'koota';
import { mulberry32 } from 'math/random';
import { churn } from '../../churn';
import { group } from '../../group';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import { LinkRows, Links, LinksTo, PartOf, Polygon, Position, Route, Tile } from './traits';

const WIDTH = 2 ** Math.ceil(Math.log2(COUNT) / 2);
const TILE_WIDTH = 4;
const TILE_SIZE = TILE_WIDTH ** 2;
const TILES = COUNT / TILE_SIZE;
const AGENTS = COUNT / 8;
const SIDES = 4;
const MAX_COST = 4;
/** How far away a new goal is along each axis. The same for all, so frames do similar work. */
const REACH = 3;
const SPEED = 0.25;

// The map is a grid of places. A place has another polygon after its tile is replaced.
const placeAt = (x: number, z: number) => Math.round(z) * WIDTH + Math.round(x);
const xOf = (place: number) => place % WIDTH;
const zOf = (place: number) => Math.floor(place / WIDTH);
const TILE_OF = Array.from({ length: COUNT }, (_, place) => {
  const [column, row] = [xOf(place), zOf(place)].map((at) => Math.floor(at / TILE_WIDTH));
  return row * (WIDTH / TILE_WIDTH) + column;
});
const PLACES = Array.from({ length: TILES }, () => [] as number[]);
for (let place = 0; place < COUNT; place++) PLACES[TILE_OF[place]].push(place);
const BESIDE = TILE_OF.map((_, place) =>
  [place + 1, place + WIDTH, place - 1, place - WIDTH].filter(
    (other) => other >= 0 && other < COUNT && (xOf(other) === xOf(place) || zOf(other) === zOf(place))
  )
);

type State = ReturnType<typeof createState>;

function link({ world, byRelation }: State, from: Entity, to: Entity) {
  const a = from.get(Polygon)!;
  const b = to.get(Polygon)!;
  const x = (xOf(a.place) + xOf(b.place)) / 2;
  const z = (zOf(a.place) + zOf(b.place)) / 2;
  if (byRelation) {
    from.add(LinksTo(to, { cost: b.cost, x, z }));
  } else {
    const { first, count } = from.get(LinkRows)!;
    const { columns } = world.get(Links)!;
    const row = first + count;
    columns.to[row] = to;
    columns.cost[row] = b.cost;
    columns.x[row] = x;
    columns.z[row] = z;
    from.set(LinkRows, { count: count + 1 });
  }
}

/** Only for the table. A relation drops the links to a polygon that is destroyed by itself. */
function unlink(world: World, from: Entity, to: Entity) {
  const { first, count } = from.get(LinkRows)!;
  const { columns } = world.get(Links)!;
  const last = first + count - 1;
  let row = first;
  while (columns.to[row] !== to) row++;
  columns.to[row] = columns.to[last];
  columns.cost[row] = columns.cost[last];
  columns.x[row] = columns.x[last];
  columns.z[row] = columns.z[last];
  from.set(LinkRows, { count: count - 1 });
}

function removeTile({ world, tiles, polygons, byRelation }: State, index: number) {
  if (!byRelation) {
    for (const place of PLACES[index]) {
      for (const other of BESIDE[place]) {
        if (TILE_OF[other] !== index) unlink(world, polygons[other], polygons[place]);
      }
    }
  }
  tiles[index].destroy();
}

function addTile(state: State, index: number) {
  const { world, tiles, polygons, byRelation, ground } = state;
  const tile = world.spawn(Tile);
  tiles[index] = tile;
  for (const place of PLACES[index]) {
    const cost = 1 + Math.floor(mulberry32.sample(ground) * MAX_COST);
    const polygon = world.spawn(Polygon({ place, cost }), PartOf(tile));
    if (!byRelation) polygon.add(LinkRows({ first: place * SIDES }));
    polygons[place] = polygon;
  }
  for (const place of PLACES[index]) {
    for (const other of BESIDE[place]) {
      // While the map is made, the tile beside this one may not be there yet
      if (polygons[other] === undefined) continue;
      link(state, polygons[place], polygons[other]);
      // Inside the tile, the other one has a turn of its own
      if (TILE_OF[other] !== index) link(state, polygons[other], polygons[place]);
    }
  }
}

const rebuildTiles = system((_, state: State) => {
  for (let i = 0; i < COUNT / 512; i++) {
    // Coprime with every tile count, so all of them have their turn
    const index = (state.rebuilt++ * 13) % TILES;
    removeTile(state, index);
    addTile(state, index);
  }
});

/** Finds the cheapest route. Of two that cost the same, it takes the one with the lower places. */
function search(state: State, start: number, goal: number): Entity[] {
  const { world, polygons, seen, total, previous, waiting } = state;
  const run = ++state.searches;
  const links = world.get(Links)?.columns;

  const reach = (polygon: Entity, from: number, cost: number) => {
    const { place } = polygon.get(Polygon)!;
    if (seen[place] === run && cost >= total[place]) {
      if (cost === total[place] && from < previous[place]) previous[place] = from;
      return;
    }
    seen[place] = run;
    total[place] = cost;
    previous[place] = from;
    waiting[cost % waiting.length].push(place);
  };

  // Costs are small whole numbers, so places wait for their turn in one list per cost
  reach(polygons[start], start, 0);
  for (let cost = 0, isFound = false; !isFound; cost++) {
    const turn = waiting[cost % waiting.length];
    for (const place of turn) {
      // Reached on a cheaper way since
      if (total[place] < cost) continue;
      if (place === goal) {
        isFound = true;
        break;
      }
      const polygon = polygons[place];
      if (links === undefined) {
        for (const next of polygon.targetsFor(LinksTo)) {
          reach(next, place, cost + polygon.get(LinksTo(next))!.cost);
        }
      } else {
        const { first, count } = polygon.get(LinkRows)!;
        for (let row = first; row < first + count; row++) {
          reach(links.to[row], place, cost + links.cost[row]);
        }
      }
    }
    turn.length = 0;
  }
  for (const turn of waiting) turn.length = 0;

  const route = [polygons[goal]];
  for (let place = goal; place !== start;) {
    place = previous[place];
    route.push(polygons[place]);
  }
  return route.reverse();
}

const findRoutes = system((world, state: State) => {
  const { agents, orders } = state;
  for (let i = 0; i < AGENTS / 16; i++) {
    const agent = agents[state.ordered++ % AGENTS];
    const { x, z } = agent.get(Position)!;
    const route = agent.get(Route)!;
    // Off in any of four directions, or back where the map ends
    const away = (from: number, size: number) => {
      const to = from + (mulberry32.sample(orders) < 0.5 ? REACH : -REACH);
      return to >= 0 && to < size ? to : 2 * from - to;
    };
    route.goal = placeAt(away(Math.round(x), WIDTH), away(Math.round(z), COUNT / WIDTH));
    route.polygons.length = 0;
  }
  world.query(Route, Position).each((route, { x, z }) => {
    let isWhole = route.polygons.length > 0;
    for (const polygon of route.polygons) isWhole = isWhole && world.has(polygon);
    if (isWhole) return;
    route.home = placeAt(x, z);
    route.step = 0;
    route.polygons = search(state, route.home, route.goal);
  });
});

const moveAgents = system((world) => {
  const links = world.get(Links)?.columns;
  world.query(Position, Route).each((position, route) => {
    const { polygons, step } = route;
    if (step + 1 === polygons.length) {
      // Walks back and forth until it is sent elsewhere
      polygons.reverse();
      route.step = 0;
      [route.home, route.goal] = [route.goal, route.home];
      return;
    }
    const polygon = polygons[step];
    const next = polygons[step + 1];
    let x: number;
    let z: number;
    if (links === undefined) {
      ({ x, z } = polygon.get(LinksTo(next))!);
    } else {
      let row = polygon.get(LinkRows)!.first;
      while (links.to[row] !== next) row++;
      x = links.x[row];
      z = links.z[row];
    }
    x -= position.x;
    z -= position.z;
    const distance = Math.hypot(x, z);
    const share = distance <= SPEED ? 1 : SPEED / distance;
    position.x += x * share;
    position.z += z * share;
    if (share === 1) route.step++;
  });
});

const frame = system((world, state: State) => {
  rebuildTiles(world, state);
  findRoutes(world, state);
  moveAgents(world);
});

function createState(links: 'relation' | 'table') {
  const world = createWorld();
  const random = mulberry32.create(7);
  churn(world, COUNT, random);
  return {
    world,
    byRelation: links === 'relation',
    tiles: [] as Entity[],
    /** The polygon at each place. */
    polygons: [] as Entity[],
    agents: [] as Entity[],
    ground: mulberry32.create(11),
    orders: mulberry32.create(13),
    rebuilt: 0,
    ordered: 0,
    searches: 0,
    seen: new Int32Array(COUNT),
    total: new Int32Array(COUNT),
    previous: new Int32Array(COUNT),
    waiting: Array.from({ length: MAX_COST + 1 }, () => [] as number[]),
  };
}

function createNavMesh(links: 'relation' | 'table') {
  const state = createState(links);
  const { world, agents } = state;
  if (!state.byRelation) {
    world.add(Links);
    world.get(Links)!.resize(COUNT * SIDES);
  }
  for (let i = 0; i < TILES; i++) addTile(state, i);
  for (let i = 0; i < AGENTS; i++) {
    const place = (i * 2731) % COUNT;
    agents.push(world.spawn(Position({ x: xOf(place), z: zOf(place) }), Route));
    agents[i].get(Route)!.goal = place;
  }
  return state;
}

function checksum({ agents }: State) {
  let sum = 0;
  for (let i = 0; i < AGENTS; i++) {
    const { x, z } = agents[i].get(Position)!;
    sum += (x + z * 2) * ((i % 7) + 1);
  }
  return sum;
}

/** Every polygon must link to all the polygons beside it, and to nothing that is gone. */
function check(state: State) {
  const { world, polygons, byRelation } = state;
  const columns = world.get(Links)?.columns;
  for (let place = 0; place < COUNT; place++) {
    const beside = BESIDE[place].map((other) => polygons[other]);
    const polygon = polygons[place];
    let linked: readonly Entity[];
    if (byRelation) {
      linked = polygon.targetsFor(LinksTo);
    } else {
      const { first, count } = polygon.get(LinkRows)!;
      linked = columns!.to.slice(first, first + count);
    }
    assert.equal(linked.length, beside.length);
    assert.equal(new Set(linked), new Set(beside));
  }
  assert.equal(Number.isFinite(checksum(state)), true);
  return COUNT;
}

for (const links of ['relation', 'table'] as const) {
  const tags = links === 'relation' ? '@relation @graph @dynamic' : '@control';
  group(`nav mesh ${COUNT}, links by ${links} @nav-mesh ${tags}`, () => {
    for (const [name, run] of Object.entries({
      frame,
      'rebuild tiles': rebuildTiles,
      'find routes': findRoutes,
      'move agents': moveAgents,
    })) {
      bench(name, function* () {
        warmWalks();
        warmTraits();
        const state = createNavMesh(links);
        const { world } = state;
        for (let i = 0; i < 96; i++) frame(world, state);
        // Agents take the same routes wherever the links are kept
        assert.equal(checksum(state).toFixed(4), COUNT === 512 ? '7467.8123' : '1427976.1554');
        yield { step: () => run(world, state), snapshot: () => check(state) };
        world.destroy();
      });
    }
  });
}
