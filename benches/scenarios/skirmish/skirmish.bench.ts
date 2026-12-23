/**
 * Heavy, varied and dynamic entities that link to a target and are drawn by a reactive front end.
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
 *
 * The reactive row gives each entity an object when it enters the query that draws it and copies
 * the transforms with a walk, as the example does. The difference to headless is the front end.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Global, R, Self, whenSettled, type Entity } from 'koota';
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
  SceneObject,
  Shield,
  Targeting,
  Time,
  Transform,
} from './traits';

function createSkirmish(frontEnd: 'headless' | 'reactive') {
  const world = createWorld();
  world.add(Time);
  const enemyCount = COUNT / 2;
  const playerCount = COUNT / 64;
  let frames = 0;
  let shots = 0;
  let killed: number[] = [];

  const shieldShown = new Map<Entity, boolean>();
  if (frontEnd === 'reactive') {
    const mount = (entity: Entity) => entity.add(SceneObject);
    world.onEnter([IsEnemy, Transform], mount);
    world.onEnter([Bullet, Transform], mount);
    world.onEnter([Explosion, Transform], mount);
    world.onEnter([IsPlayer, Transform], (player) => {
      mount(player);
      shieldShown.set(player, false);
      const refresh = whenSettled(() => {
        shieldShown.set(player, world.has(player) && player.has(IsShieldVisible));
      });
      player.onAdd(IsShieldVisible, refresh);
      player.onRemove(IsShieldVisible, refresh);
    });
  }

  const players = Array.from({ length: playerCount }, (_, i) =>
    world.spawn(
      IsPlayer,
      Gun({ cooldown: i & 1 }),
      Transform({ position: [i * 8, 0, 0] }),
      Movement({ velocity: [0.25, 0.125, 0], maxSpeed: 50, damping: 0.99, thrust: 2 })
    )
  );
  const spawnEnemy = (slot: number) => {
    const enemy = world.spawn(
      IsEnemy,
      Avoidance,
      AutoRotate,
      Movement({ thrust: 0.5, damping: 0.98, maxSpeed: 5 + (slot % 5) }),
      Transform({ position: [(slot % 100) - 50, ((slot * 7) % 100) - 50, 0] })
    );
    enemy.add(Targeting(players[slot % playerCount]));
    return enemy;
  };
  const enemies = Array.from({ length: enemyCount }, (_, slot) => spawnEnemy(slot));
  const slotOf = new Map(enemies.map((enemy, slot) => [enemy, slot]));

  const refillEnemies = () => {
    for (const slot of killed) {
      slotOf.delete(enemies[slot]);
      enemies[slot] = spawnEnemy(slot);
      slotOf.set(enemies[slot], slot);
    }
    killed = [];
  };

  const chase = () => {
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
  };

  const avoid = () => {
    world
      .query(R(Avoidance, Transform, Global(Time)), Movement, Self)
      .each(({ range }, { position }, { delta }, { velocity }, enemy) => {
        const slot = slotOf.get(enemy)!;
        let x = 0;
        let y = 0;
        for (let i = 1; i <= 3; i++) {
          const neighbor = enemies[(slot + i) & (enemyCount - 1)];
          if (!neighbor.has(Avoidance)) continue;
          const other = neighbor.get(Transform)!.position;
          x += other[0] - position.$0;
          y += other[1] - position.$1;
        }
        const push = (range * delta * 60) / (Math.sqrt(x * x + y * y) + 1);
        velocity.$0 -= x * push;
        velocity.$1 -= y * push;
      });
  };

  const fire = () => {
    // The shots follow the order of the players, which a front end must not change
    for (const player of players) {
      const { cooldown } = player.get(Gun)!;
      player.set(Gun, { cooldown: cooldown === 0 ? 1 : 0 });
      if (cooldown !== 0) continue;
      const shot = shots++;
      const { position, quaternion } = player.get(Transform)!;
      const mark = shot & 1 ? -1 : (shot >> 1) & (enemyCount - 1);
      const bullet = world.spawn(Transform({ position, quaternion }), Bullet({ mark }));
      bullet.add(FiredBy(player));
    }
  };

  const move = () => {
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
  };

  const fight = () => {
    world.query(Bullet, Transform, Self).each((bullet, { position }, entity) => {
      position.$0 += bullet.direction.$0 * bullet.speed;
      position.$1 += bullet.direction.$1 * bullet.speed;
      bullet.age++;
      if (bullet.age === 32) entity.destroy();
      else if (bullet.age === 16 && bullet.mark >= 0) {
        const enemy = enemies[bullet.mark];
        const { force } = enemy.get(Movement)!;
        enemy.set(Movement, { force: [force[0] + 1, force[1], force[2]] });
        enemy.add(IsDying);
        entity.add(IsDying);
        killed.push(bullet.mark);
      }
    });
    world.query(IsDying, IsEnemy, R(Transform)).each(({ position }) => {
      world.spawn(
        Explosion({ count: 12 }),
        Transform({ position: [position.$0, position.$1, position.$2] })
      );
    });
    world.query(IsDying).destroyAll();
  };

  const expire = () => {
    if ((frames & 7) === 0) players[(frames >> 3) & (playerCount - 1)].upsert(Shield, { age: 0 });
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
  };

  const draw = () => {
    world.query(R(Transform), SceneObject).each(({ position, quaternion }, object) => {
      object.x = position.$0;
      object.y = position.$1;
      object.z = position.$2;
      object.spin = quaternion.$2;
    });
  };

  const frame = () => {
    refillEnemies();
    chase();
    avoid();
    fire();
    move();
    fight();
    expire();
    if (frontEnd === 'reactive') draw();
    frames = (frames + 1) & 0xffff;
  };

  const checksum = () => {
    let sum = 0;
    for (const enemy of enemies) {
      if (!world.has(enemy)) continue;
      const { position, quaternion } = enemy.get(Transform)!;
      sum += position[0] + position[1] * 2 + quaternion[2] * 3;
    }
    return sum;
  };

  const check = () => {
    // A bullet lives 16 frames when it hits and 32 when it misses, counted once 32 have passed
    assert.equal(world.query(Bullet).length, (COUNT / 256) * 15 + (COUNT / 256) * 31);
    assert.equal(world.query(Explosion).length, (COUNT / 256) * 29);
    assert.equal(world.query(IsEnemy).length, enemyCount - killed.length);
    assert.equal(world.query(IsEnemy, Targeting('*')).length, enemyCount - killed.length);
    assert.equal(Number.isFinite(checksum()), true);
    if (frontEnd === 'reactive') {
      const drawn = world.query(Transform).length;
      assert.equal(world.query(Transform, SceneObject).length, drawn);
      for (const player of players) {
        assert.equal(shieldShown.get(player), player.has(IsShieldVisible));
      }
      for (const entity of world.query(Transform, SceneObject)) {
        const [x, y, z] = entity.get(Transform)!.position;
        const object = entity.get(SceneObject)!;
        assert.equal([object.x, object.y, object.z], [x, y, z]);
      }
    }
    return COUNT;
  };

  return { world, frame, checksum, check };
}

group(`skirmish ${COUNT} @skirmish @projection @relation`, () => {
  for (const frontEnd of ['headless', 'reactive'] as const) {
    bench(frontEnd, function* () {
      warmWalks();
      warmTraits();
      const skirmish = createSkirmish(frontEnd);
      for (let i = 0; i < 96; i++) skirmish.frame();
      assert.equal(skirmish.checksum(), COUNT === 512 ? -3193.5312989087747 : -54345.765027197034);
      yield { bench: skirmish.frame, snapshot: skirmish.check };
      skirmish.world.destroy();
    }).baseline(frontEnd === 'headless');
  }
});
