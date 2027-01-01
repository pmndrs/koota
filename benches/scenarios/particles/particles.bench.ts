/**
 * The cost of replacing particles should depend on how much data comes and goes.
 * Extra fields that no walk reads should add little to the walks themselves.
 *
 * Dimensions: light and hot data, uniform and dynamic traits, no links, headless.
 * Axes tested: traits from steady to dynamic (steady), data from light to heavy (heavy) and
 * traits from uniform to varied (12 kinds).
 *
 * Particles are born and die every frame while every live one moves. Some are set alight for a
 * few frames, which adds a data trait to a live entity and removes it again. A particle lives for
 * sixteen frames. At the app size a frame starts with 240 particles, sets 8 of last frame's
 * newborns alight, spawns 16, moves 256, cools 32 and destroys the oldest 16.
 *
 * Every group after the first changes one thing, so its difference has one cause.
 *
 * - Steady keeps every particle and resets its age and heat. Each walk visits the same number
 *   of rows as in the first group.
 * - Heavy against the first group: a particle carries 14 more fields that no walk reads, as many
 *   as the party particles example gives one.
 * - 12 kinds against one kind: the same data spread over 12 times the archetypes.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, R, Self, system, type Entity } from 'koota';
import { kindTraits } from '../../kinds';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import { Age, Color, Flutter, Heat, Position, Shimmer, Size, Velocity } from './traits';

// The particles born each frame, which sets how many are alive.
const BORN = COUNT / 32;

type Variant = 'plain' | 'steady' | 'heavy' | 'one kind' | '12 kinds';
type State = ReturnType<typeof createParticles>;

const emit = system((world, state: State) => {
  const { newborn, variant } = state;
  // Last frame's newborns are alive, so setting them alight changes a live entity.
  for (let i = 0; i < newborn.length; i += 2) newborn[i].add(Heat({ value: 4 }));
  for (let i = 0; i < BORN; i++) {
    const x = i + 0.5;
    // Each variant names its traits in the call, as an app that spawns one sort of particle does
    if (variant === 'heavy') {
      newborn[i] = world.spawn(Position({ x }), Velocity, Age, Size, Color, Flutter, Shimmer);
    } else if (variant === 'one kind' || variant === '12 kinds') {
      const [shape, material] = kindTraits(state.spawned, variant === 'one kind' ? 1 : 12);
      newborn[i] = world.spawn(Position({ x }), Velocity, Age, shape, material);
    } else newborn[i] = world.spawn(Position({ x }), Velocity, Age);
    state.spawned = (state.spawned + 1) & (COUNT - 1);
  }
});

const move = system((world) => {
  world.query(Position, R(Velocity)).each((position, velocity) => {
    position.x += velocity.x;
    position.y += velocity.y;
  });
});

const cool = system((world, state: State) => {
  world.query(Heat, Self).each((heat, entity) => {
    if (--heat.value !== 0) return;
    if (state.isSteady) heat.value = 4;
    else entity.remove(Heat);
  });
});

const age = system((world, state: State) => {
  world.query(Age, Self).each((age, entity) => {
    if (++age.frames !== 16) return;
    if (state.isSteady) age.frames = 0;
    else entity.destroy();
  });
});

const frame = system((world, state: State) => {
  if (!state.isSteady) emit(world, state);
  move(world);
  cool(world, state);
  age(world, state);
});

function createParticles(variant: Variant) {
  const world = createWorld();
  const isSteady = variant === 'steady';
  if (isSteady) {
    // After emission the walks see sixteen ages and four groups of hot particles.
    for (let i = 0; i < 16 * BORN; i++) {
      const particle = world.spawn(Position({ x: i + 0.5 }), Velocity, Age({ frames: i % 16 }));
      if (i < 4 * (BORN / 2)) particle.add(Heat({ value: 1 + (i % 4) }));
    }
  }
  return { world, variant, isSteady, newborn: [] as Entity[], spawned: 0 };
}

function check({ world, isSteady }: State) {
  // Only the dynamic groups lose the oldest particles and the last frame of heat.
  assert.equal(world.query(Position, Velocity).length, (isSteady ? 16 : 15) * BORN);
  assert.equal(world.query(Heat).length, (isSteady ? 4 : 3) * (BORN / 2));
  let y = 0;
  world.query(R(Position)).each((position) => {
    y += position.y;
  });
  // The surviving ages 1 to 15 sum to 120. A steady particle keeps moving across resets.
  if (!isSteady) assert.equal(y, 0.25 * BORN * 120);
  return y;
}

function benchParticles(variant: Variant) {
  bench('frame', function* () {
    warmWalks();
    warmTraits();
    const state = createParticles(variant);
    const { world } = state;
    // Sixteen frames fill every age, and from then on each frame leaves the same population.
    for (let i = 0; i < 32; i++) frame(world, state);
    yield { step: () => frame(world, state), snapshot: () => check(state) };
    world.destroy();
  });
}

const title = `particles ${COUNT / 2}`;
group(`${title} @particles @hot @dynamic`, () => benchParticles('plain'));
group(`${title}, steady @particles @hot @steady`, () => benchParticles('steady'));
group(`${title}, heavy @particles @heavy`, () => benchParticles('heavy'));
group(`${title}, one kind @particles @kinds`, () => benchParticles('one kind'));
group(`${title}, 12 kinds @particles @kinds`, () => benchParticles('12 kinds'));
