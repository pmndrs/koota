/**
 * A level with mixed data layouts should stay fast when permanent flags split it into
 * many small tables, even if the flags never change.
 *
 * Dimensions: light and hot data, varied and steady traits, no links, headless.
 * Axes tested: none on its own. The second group checks the storage Koota picks for flags that
 * never change.
 *
 * Entities belong to 20 permanent archetypes formed from 5 role traits (Health, Damage, Armor,
 * Mana, Loot) and 4 behavior traits (Patrol, Guard, Hazard, Prop). Every entity carries a scalar
 * Position and a strided tuple Transform, 12 of 20 kinds move with Velocity, and 10 of 20 hold an
 * object-valued Mesh (AoS). A frame spawns and destroys one transient Spark (forcing layout
 * rebuilds across all matching archetypes), toggles a rare Highlighted outline tag on a few
 * entities, updates movement, transforms, meshes, and outlines, and inspects a handful of
 * entities by handle and through a query view.
 *
 * The second group adds four permanent spawn-time level tags (CastsShadow, Flammable,
 * BlocksLight, Climbable) that are never removed, exercising the fragmentation heuristic on
 * static orthogonal flags.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, R, system, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import {
  behaviors,
  Highlighted,
  levelFlags,
  Mesh,
  Position,
  roles,
  Spark,
  Transform,
  Velocity,
} from './traits';

const MASK = COUNT - 1;
// The entities outlined at a time
const RARE = COUNT / 64;

type State = ReturnType<typeof createDungeon>;

const updateWorld = system((world, state: State) => {
  const { entities, highlighted } = state;
  const f = state.frames;
  state.frames = (f + 1) & MASK;
  // Unrelated spawn + destroy bumps archetype revision so table walks rebuild runs.
  state.spark.destroy();
  state.spark = world.spawn(Spark({ ttl: 1 }));
  for (let i = 0; i < RARE; i++) {
    const leaving = (((((f - 1) * RARE) & MASK) + i) * 1365) & MASK;
    const entering = ((((f * RARE) & MASK) + i) * 1365) & MASK;
    entities[leaving].remove(Highlighted);
    highlighted[leaving] = 0;
    entities[entering].add(Highlighted);
    highlighted[entering] = 1;
  }
});

const simulate = system((world, state: State) => {
  world.query(Position, R(Velocity)).each((position, velocity) => {
    position.x += velocity.x;
    position.y += velocity.y;
  });
  state.moves++;
  world.query(R(Position), Transform).each((position, transform) => {
    transform.pos.$0 = position.x;
    transform.pos.$1 = position.y;
  });
  world.query(R(Position), Mesh).each((position, mesh) => {
    mesh.px = position.x;
    mesh.py = position.y;
  });
});

const drawOutlines = system((world, state: State) => {
  state.outlineSum = 0;
  world.query(R(Position), Highlighted).each((position) => {
    state.outlineSum += position.x;
  });
});

const inspect = system((_, state: State) => {
  const { entities, hasMesh, meshes } = state;
  let sum = 0;
  const base = (state.frames * (COUNT / 16)) & MASK;
  for (let i = 0; i < COUNT / 16; i++) {
    const index = ((base + i) * 2731) & MASK;
    const entity = entities[index];
    sum += entity.get(Transform)!.pos[0];
    if (hasMesh[index] === 1) sum += meshes.get(entity).px;
    if (entity.has(Highlighted)) sum += 1;
  }
  state.inspectSum = sum;
});

const frame = system((world, state: State) => {
  updateWorld(world, state);
  simulate(world, state);
  drawOutlines(world, state);
  inspect(world, state);
});

function createDungeon(withLevelFlags: boolean) {
  const world = createWorld();
  const entities: Entity[] = [];
  const hasVelocity = new Uint8Array(COUNT);
  const hasMesh = new Uint8Array(COUNT);
  const highlighted = new Uint8Array(COUNT);

  for (let i = 0; i < COUNT; i++) {
    const roleIndex = i % roles.length;
    const behaviorIndex = Math.floor(i / roles.length) % behaviors.length;
    const kind = roleIndex * behaviors.length + behaviorIndex;
    const traits: any[] = [
      Position({ x: i + 0.5, y: 0.25 }),
      Transform({ pos: [i + 0.5, 0.25, 0], scale: 1 }),
      roles[roleIndex],
      behaviors[behaviorIndex],
    ];
    // 12 of 20 kinds move and 10 of 20 carry a rendered AoS mesh.
    if (kind % 5 < 3) {
      traits.push(Velocity({ x: 0.5, y: 0.25 }));
      hasVelocity[i] = 1;
    }
    if ((kind & 1) === 0) {
      traits.push(Mesh({ px: i + 0.5, py: 0.25, visible: true }));
      hasMesh[i] = 1;
    }
    if (withLevelFlags) {
      const mix = (Math.imul(i + 1, 0x9e3779b1) >>> 20) & 15;
      for (let k = 0; k < 4; k++) if ((mix >>> k) & 1) traits.push(levelFlags[k]);
    }
    entities.push(world.spawn(...traits));
  }

  // Seed the previous frame's highlighted entities so each frame swaps an equal count.
  for (let i = 0; i < RARE; i++) {
    const index = ((COUNT - RARE + i) * 1365) & MASK;
    entities[index].add(Highlighted);
    highlighted[index] = 1;
  }

  return {
    world,
    entities,
    hasVelocity,
    hasMesh,
    highlighted,
    meshes: world.query(Mesh),
    spark: world.spawn(Spark({ ttl: 1 })),
    frames: 0,
    moves: 0,
    outlineSum: 0,
    inspectSum: 0,
  };
}

function check(state: State) {
  const { world, entities, hasVelocity, hasMesh, highlighted, meshes, moves } = state;
  drawOutlines(world, state);
  let expectedOutline = 0;
  for (let i = 0; i < COUNT; i++) {
    const entity = entities[i];
    const expectedX = i + 0.5 + (hasVelocity[i] === 1 ? moves * 0.5 : 0);
    const expectedY = 0.25 + (hasVelocity[i] === 1 ? moves * 0.25 : 0);
    const pos = entity.get(Position)!;
    assert.equal(pos.x, expectedX);
    assert.equal(pos.y, expectedY);
    const transform = entity.get(Transform)!;
    assert.equal(transform.pos[0], expectedX);
    assert.equal(transform.pos[1], expectedY);
    if (hasMesh[i] === 1) {
      const mesh = meshes.get(entity);
      assert.equal(mesh.px, expectedX);
      assert.equal(mesh.py, expectedY);
    }
    assert.equal(entity.has(Highlighted), highlighted[i] === 1);
    if (highlighted[i] === 1) expectedOutline += expectedX;
  }
  assert.equal(state.outlineSum, expectedOutline);
  assert.equal(world.query(Highlighted).length, RARE);
  assert.equal(Number.isFinite(state.inspectSum), true);
  return COUNT;
}

function benchDungeon(name: string, run: typeof frame, withLevelFlags: boolean) {
  bench(name, function* () {
    warmWalks();
    warmTraits();
    const state = createDungeon(withLevelFlags);
    const { world } = state;
    for (let i = 0; i < 96; i++) frame(world, state);
    yield { bench: () => run(world, state), snapshot: () => check(state) };
    world.destroy();
  });
}

group(`dungeon ${COUNT} @dungeon @multi-archetype`, () => {
  benchDungeon('frame', frame, false);
  benchDungeon('move and sync (SoA + tuple + AoS)', simulate, false);
  benchDungeon('outlines (rare flag)', drawOutlines, false);
  benchDungeon('inspect (mixed storage)', inspect, false);
});

group(`dungeon ${COUNT}, static level flags @dungeon @fragmented`, () => {
  benchDungeon('frame', frame, true);
});
