import { createActions, type Entity, Not, R, type World } from 'koota';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { Gas } from '../gas/traits';
import { SOFTENING } from '../gravity/config';
import { Clock } from '../time/traits';
import { G } from '../units';
import { PAIR_SOFTENING, SEED_MASS } from './config';
import { BlackHole } from './traits';

export type SpawnBlackHole = {
  mass: number;
  infall?: boolean;
  around?: number;
} & ({ radius: number; angle?: number } | { offset: { x: number; y: number; z: number } });

/** The original nucleus keeps its identity through table moves and mergers. */
export function primaryHole(world: World) {
  const holes = world.query(BlackHole, Position);
  if (holes.length < 2) return world.queryFirst(BlackHole, Position);
  return holes.toArray().find((entity) => entity.get(BlackHole)!.id === 1);
}

export const blackHoleActions = createActions((world) => {
  let last = 0;
  return {
    seed(entity: Entity) {
      entity.remove(Gas);
      entity.add(BlackHole({ id: ++last, mass: SEED_MASS }));
    },

    /** Place relative to the chosen hole. Distances are in kpc and mass in solar masses. */
    spawn(options: SpawnBlackHole) {
      const { mass, infall = false, around = 1 } = options;
      const offset = 'offset' in options ? options.offset : undefined;
      const radius =
        'radius' in options
          ? options.radius
          : Math.hypot(options.offset.x, options.offset.y, options.offset.z);
      // For an inclined orbit choose a tangent perpendicular to both the offset and disk axis.
      const angle =
        'offset' in options
          ? Math.atan2(-options.offset.z, options.offset.x)
          : (options.angle ?? Math.max(0, last - 1) * Math.PI * (3 - Math.sqrt(5)));
      if (
        !Number.isFinite(mass) ||
        mass <= 0 ||
        !Number.isFinite(radius) ||
        (!offset && radius <= 0) ||
        !Number.isFinite(angle)
      ) {
        throw new RangeError('Expected a finite angle, positive mass and positive distance');
      }
      const primary =
        world
          .query(BlackHole, Position)
          .toArray()
          .find((body) => body.get(BlackHole)!.id === around) ?? primaryHole(world);
      const position = primary?.get(Position) ?? { x: 0, y: 0, z: 0 };
      const velocity = primary?.get(Velocity) ?? { x: 0, y: 0, z: 0 };
      if (primary) {
        // Approximate the galaxy as spherical for the initial speed only.
        let enclosed = 0;
        world.query(R(Position, Mass), Not(BlackHole)).each((at, body) => {
          const r2 = (at.x - position.x) ** 2 + (at.y - position.y) ** 2 + (at.z - position.z) ** 2;
          if (r2 < radius ** 2) enclosed += body.value;
        });
        const central = primary.get(Mass)?.value ?? primary.get(BlackHole)!.mass;
        const speed = infall
          ? 0
          : radius *
            Math.sqrt(
              G *
                (enclosed / (radius ** 2 + SOFTENING ** 2) ** 1.5 +
                  (central + mass) / (radius ** 2 + PAIR_SOFTENING ** 2) ** 1.5)
            );
        last = Math.max(last, 1);
        position.x += offset?.x ?? Math.cos(angle) * radius;
        position.y += offset?.y ?? 0;
        position.z += offset?.z ?? -Math.sin(angle) * radius;
        // Split the orbital speed about the barycenter. In an isolated pair the
        // center stays at rest, while a massive host takes very little recoil.
        const recoil = (speed * mass) / (mass + central + enclosed);
        velocity.x += Math.sin(angle) * recoil;
        velocity.z += Math.cos(angle) * recoil;
        primary.set(Velocity, velocity);
        velocity.x -= Math.sin(angle) * speed;
        velocity.z -= Math.cos(angle) * speed;
      }

      return world.spawn(
        BlackHole({ id: ++last, mass }),
        Position(position),
        Velocity(velocity),
        Mass({ value: mass }),
        Acceleration,
        Clock
      );
    },
  };
});
