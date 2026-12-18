// Runs the ball collision in three forms on worlds with the same start: the original TS system,
// a tightened TS version that still tests every pair, and the Rust system, which looks balls up
// in a spatial grid. Reports how far apart they drift and how long each takes, with the other
// Rust systems of a frame for scale.

import { createWorld, type World } from 'koota';
import { actions } from './actions';
import { applyFriction, collideWithWalls, moveBodies, updateScaleSpring } from './systems';
import { updateBallCollision as updateBallCollisionRust } from './systems/update-ball-collision.rs';
import { updateBallCollision } from './systems/update-ball-collision';
import { updateBallCollisionTight } from './systems/update-ball-collision-tight';
import { Ball, Pointer, Position, ScaleSpring, Time, Wall } from './traits';

type Step = (world: World) => void;

const collisions: Record<string, Step> = {
  ts: updateBallCollision,
  tight: updateBallCollisionTight,
  rust: updateBallCollisionRust,
};
const others: Record<string, Step> = {
  applyFriction,
  moveBodies,
  collideWithWalls,
  updateScaleSpring,
};

/** Every world draws the same sequence, so they start from the same balls. */
function seedRandom(seed: number) {
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const count = 1000;

function createSim(): World {
  const world = createWorld();
  world.add(Time({ delta: 1 / 120 }), Pointer, Wall({ width: 1600, height: 900 }));
  seedRandom(7);
  const { createBall } = actions(world);
  for (let i = 0; i < count; i++) {
    const ball = createBall();
    ball.set(Position, { x: Math.random() * 800 + 100, y: Math.random() * 500 + 100 });
    ball.set(Ball, { radius: 4 + Math.random() * 16 });
    ball.set(ScaleSpring, { stiffness: 180, damping: 0.3 });
  }
  return world;
}

function positions(world: World): number[] {
  const out: number[] = [];
  world.query(Position).each((position) => out.push(position.x, position.y));
  return out;
}

const frames = 240;
const warmup = Math.floor(frames / 3);
const names = Object.keys(collisions);
const worlds = Object.fromEntries(names.map((name) => [name, createSim()]));
const totals: Record<string, Record<string, number>> = Object.fromEntries(
  names.map((name) => [name, {}])
);

for (let frame = 1; frame <= frames; frame++) {
  for (const name of names) {
    const world = worlds[name];
    const steps: [string, Step][] = [
      ['applyFriction', others.applyFriction],
      ['moveBodies', others.moveBodies],
      ['updateBallCollision', collisions[name]],
      ['collideWithWalls', others.collideWithWalls],
      ['updateScaleSpring', others.updateScaleSpring],
    ];
    for (const [system, step] of steps) {
      const start = performance.now();
      step(world);
      if (frame > warmup) {
        totals[name][system] = (totals[name][system] ?? 0) + performance.now() - start;
      }
    }
  }
  if ([1, 10, 60, frames].includes(frame)) {
    const reference = positions(worlds.ts);
    const drift = names.slice(1).map((name) => {
      const other = positions(worlds[name]);
      let worst = 0;
      for (let i = 0; i < reference.length; i++) {
        worst = Math.max(worst, Math.abs(reference[i] - other[i]));
      }
      return `${name} ${worst.toExponential(2)}`;
    });
    console.log(
      `frame ${String(frame).padStart(4)}: largest position difference from ts: ${drift.join(', ')}`
    );
  }
}

console.log(`\n${count} balls, mean of ${frames - warmup} frames, ms per frame`);
console.log('system'.padEnd(22), ...names.map((name) => name.padStart(9)));
for (const system of Object.keys(totals.ts)) {
  const row = names.map((name) => totals[name][system] / (frames - warmup));
  console.log(system.padEnd(22), ...row.map((value) => value.toFixed(4).padStart(9)));
}
