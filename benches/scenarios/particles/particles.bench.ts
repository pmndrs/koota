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
import { createWorld, R, Self, trait, type Entity, type World } from 'koota';
import { kindTraits } from '../../kinds';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

type Vector = { x: number; y: number };

type Variant = 'plain' | 'steady' | 'heavy' | 'one kind' | '12 kinds';

function createParticles(world: World, born: number, variant: Variant) {
  const Position = trait({ x: 0, y: 0 });
  // Steps are a half and a quarter so the columns hold floats, as an app's do. They add without
  // rounding in any walk order.
  const Velocity = trait({ x: 0.5, y: 0.25 });
  const Age = trait({ frames: 0 });
  // Heat comes and goes on a live particle.
  const Heat = trait({ value: 0 });
  const isSteady = variant === 'steady';

  const Size = trait({ value: 1 });
  const Color = trait({ r: 1, g: 1, b: 1, a: 1 });
  const Flutter = trait({ phase: 0, sway: 0, drag: 0 });
  const Shimmer = trait({ phase: 0, speed: 0, base: 1, r: 1, g: 1, b: 1 });
  const extrasOf = (index: number) => {
    if (variant === 'heavy') return [Size, Color, Flutter, Shimmer];
    if (variant === 'one kind') return kindTraits(index, 1);
    if (variant === '12 kinds') return kindTraits(index, 12);
    return [];
  };

  function move(position: Vector, velocity: Readonly<Vector>) {
    position.x += velocity.x;
    position.y += velocity.y;
  }

  function cool(heat: { value: number }, entity: Entity) {
    if (--heat.value !== 0) return;
    if (isSteady) heat.value = 4;
    else entity.remove(Heat);
  }

  function age(age: { frames: number }, entity: Entity) {
    if (++age.frames !== 16) return;
    if (isSteady) age.frames = 0;
    else entity.destroy();
  }

  const newborn: Entity[] = [];
  let spawned = 0;
  const emit = () => {
    // Last frame's newborns are alive, so setting them alight changes a live entity.
    for (let i = 0; i < newborn.length; i += 2) newborn[i].add(Heat({ value: 4 }));
    for (let i = 0; i < born; i++) {
      newborn[i] = world.spawn(Position({ x: i + 0.5 }), Velocity, Age, ...extrasOf(spawned));
      spawned = (spawned + 1) & (COUNT - 1);
    }
  };
  if (isSteady) {
    // After emission the walks see sixteen ages and four groups of hot particles.
    for (let i = 0; i < 16 * born; i++) {
      const particle = world.spawn(Position({ x: i + 0.5 }), Velocity, Age({ frames: i % 16 }));
      if (i < 4 * (born / 2)) particle.add(Heat({ value: 1 + (i % 4) }));
    }
  }
  const frame = () => {
    if (!isSteady) emit();
    world.query(Position, R(Velocity)).each(move);
    world.query(Heat, Self).each(cool);
    world.query(Age, Self).each(age);
  };
  return { frame, Position, Velocity, Heat };
}

function benchParticles(variant: Variant) {
  bench('frame', function* () {
    warmWalks();
    warmTraits();
    // The particles born each frame, which sets how many are alive.
    const born = COUNT / 32;
    const world = createWorld();
    const { frame, Position, Velocity, Heat } = createParticles(world, born, variant);
    // Sixteen frames fill every age, and from then on each frame leaves the same population.
    for (let i = 0; i < 32; i++) frame();

    yield {
      bench: frame,
      snapshot: () => {
        // Only the dynamic groups lose the oldest particles and the last frame of heat.
        assert.equal(world.query(Position, Velocity).length, (variant === 'steady' ? 16 : 15) * born);
        assert.equal(world.query(Heat).length, (variant === 'steady' ? 4 : 3) * (born / 2));
        let y = 0;
        world.query(R(Position)).each((position) => {
          y += position.y;
        });
        // The surviving ages 1 to 15 sum to 120. A steady particle keeps moving across resets.
        if (variant !== 'steady') assert.equal(y, 0.25 * born * 120);
        return y;
      },
    };
    world.destroy();
  });
}

const title = `particles ${COUNT / 2}`;
group(`${title} @particles @hot @dynamic`, () => benchParticles('plain'));
group(`${title}, steady @particles @hot @steady`, () => benchParticles('steady'));
group(`${title}, heavy @particles @heavy`, () => benchParticles('heavy'));
group(`${title}, one kind @particles @kinds`, () => benchParticles('one kind'));
group(`${title}, 12 kinds @particles @kinds`, () => benchParticles('12 kinds'));
