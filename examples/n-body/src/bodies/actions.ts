import { createActions } from 'koota';
import { BODY_COUNT, MAX_RADIUS, SPEED } from './config';
import { Body, Orbiters } from './traits';

function randInRange(min: number, max: number) {
  return min + Math.random() * (max - min);
}

export const bodyActions = createActions((world) => {
  // The count includes the central mass and excludes temporary repulsors.
  function setCount(count: number) {
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new RangeError('Body count must be a positive integer');
    }

    const center =
      world.queryFirst(Orbiters) ??
      world.spawn(Body({ mass: 12000, radius: MAX_RADIUS / 1.5 }), Orbiters);
    const orbiters = center.get(Orbiters)!;
    const first = orbiters.count;
    const target = count - 1;
    if (target === first) return center;
    orbiters.resize(target);

    const { position, velocity, mass, radius } = orbiters.columns;
    const {
      position: [cx, cy],
      velocity: [vx, vy],
      mass: centralMass,
    } = center.get(Body)!;
    const baseMass = 0.1;
    const massVariation = 0.8;
    for (let i = first; i < target; i++) {
      const x = randInRange(-4000, 4000);
      const y = randInRange(-100, 100);
      mass[i] = baseMass + randInRange(0, massVariation);

      // Start each orbit perpendicular to its radius in the moving center's frame.
      const distance = Math.hypot(x, y);
      const angularSpeed =
        distance === 0 ? 0 : Math.sqrt(centralMass / distance / mass[i] / SPEED) / distance;
      position[i * 2] = cx + x;
      position[i * 2 + 1] = cy + y;
      velocity[i * 2] = vx - y * angularSpeed;
      velocity[i * 2 + 1] = vy + x * angularSpeed;
      radius[i] = MAX_RADIUS * (mass[i] / (baseMass + massVariation)) + 1;
    }
    center.changed(Orbiters);
    return center;
  }

  return { initialize: () => setCount(BODY_COUNT), setCount };
});
