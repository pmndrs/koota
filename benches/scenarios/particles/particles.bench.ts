/**
 * Hot and dynamic: many mutations and many structural changes.
 *
 * Particles are born and die every frame while every live one moves. Some are set alight for a
 * few frames, which adds a data trait to a live entity and removes it again. A particle lives for
 * sixteen frames. At the app size 240 are alive, and a frame spawns 16, destroys 16 and sets 8 of
 * the newborn alight.
 *
 * The first group declares no storage, so setting a particle alight moves its row. The second
 * stores the heat by entity id, which leaves the particle where it is. The last two spread the
 * particles over one kind or 12, which differ only in fragmentation.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, R, Self, trait, type Entity, type World } from 'koota';
import { kindTraits } from '../../kinds';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

type Vector = { x: number; y: number };

function createParticles(world: World, born: number, heatByEntity: boolean, kinds?: 1 | 12) {
  const Position = trait({ x: 0, y: 0 });
  // Steps are a half and a quarter so the columns hold floats, as an app's do. They add without
  // rounding in any walk order.
  const Velocity = trait({ x: 0.5, y: 0.25 });
  const Age = trait({ frames: 0 });
  // Heat comes and goes on a live particle.
  const Heat = heatByEntity ? trait({ value: 0 }).setStorage('sparse') : trait({ value: 0 });

  function move(position: Vector, velocity: Readonly<Vector>) {
    position.x += velocity.x;
    position.y += velocity.y;
  }

  function cool(heat: { value: number }, entity: Entity) {
    if (--heat.value === 0) entity.remove(Heat);
  }

  function age(age: { frames: number }, entity: Entity) {
    if (++age.frames === 16) entity.destroy();
  }

  const newborn: Entity[] = [];
  let spawned = 0;
  const frame = () => {
    // Last frame's newborns are alive, so setting them alight changes a live entity.
    for (let i = 0; i < newborn.length; i += 2) newborn[i].add(Heat({ value: 4 }));
    for (let i = 0; i < born; i++) {
      const position = Position({ x: i + 0.5 });
      if (kinds === undefined) {
        newborn[i] = world.spawn(position, Velocity, Age);
      } else {
        newborn[i] = world.spawn(position, Velocity, Age, ...kindTraits(spawned, kinds));
        spawned = (spawned + 1) & (COUNT - 1);
      }
    }
    world.query(Position, R(Velocity)).each(move);
    world.query(Heat, Self).each(cool);
    world.query(Age, Self).each(age);
  };
  return { frame, Position, Velocity, Heat };
}

/** The frame with the heat as an app writes it, or stored by entity id. */
function benchParticles(heatByEntity: boolean, kinds?: 1 | 12) {
  bench('frame', function* () {
    warmWalks();
    warmTraits();
    // The particles born each frame, which sets how many are alive.
    const born = COUNT / 32;
    const world = createWorld();
    const { frame, Position, Velocity, Heat } = createParticles(world, born, heatByEntity, kinds);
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
        assert.equal(y, 0.25 * born * 120);
        return y;
      },
    };
    world.destroy();
  });
}

group(`particles ${(COUNT / 32) * 15} @particles @hot @dynamic`, () => benchParticles(false));
group(`particles ${(COUNT / 32) * 15}, heat by entity id @particles @declared`, () =>
  benchParticles(true)
);
for (const kinds of [1, 12] as const) {
  const title = `particles ${(COUNT / 32) * 15}, ${kinds === 1 ? 'one kind' : '12 kinds'}`;
  group(`${title} @particles @kinds`, () => benchParticles(false, kinds));
}
