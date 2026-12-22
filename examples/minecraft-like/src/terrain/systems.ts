import { Global, R, Self, system } from 'koota';
import { Vector3 } from 'three';
import { HITS_TO_BREAK, isSolidBlock } from '../blocks/kinds';
import { Block, BlockDamage, BlockKind, Blocks } from '../blocks/traits';
import { BoxCollider } from '../physics/traits';
import { Time } from '../time/traits';
import { Position } from '../transform';
import { Construction, Reveal, Terrain } from './traits';

// Spawn blocks a tenth of a second ahead of their reveal.
export const buildWorld = system((world) => {
  const job = world.get(Construction)!;
  const grid = world.get(Blocks)!;
  const due = job.elapsed + 0.1;

  // Old blocks go first so the new ones find their cells free.
  while (job.nextDoomed < job.doomed.length && job.doomed[job.nextDoomed].delay <= due) {
    const { entity } = job.doomed[job.nextDoomed++];
    if (world.has(entity)) entity.destroy();
  }

  while (job.nextPending < job.pending.length && job.pending[job.nextPending].delay <= due) {
    const { x, y, z, kind, delay } = job.pending[job.nextPending++];
    // Hand-placed blocks stay, and the terrain flows around them.
    if (grid.at(x, Math.floor(y), z) !== undefined) continue;

    const solid = isSolidBlock(kind)
      ? [BoxCollider, BlockDamage({ hitsToBreak: HITS_TO_BREAK[kind] })]
      : [];
    world.spawn(
      Block,
      Terrain,
      BlockKind({ kind }),
      Position(new Vector3(x, y, z)),
      Reveal({ delay, elapsed: job.elapsed }),
      ...solid
    );
  }

  if (job.nextPending === job.pending.length && job.nextDoomed === job.doomed.length) {
    job.pending.length = job.doomed.length = 0;
    job.nextPending = job.nextDoomed = 0;
  }
});

export const updateConstruction = system((world) => {
  const job = world.get(Construction)!;
  if (job.nextDoomed >= job.doomed.length && job.nextPending >= job.pending.length) return;

  job.elapsed += world.get(Time)!.delta;
  buildWorld(world);
});

// Retire the cue once the block reaches its resting position.
export const updateReveal = system((world) => {
  world.query(Reveal, R(Global(Time)), Self).each((reveal, { delta }, entity) => {
    reveal.elapsed += delta;
    if (reveal.elapsed >= reveal.delay + reveal.duration) entity.remove(Reveal);
  });
});
