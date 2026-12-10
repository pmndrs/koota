import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { World } from 'koota';
import { Vector3 } from 'three';
import {
  blockActions,
  cameraActions,
  createWorld,
  inputActions,
  itemActions,
  pigActions,
  ridingActions,
  runSchedule,
  terrainActions,
} from '../src';
import { Block, BlockDamage, Blocks } from '../src/blocks/traits';
import { Camera, Follows, IsFirstPerson } from '../src/camera/traits';
import { IsAirborne, IsRiding, IsWalking } from '../src/characters/traits';
import { HeldBy, Item, Mining } from '../src/items/traits';
import { IsGrounded, Velocity } from '../src/physics/traits';
import { Player } from '../src/player/traits';
import { Rideable, Rides } from '../src/riding/traits';
import { Ground, Reveal, Terrain } from '../src/terrain/traits';
import { Time } from '../src/time/traits';
import { Position, Rotation } from '../src/transform';

function advance(world: World, frames: number) {
  for (let frame = 0; frame < frames; frame++) {
    // Keep the last time and step one frame past it.
    const { current } = world.get(Time)!;
    runSchedule(world, current < 0 ? 0 : current + 1000 / 60);
  }
}

await test('the player lands, walks relative to the camera and jumps in first person', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const player = world.queryFirst(Player)!;
  const camera = world.queryFirst(Camera, Follows(player))!;
  assert.equal(world.query(Block).length, 1);
  advance(world, 100);
  assert.equal(player.get(Position)!.y, 1);
  assert.ok(player.has(IsGrounded));

  inputActions(world).set({ x: 0, y: 1, jump: false });
  advance(world, 12);
  assert.ok(player.get(Position)!.z < -0.3);
  assert.ok(player.has(IsWalking));

  cameraActions(world).togglePerspective();
  inputActions(world).set({ x: 0, y: 0, jump: true });
  advance(world, 4);
  assert.ok(player.has(IsAirborne));
  assert.ok(player.get(Position)!.y > 1);
  assert.ok(camera.has(IsFirstPerson));
  assert.ok(Math.abs(camera.get(Position)!.y - player.get(Position)!.y - 0.75) < 1e-8);
});

await test('the hotbar places blocks within reach and holding the hammer mines them', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  advance(world, 100);
  const player = world.queryFirst(Player)!;
  const ground = world.queryFirst(Ground)!;
  const grid = world.get(Blocks)!;
  const items = itemActions(world);
  const normal = new Vector3(0, 1, 0);
  assert.equal(world.queryFirst(HeldBy(player))!.get(Item)!.kind, 'block');

  items.interactWith(ground, { point: new Vector3(0, 0, -8), normal });
  items.interactWith(ground, { point: new Vector3(0, 0, 0), normal });
  assert.equal(grid.size, 1);
  items.interactWith(ground, { point: new Vector3(0, 0, -2), normal });
  const block = grid.at(0, 0, -2)!;
  assert.ok(block.has(Block));
  // An axis-aligned ray on cell boundaries still picks the face towards the player.
  const hit = grid.raycast(new Vector3(-0.5, 0, 0), new Vector3(0, 0, -1), 5, () => true)!;
  assert.equal(hit.entity, block);
  assert.deepEqual(hit.normal.toArray(), [0, 0, 1]);

  items.selectForPlayer('hammer');
  items.swingTool();
  items.interactWith(block, { point: block.get(Position)!, normal });
  assert.equal(player.targetFor(Mining), block);
  assert.equal(block.get(BlockDamage)!.hits, 1);
  items.stopMining();
  advance(world, 25);
  assert.equal(block.get(BlockDamage)!.hits, 1);

  items.swingTool();
  items.interactWith(block, { point: block.get(Position)!, normal });
  advance(world, 24);
  assert.equal(world.has(block), false);
  assert.equal(grid.at(0, 0, -2), undefined);
  assert.equal(player.targetFor(Mining), undefined);
});

await test('the player can ride, steer and jump off a pig', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  advance(world, 100);
  const player = world.queryFirst(Player)!;
  const pig = pigActions(world).spawn(new Vector3(2, 0.45, 0));
  ridingActions(world).requestToggle();
  advance(world, 1);
  assert.equal(player.targetFor(Rides), pig);
  assert.ok(player.has(IsRiding));
  const seat = pig
    .get(Rideable)!
    .seat.clone()
    .applyQuaternion(pig.get(Rotation)!)
    .add(pig.get(Position)!);
  assert.ok(player.get(Position)!.distanceTo(seat) < 1e-8);

  const z = pig.get(Position)!.z;
  inputActions(world).set({ x: 0, y: 1, jump: false });
  advance(world, 24);
  assert.ok(pig.get(Position)!.z < z - 0.5);
  ridingActions(world).requestToggle();
  advance(world, 1);
  assert.equal(player.targetFor(Rides), undefined);
  assert.ok(player.has(IsAirborne));
  assert.ok(player.get(Velocity)!.y > 0);
});

await test('regenerating a partly built landscape replaces its terrain and preserves placed blocks', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const placed = blockActions(world).place(new Vector3(2, 0.5, 0))!;
  const terrain = terrainActions(world);
  terrain.generate({ radius: 8, seed: 42 });
  advance(world, 3);
  const old = world.query(Terrain).toArray();
  assert.ok(old.length > 0 && world.query(Reveal).length > 0);
  terrain.generate({ radius: 8, seed: 17 });
  advance(world, 120);
  assert.ok(old.every((block) => !world.has(block)));
  assert.equal(world.query(Reveal).length, 0);
  assert.ok(world.query(Terrain).length > 8 * 8);
  assert.equal(world.get(Blocks)!.at(2, 0, 0), placed);
  assert.equal(world.get(Blocks)!.size, world.query(Block).length);
  assert.equal(world.queryFirst(Player)!.get(Position)!.y, 11);
});
