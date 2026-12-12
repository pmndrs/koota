import { createActions, Or } from 'koota';
import { BODY_COUNT, MAX_RADIUS, SPEED } from './config';
import { Acceleration, Circle, IsCentralMass, IsOrbiter, Mass, Position, Velocity } from './traits';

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
      world.queryFirst(IsCentralMass) ??
      world.spawn(
        Position,
        Velocity,
        Mass({ value: 12000 }),
        Circle({ radius: MAX_RADIUS / 1.5 }),
        Acceleration,
        IsCentralMass
      );
    const orbiters = world.query(IsOrbiter);
    const target = count - 1;
    if (target < orbiters.length) {
      orbiters.forEach((entity, index) => {
        if (index >= target) entity.destroy();
      });
      return;
    }

    const position = center.get(Position)!;
    const velocity = center.get(Velocity)!;
    const centralMass = center.get(Mass)!.value;
    const baseMass = 0.1;
    const massVariation = 0.8;
    for (let i = orbiters.length; i < target; i++) {
      const x = randInRange(-4000, 4000);
      const y = randInRange(-100, 100);
      const mass = baseMass + randInRange(0, massVariation);

      // Start each orbit perpendicular to its radius in the moving center's frame.
      const distance = Math.hypot(x, y);
      const angularSpeed =
        distance === 0 ? 0 : Math.sqrt(centralMass / distance / mass / SPEED) / distance;
      world.spawn(
        Position({ x: position.x + x, y: position.y + y }),
        Velocity({ x: velocity.x - y * angularSpeed, y: velocity.y + x * angularSpeed }),
        Mass({ value: mass }),
        Circle({ radius: MAX_RADIUS * (mass / (baseMass + massVariation)) + 1 }),
        Acceleration,
        IsOrbiter
      );
    }
  }

  return {
    initialize: () => {
      setCount(BODY_COUNT);
      return world.query(Or(IsCentralMass, IsOrbiter)).toArray();
    },
    setCount,
  };
});
