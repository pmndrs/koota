/**
 * Hot and dynamic: many mutations and many structural changes.
 *
 * Particles are born and die every frame while every live one moves. Some are set alight for a
 * few frames, which adds a data trait to a live entity and removes it again. A particle lives for
 * sixteen frames. At the app size 240 are alive, and a frame spawns 16, destroys 16 and sets 8 of
 * the newborn alight.
 *
 * The first group declares no storage and the second stores the heat by entity id. Every other
 * group changes one thing, so its difference has one cause.
 *
 * - Steady against the first group: nothing is born, dies or changes traits. The walks visit about
 *   as many rows, so the rest is the cost of structural change.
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

type Variant = 'plain' | 'heat by entity id' | 'steady' | 'heavy' | 'one kind' | '12 kinds';

function createParticles(world: World, born: number, variant: Variant) {
  const Position = trait({ x: 0, y: 0 });
  // Steps are a half and a quarter so the columns hold floats, as an app's do. They add without
  // rounding in any walk order.
  const Velocity = trait({ x: 0.5, y: 0.25 });
  const Age = trait({ frames: 0 });
  // Heat comes and goes on a live particle.
  const Heat = trait({ value: 0 });
  if (variant === 'heat by entity id') Heat.setStorage('sparse');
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
    if (isSteady) age.frames = 1;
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
    // The population that births and deaths would leave after a frame
    for (let i = 0; i < 15 * born; i++) {
      const particle = world.spawn(Position({ x: i + 0.5 }), Velocity, Age({ frames: 1 + (i % 15) }));
      if (i < (3 * born) / 2) particle.add(Heat({ value: 1 + (i % 3) }));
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
        // Ages 1 to 15 are alive after a frame. A particle of age a sits at y = a / 4.
        assert.equal(world.query(Position, Velocity).length, 15 * born);
        assert.equal(world.query(Heat).length, 3 * (born / 2));
        let y = 0;
        world.query(R(Position)).each((position) => {
          y += position.y;
        });
        // A steady particle keeps moving, so only its count is fixed
        if (variant !== 'steady') assert.equal(y, 0.25 * born * 120);
        return y;
      },
    };
    world.destroy();
  });
}

const title = `particles ${(COUNT / 32) * 15}`;
group(`${title} @particles @hot @dynamic`, () => benchParticles('plain'));
group(`${title}, heat by entity id @particles @declared`, () => benchParticles('heat by entity id'));
group(`${title}, steady @particles @hot @steady`, () => benchParticles('steady'));
group(`${title}, heavy @particles @heavy`, () => benchParticles('heavy'));
group(`${title}, one kind @particles @kinds`, () => benchParticles('one kind'));
group(`${title}, 12 kinds @particles @kinds`, () => benchParticles('12 kinds'));
