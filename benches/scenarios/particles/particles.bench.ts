/**
 * Hot and dynamic: many mutations and many structural changes.
 *
 * Particles are born and die every frame while every live one moves by the time step held in a
 * world trait. Some are set alight for a
 * few frames, which adds a data trait to a live entity and removes it again. A particle lives for
 * sixteen frames. At the app size 240 are alive, and a frame spawns 16, destroys 16 and sets 8 of
 * the newborn alight.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Global, R, trait, type Entity, type World } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

type Vector = { x: number; y: number };

function createParticles(world: World, born: number) {
  const Position = trait({ x: 0, y: 0 });
  const Velocity = trait({ x: 1, y: 2 });
  const Age = trait({ frames: 0 });
  // Heat comes and goes on a live particle.
  const Heat = trait({ value: 0 });
  // The time step is one, so the checks stay exact.
  const Time = trait({ delta: 1 });
  world.add(Time);

  function move(position: Vector, velocity: Readonly<Vector>, time: { readonly delta: number }) {
    position.x += velocity.x * time.delta;
    position.y += velocity.y * time.delta;
  }

  function cool(heat: { value: number }, entity: Entity) {
    if (--heat.value === 0) entity.remove(Heat);
  }

  function age(age: { frames: number }, entity: Entity) {
    if (++age.frames === 16) entity.destroy();
  }

  const newborn: Entity[] = [];
  const frame = () => {
    // Last frame's newborns are alive, so setting them alight changes a live entity.
    for (let i = 0; i < newborn.length; i += 2) newborn[i].add(Heat({ value: 4 }));
    for (let i = 0; i < born; i++) newborn[i] = world.spawn(Position({ x: i }), Velocity, Age);
    world.query(Position, R(Velocity, Global(Time))).each(move);
    world.query(Heat).each(cool);
    world.query(Age).each(age);
  };
  return { frame, Position, Velocity, Heat };
}

group(`particles ${(COUNT / 32) * 15} @particles @hot @dynamic`, () => {
  bench('frame', function* () {
    warmWalks();
    warmTraits();
    // The particles born each frame, which sets how many are alive.
    const born = COUNT / 32;
    const world = createWorld();
    const { frame, Position, Velocity, Heat } = createParticles(world, born);
    // Sixteen frames fill every age, and from then on each frame leaves the same population.
    for (let i = 0; i < 32; i++) frame();

    yield {
      bench: frame,
      snapshot: () => {
        // Ages 1 to 15 are alive after a frame. A particle of age a sits at y = 2a.
        assert.equal(world.query(Position, Velocity).length, 15 * born);
        assert.equal(world.query(Heat).length, 3 * (born / 2));
        let y = 0;
        world.query(R(Position)).each((position) => {
          y += position.y;
        });
        assert.equal(y, 2 * born * 120);
        return y;
      },
    };
    world.destroy();
  });
});
