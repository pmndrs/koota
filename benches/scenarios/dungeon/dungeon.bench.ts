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
import { createWorld, R, trait, type Cursor, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import { behaviors, Mesh, Position, roles, Spark, Transform, Velocity } from './traits';

const MASK = COUNT - 1;

type Vec2 = { x: number; y: number };
type MeshObject = { px: number; py: number; visible: boolean };

function createDungeon(withLevelFlags: boolean) {
  const Highlighted = trait();
  const levelFlags = withLevelFlags ? [trait(), trait(), trait(), trait()] : [];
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
  const rareCount = Math.max(1, COUNT / 64);
  for (let i = 0; i < rareCount; i++) {
    const index = ((COUNT - rareCount + i) * 1365) & MASK;
    entities[index].add(Highlighted);
    highlighted[index] = 1;
  }

  let spark = world.spawn(Spark({ ttl: 1 }));
  let frames = 0;
  let moves = 0;
  let synced = 0;
  let lastOutlineSum = 0;
  let lastInspectSum = 0;

  function move(position: Vec2, velocity: Readonly<Vec2>) {
    position.x += velocity.x;
    position.y += velocity.y;
  }

  function syncTransform(position: Readonly<Vec2>, transform: Cursor<typeof Transform>) {
    transform.pos.$0 = position.x;
    transform.pos.$1 = position.y;
  }

  function syncMesh(position: Readonly<Vec2>, mesh: MeshObject) {
    mesh.px = position.x;
    mesh.py = position.y;
  }

  function collectOutline(position: Readonly<Vec2>) {
    lastOutlineSum += position.x;
  }

  const updateWorld = () => {
    const f = frames;
    frames = (frames + 1) & MASK;
    // Unrelated spawn + destroy bumps archetype revision so table walks rebuild runs.
    spark.destroy();
    spark = world.spawn(Spark({ ttl: 1 }));
    for (let i = 0; i < rareCount; i++) {
      const leaving = (((((f - 1) * rareCount) & MASK) + i) * 1365) & MASK;
      const entering = ((((f * rareCount) & MASK) + i) * 1365) & MASK;
      entities[leaving].remove(Highlighted);
      highlighted[leaving] = 0;
      entities[entering].add(Highlighted);
      highlighted[entering] = 1;
    }
  };

  const simulate = () => {
    world.query(Position, R(Velocity)).each(move);
    moves++;
    world.query(R(Position), Transform).each(syncTransform);
    world.query(R(Position), Mesh).each(syncMesh);
    synced++;
  };

  const drawOutlines = () => {
    lastOutlineSum = 0;
    world.query(R(Position), Highlighted).each(collectOutline);
  };

  const meshes = world.query(Mesh);
  const inspectCount = COUNT / 16;
  const inspect = () => {
    let sum = 0;
    const base = (frames * inspectCount) & MASK;
    for (let i = 0; i < inspectCount; i++) {
      const index = ((base + i) * 2731) & MASK;
      const entity = entities[index];
      sum += entity.get(Transform)!.pos[0];
      if (hasMesh[index] === 1) sum += meshes.get(entity).px;
      if (entity.has(Highlighted)) sum += 1;
    }
    lastInspectSum = sum;
  };

  const frame = () => {
    updateWorld();
    simulate();
    drawOutlines();
    inspect();
  };

  const check = () => {
    drawOutlines();
    let expectedOutline = 0;
    for (let i = 0; i < COUNT; i++) {
      const entity = entities[i];
      const expectedX = i + 0.5 + (hasVelocity[i] === 1 ? moves * 0.5 : 0);
      const expectedY = 0.25 + (hasVelocity[i] === 1 ? moves * 0.25 : 0);
      const pos = entity.get(Position)!;
      assert.equal(pos.x, expectedX);
      assert.equal(pos.y, expectedY);
      if (synced > 0) {
        const transform = entity.get(Transform)!;
        assert.equal(transform.pos[0], expectedX);
        assert.equal(transform.pos[1], expectedY);
        if (hasMesh[i] === 1) {
          const mesh = meshes.get(entity);
          assert.equal(mesh.px, expectedX);
          assert.equal(mesh.py, expectedY);
        }
      }
      assert.equal(entity.has(Highlighted), highlighted[i] === 1);
      if (highlighted[i] === 1) expectedOutline += expectedX;
    }
    assert.equal(lastOutlineSum, expectedOutline);
    assert.equal(world.query(Highlighted).length, rareCount);
    assert.equal(Number.isFinite(lastInspectSum), true);
    return COUNT;
  };

  return { world, frame, simulate, drawOutlines, inspect, check };
}

group(`dungeon ${COUNT} @dungeon @multi-archetype`, () => {
  for (const [name, part] of [
    ['frame', 'frame'],
    ['move and sync (SoA + tuple + AoS)', 'simulate'],
    ['outlines (rare flag)', 'drawOutlines'],
    ['inspect (mixed storage)', 'inspect'],
  ] as const) {
    bench(name, function* () {
      warmWalks();
      warmTraits();
      const level = createDungeon(false);
      for (let i = 0; i < 96; i++) level.frame();
      yield { bench: level[part], snapshot: level.check };
      level.world.destroy();
    });
  }
});

group(`dungeon ${COUNT}, static level flags @dungeon @fragmented`, () => {
  bench('frame', function* () {
    warmWalks();
    warmTraits();
    const level = createDungeon(true);
    for (let i = 0; i < 96; i++) level.frame();
    yield { bench: level.frame, snapshot: level.check };
    level.world.destroy();
  });
});
