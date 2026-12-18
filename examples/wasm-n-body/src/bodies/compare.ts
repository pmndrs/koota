// Runs the TS systems, a tighter TS gravity and the Rust systems on worlds with the same start,
// then reports how far apart they drift and how long each takes.

import { createWorld, type World } from 'koota';
import { CONSTANTS } from './constants';
import { moveBodies as moveBodiesRust } from './systems/move-bodies.rs';
import { moveBodies } from './systems/move-bodies';
import { setInitial } from './systems/set-initial';
import { updateColor as updateColorRust } from './systems/update-color.rs';
import { updateColor } from './systems/update-color';
import { updateGravityTight } from './systems/update-gravity-tight';
import { updateGravity as updateGravityRust } from './systems/update-gravity.rs';
import { updateGravity } from './systems/update-gravity';
import {
  Acceleration,
  Circle,
  Color,
  IsCentralMass,
  Mass,
  Position,
  Time,
  Velocity,
} from './traits.rs';

type Step = (ctx: { world: World }) => void;

const variants: Record<string, Record<string, Step>> = {
  ts: { updateGravity, moveBodies, updateColor },
  tight: { updateGravity: updateGravityTight, moveBodies, updateColor },
  rust: {
    updateGravity: updateGravityRust,
    moveBodies: moveBodiesRust,
    updateColor: updateColorRust,
  },
};

/** Both worlds draw the same sequence, so they start from the same bodies. */
function seedRandom(seed: number) {
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createSim(): World {
  const world = createWorld();
  world.add(Time({ last: 0, delta: 1 / 60 }));
  seedRandom(7);
  for (let i = 0; i < CONSTANTS.NBODIES; i++) {
    const entity = world.spawn(Position, Velocity, Mass, Circle, Color, Acceleration);
    if (i === 0) entity.add(IsCentralMass);
  }
  setInitial({ world });
  return world;
}

function positions(world: World): number[] {
  const out: number[] = [];
  world.query(Position).each((position) => out.push(position.x, position.y));
  return out;
}

const frames = Number(process.argv[2] ?? 300);
const warmup = Math.floor(frames / 3);
const names = Object.keys(variants);
const worlds = Object.fromEntries(names.map((name) => [name, createSim()]));
const totals: Record<string, Record<string, number>> = Object.fromEntries(
  names.map((name) => [name, {}])
);
const checkpoints = [1, 10, 60, frames];

for (let frame = 1; frame <= frames; frame++) {
  for (const name of names) {
    const world = worlds[name];
    for (const [system, step] of Object.entries(variants[name])) {
      const start = performance.now();
      step({ world });
      if (frame > warmup) {
        totals[name][system] = (totals[name][system] ?? 0) + performance.now() - start;
      }
    }
  }
  if (checkpoints.includes(frame)) {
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

console.log(`\n${CONSTANTS.NBODIES} bodies, mean of ${frames - warmup} frames, ms per frame`);
console.log('system'.padEnd(16), ...names.map((name) => name.padStart(9)));
const sums = names.map(() => 0);
for (const system of Object.keys(variants.ts)) {
  const row = names.map((name) => totals[name][system] / (frames - warmup));
  row.forEach((value, i) => (sums[i] += value));
  console.log(system.padEnd(16), ...row.map((value) => value.toFixed(4).padStart(9)));
}
console.log('total'.padEnd(16), ...sums.map((value) => value.toFixed(4).padStart(9)));
