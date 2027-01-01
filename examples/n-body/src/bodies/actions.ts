import { createActions, type Entity } from 'koota';
import { BODY_COUNT, GRAVITY } from './config';
import { Circle, IsCentralMass, IsOrbiter, Mass, Position, Velocity } from './traits';

function randInRange(min: number, max: number) {
  return min + Math.random() * (max - min);
}

export const bodyActions = createActions((world) => {
  const spawnCentralMass = () =>
    world.spawn(IsCentralMass, Position, Velocity, Mass({ value: 12000 }), Circle({ radius: 36 }));

  const spawnOrbiter = (center: Entity) => {
    const position = center.get(Position)!;
    const velocity = center.get(Velocity)!;
    const x = randInRange(-4000, 4000);
    const y = randInRange(-100, 100);
    const mass = randInRange(0.1, 0.9);

    // Start at a right angle to the line to the center, moving along with it. Lighter orbiters
    // start faster, which spreads them out.
    const distance = Math.hypot(x, y);
    const speed = Math.sqrt((GRAVITY * center.get(Mass)!.value) / distance / mass);
    world.spawn(
      IsOrbiter,
      Position({ x: position.x + x, y: position.y + y }),
      Velocity({
        x: velocity.x - (y / distance) * speed,
        y: velocity.y + (x / distance) * speed,
      }),
      Mass({ value: mass }),
      Circle({ radius: mass * 60 })
    );
  };

  // The count includes the central mass and leaves out repulsors.
  const setCount = (count: number) => {
    const center = world.queryFirst(IsCentralMass) ?? spawnCentralMass();
    const orbiters = world.query(IsOrbiter);
    const missing = count - 1 - orbiters.length;
    if (missing < 0) orbiters.destroy(-missing);
    for (let i = 0; i < missing; i++) spawnOrbiter(center);
  };

  return {
    initialize: () => setCount(BODY_COUNT),
    setCount,
    clear: () => world.query(Mass).destroy('all'),
  };
});
