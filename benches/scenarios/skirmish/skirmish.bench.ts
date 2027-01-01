/**
 * Movement and targeting should stay fast while enemies, bullets and explosions
 * come and go in the same frame.
 *
 * Dimensions: heavy and hot data, varied and dynamic traits, one target that is rewired,
 * headless.
 * Axes tested: none on its own. It shows that a change reached an app of this shape and not
 * which axis did it.
 *
 * This is the Revade example with its enemy cap raised. Enemies chase a player and avoid each
 * other while players shoot them. A frame fires 1 bullet for every 128 entities the world is
 * sized for. Half of the bullets kill an enemy, which leaves an explosion and is replaced, and
 * the rest expire. Players flash a shield now and then.
 *
 * An enemy holds 19 fields in five traits. Enemies, bullets, explosions and players share only
 * their transform, so every walk covers another part of the world while it changes underneath.
 *
 * Space is not searched here. The neighbors of an enemy and the mark of a bullet are given, and
 * are still read by entity as the example reads what its search finds.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Global, R, Self, system, type Entity, type World } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import {
  AutoRotate,
  Avoidance,
  Bullet,
  Explosion,
  FiredBy,
  Gun,
  IsDying,
  IsEnemy,
  IsPlayer,
  IsShieldVisible,
  Movement,
  Shield,
  Targeting,
  Time,
  Transform,
} from './traits';

type State = ReturnType<typeof createSkirmish>;

function spawnEnemy(world: World, players: Entity[], slot: number) {
  const enemy = world.spawn(
    IsEnemy,
    Avoidance,
    AutoRotate,
    Movement({ thrust: 0.5, damping: 0.98, maxSpeed: 5 + (slot % 5) }),
    Transform({ position: [(slot % 100) - 50, ((slot * 7) % 100) - 50, 0] })
  );
  enemy.add(Targeting(players[slot % players.length]));
  return enemy;
}

const refillEnemies = system((world, state: State) => {
  const { players, enemies, slotOf } = state;
  for (const slot of state.killed) {
    slotOf.delete(enemies[slot]);
    enemies[slot] = spawnEnemy(world, players, slot);
    slotOf.set(enemies[slot], slot);
  }
  state.killed = [];
});

const chase = system((world) => {
  world
    .query(IsEnemy, R(Transform, Global(Time)), Movement, Targeting('*'))
    .each(({ position }, { delta }, { velocity, damping, thrust }, target) => {
      const [x, y] = target.get(Transform)!.position;
      const dx = x - position.$0;
      const dy = y - position.$1;
      const reach = (thrust * delta * 60) / (Math.sqrt(dx * dx + dy * dy) + 1);
      velocity.$0 = velocity.$0 * damping + dx * reach;
      velocity.$1 = velocity.$1 * damping + dy * reach;
    });
});

const avoid = system((world, state: State) => {
  world
    .query(R(Avoidance, Transform, Global(Time)), Movement, Self)
    .each(({ range }, { position }, { delta }, { velocity }, enemy) => {
      const slot = state.slotOf.get(enemy)!;
      let x = 0;
      let y = 0;
      for (let i = 1; i <= 3; i++) {
        const neighbor = state.enemies[(slot + i) & (state.enemies.length - 1)];
        if (!neighbor.has(Avoidance)) continue;
        const other = neighbor.get(Transform)!.position;
        x += other[0] - position.$0;
        y += other[1] - position.$1;
      }
      const push = (range * delta * 60) / (Math.sqrt(x * x + y * y) + 1);
      velocity.$0 -= x * push;
      velocity.$1 -= y * push;
    });
});

const fire = system((world, state: State) => {
  // The shots follow the order of the players, which a front end must not change
  for (const player of state.players) {
    const { cooldown } = player.get(Gun)!;
    player.set(Gun, { cooldown: cooldown === 0 ? 1 : 0 });
    if (cooldown !== 0) continue;
    const shot = state.shots++;
    const { position, quaternion } = player.get(Transform)!;
    const mark = shot & 1 ? -1 : (shot >> 1) & (state.enemies.length - 1);
    const bullet = world.spawn(Transform({ position, quaternion }), Bullet({ mark }));
    bullet.add(FiredBy(player));
  }
});

const move = system((world) => {
  world
    .query(Transform, Movement, R(Global(Time)))
    .each(({ position }, { velocity, force, maxSpeed }, { delta }) => {
      const x = velocity.$0;
      const y = velocity.$1;
      const speed = Math.sqrt(x * x + y * y);
      const scale = speed > maxSpeed ? maxSpeed / speed : 1;
      velocity.$0 = x * scale + force.$0;
      velocity.$1 = y * scale + force.$1;
      force.$0 *= 0.95;
      force.$1 *= 0.95;
      position.$0 += velocity.$0 * delta;
      position.$1 += velocity.$1 * delta;
    });
  world.query(Transform, AutoRotate, R(Global(Time))).each(({ quaternion }, spin, { delta }) => {
    spin.angle += spin.speed * delta;
    quaternion.$2 = Math.sin(spin.angle / 2);
    quaternion.$3 = Math.cos(spin.angle / 2);
  });
});

const fight = system((world, state: State) => {
  world.query(Bullet, Transform, Self).each((bullet, { position }, entity) => {
    position.$0 += bullet.direction.$0 * bullet.speed;
    position.$1 += bullet.direction.$1 * bullet.speed;
    bullet.age++;
    if (bullet.age === 32) entity.destroy();
    else if (bullet.age === 16 && bullet.mark >= 0) {
      const enemy = state.enemies[bullet.mark];
      const { force } = enemy.get(Movement)!;
      enemy.set(Movement, { force: [force[0] + 1, force[1], force[2]] });
      enemy.add(IsDying);
      entity.add(IsDying);
      state.killed.push(bullet.mark);
    }
  });
  world.query(IsDying, IsEnemy, R(Transform)).each(({ position }) => {
    world.spawn(
      Explosion({ count: 12 }),
      Transform({ position: [position.$0, position.$1, position.$2] })
    );
  });
  world.query(IsDying).destroy('all');
});

const expire = system((world, state: State) => {
  const { players, frames } = state;
  if ((frames & 7) === 0) players[(frames >> 3) & (players.length - 1)].upsert(Shield, { age: 0 });
  world.query(Shield, Self).each((shield, player) => {
    shield.age++;
    if (shield.age >= shield.duration) player.remove(Shield, IsShieldVisible);
    else if (shield.age & 4) player.add(IsShieldVisible);
    else player.remove(IsShieldVisible);
  });
  world.query(Explosion, Self).each((explosion, entity) => {
    explosion.age++;
    if (explosion.age >= explosion.duration) entity.destroy();
  });
});

const frame = system((world, state: State) => {
  refillEnemies(world, state);
  chase(world);
  avoid(world, state);
  fire(world, state);
  move(world);
  fight(world, state);
  expire(world, state);
  state.frames = (state.frames + 1) & 0xffff;
});

function createSkirmish() {
  const world = createWorld();
  world.add(Time);
  const players = Array.from({ length: COUNT / 64 }, (_, i) =>
    world.spawn(
      IsPlayer,
      Gun({ cooldown: i & 1 }),
      Transform({ position: [i * 8, 0, 0] }),
      Movement({ velocity: [0.25, 0.125, 0], maxSpeed: 50, damping: 0.99, thrust: 2 })
    )
  );
  const enemies = Array.from({ length: COUNT / 2 }, (_, slot) => spawnEnemy(world, players, slot));
  return {
    world,
    players,
    enemies,
    slotOf: new Map(enemies.map((enemy, slot) => [enemy, slot])),
    frames: 0,
    shots: 0,
    killed: [] as number[],
  };
}

function checksum({ world, enemies }: State) {
  let sum = 0;
  for (const enemy of enemies) {
    if (!world.has(enemy)) continue;
    const { position, quaternion } = enemy.get(Transform)!;
    sum += position[0] + position[1] * 2 + quaternion[2] * 3;
  }
  return sum;
}

function check(state: State) {
  const { world, enemies, killed } = state;
  // A bullet lives 16 frames when it hits and 32 when it misses, counted once 32 have passed
  assert.equal(world.query(Bullet).length, (COUNT / 256) * 15 + (COUNT / 256) * 31);
  assert.equal(world.query(Explosion).length, (COUNT / 256) * 29);
  assert.equal(world.query(IsEnemy).length, enemies.length - killed.length);
  assert.equal(world.query(IsEnemy, Targeting('*')).length, enemies.length - killed.length);
  assert.equal(Number.isFinite(checksum(state)), true);
  return COUNT;
}

group(`skirmish ${COUNT} @skirmish @relation`, () => {
  bench('frame', function* () {
    warmWalks();
    warmTraits();
    const state = createSkirmish();
    const { world } = state;
    for (let i = 0; i < 96; i++) frame(world, state);
    assert.equal(checksum(state), COUNT === 512 ? -3193.5312989087747 : -54345.765027197034);
    yield { step: () => frame(world, state), snapshot: () => check(state) };
    world.destroy();
  });
});
