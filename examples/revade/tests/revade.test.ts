import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { World } from 'koota';
import { quat, vec3 } from 'math';
import {
  Bullet,
  EnemySpawner,
  Explosion,
  FiredBy,
  IsEnemy,
  IsShieldVisible,
  Movement,
  Targeting,
  Transform,
  bulletActions,
  createWorld,
  enemyActions,
  inputActions,
  playerActions,
  runSchedule,
} from '../src';

// Steps a world at 60 FPS between two times in milliseconds.
function play(world: World, from: number, to: number) {
  for (let now = from + 1000 / 60; now < to; now += 1000 / 60) runSchedule(world, now);
  runSchedule(world, to);
}

await test('movement and shots stay close at different render rates', (t) => {
  function replay(fps: number) {
    const world = createWorld();
    t.after(() => world.destroy());
    world.set(EnemySpawner, { max: 0 });
    const player = playerActions(world).spawn();
    const enemies = [-1.25, -2].map((x) => {
      const enemy = enemyActions(world).spawn({ position: [x, -0.5, 0], target: player });
      enemy.set(Movement, { maxSpeed: 8 });
      return enemy;
    });
    runSchedule(world, 0);

    return [1, 0].map((x, second) => {
      inputActions(world).set({ x, y: 0, firing: x === 1 });
      for (let frame = 1; frame <= fps; frame++) {
        runSchedule(world, (second + frame / fps) * 1000);
      }
      return {
        player: player.get(Transform)!,
        velocity: player.get(Movement)!.velocity,
        enemies: enemies.map((enemy) => enemy.get(Transform)!),
        shots: world.query(Bullet).map((bullet) => bullet.get(Transform)!.position),
      };
    });
  }

  const reference = replay(60);
  const [thrust, coast] = reference;
  assert.ok(coast.player.position[0] > thrust.player.position[0]);
  assert.ok(coast.velocity[0] < thrust.velocity[0]);
  assert.ok(thrust.shots.length > 0);
  for (const fps of [30, 120, 144]) {
    replay(fps).forEach(({ player, enemies, shots }, second) => {
      const expected = reference[second];
      const label = `second ${second + 1} at ${fps} FPS`;
      assert.ok(vec3.distance(player.position, expected.player.position) < 0.5, `player ${label}`);
      // Contact with the player starts and ends on a frame, so the push differs a little more.
      enemies.forEach((enemy, i) => {
        const distance = vec3.distance(enemy.position, expected.enemies[i].position);
        assert.ok(distance < 4, `enemy ${i} ${label}`);
      });
      assert.ok(Math.abs(shots.length - expected.shots.length) <= 1, `shots ${label}`);
    });
  }
});

await test('steering aims shots and the firing cooldown belongs to each game', (t) => {
  const first = createWorld();
  const second = createWorld();
  t.after(() => {
    first.destroy();
    second.destroy();
  });
  const player = playerActions(first).spawn({ position: [5, 0, 0] });
  playerActions(second).spawn();
  runSchedule(first, 0);
  inputActions(first).set({ x: 1, y: 1, firing: true });
  play(first, 0, 20);
  const {
    position: [x, y],
  } = player.get(Transform)!;
  assert.ok(x > 5 && y > 0);
  assert.ok(Math.abs(x - 5 - y) < 1e-8);
  const shot = first.queryFirst(Bullet)!;
  assert.equal(shot.targetFor(FiredBy), player);
  assert.ok(vec3.distance(shot.get(Bullet)!.direction, [Math.SQRT1_2, Math.SQRT1_2, 0]) < 1e-8);
  play(first, 20, 150);
  assert.equal(first.query(Bullet).length, 1);
  play(first, 150, 200);
  assert.equal(first.query(Bullet).length, 2);
  assert.equal(second.query(Bullet).length, 0);
  inputActions(second).set({ x: 0, y: 0, firing: true });
  runSchedule(second, 0);
  play(second, 0, 20);
  assert.equal(second.query(Bullet).length, 1);
  player.destroy();
  assert.equal(first.query(Bullet).length, 0);
});

await test('a bullet hit removes both actors and leaves one short-lived explosion', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const enemy = enemyActions(world).spawn({ position: [0, 4, 0] });
  runSchedule(world, 0);
  play(world, 0, 20);
  const bullet = bulletActions(world).spawn(vec3.create(), quat.create());
  play(world, 20, 100);
  assert.equal(bullet.isAlive(), false);
  assert.equal(enemy.isAlive(), false);
  const explosion = world.queryFirst(Explosion)!;
  assert.deepEqual(explosion.get(Transform)!.position, [0, 4, 0]);
  assert.equal(world.query(Explosion).length, 1);
  play(world, 100, 650);
  assert.equal(explosion.isAlive(), false);
});

await test('spawned enemies pursue the player, make shield contact and respect the population cap', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const player = playerActions(world).spawn();
  world.set(EnemySpawner, { interval: 0.03, max: 1 });
  runSchedule(world, 0);
  play(world, 0, 40);
  const enemy = world.queryFirst(IsEnemy)!;
  assert.equal(enemy.targetFor(Targeting), player);
  enemy.set(Transform, { position: [1, 0, 0] });
  enemy.set(Movement, { velocity: [0, 0, 0] });
  play(world, 40, 100);
  assert.equal(world.query(IsEnemy).length, 1);
  assert.ok(enemy.get(Transform)!.position[0] < 1);
  assert.ok(player.has(IsShieldVisible));
  world.set(EnemySpawner, { max: 0 });
  enemy.destroy();
  play(world, 100, 1600);
  assert.equal(player.has(IsShieldVisible), false);
});
