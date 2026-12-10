import { createActions, type Entity } from 'koota';
import { springActions } from '../springs/actions';
import { Scale, ScaleSpring } from '../springs/traits';
import { Time } from '../time/traits';
import { Ball, Bounds, Position, Velocity, WobblesOnHover, WobblesOnIdle } from './traits';

function randomCoordinate(size: number, radius: number) {
  const inset = Math.min(radius, size / 2);
  return inset + Math.random() * (size - 2 * inset);
}

export const ballActions = createActions((world) => {
  function spawn(radius = 10) {
    const { width, height } = world.get(Bounds)!;
    return world.spawn(
      Ball({ radius }),
      Position({ x: randomCoordinate(width, radius), y: randomCoordinate(height, radius) }),
      Velocity,
      Scale,
      ScaleSpring
    );
  }

  return {
    spawn,
    initialize() {
      const start = world.get(Time)!.current;
      const balls: Entity[] = [];
      for (let i = 0; i < 1_000; i++) {
        const ball = spawn(4 + Math.random() * 16);
        ball.set(Ball, {
          color: {
            r: Math.floor(Math.random() * 200) + 30,
            g: Math.floor(Math.random() * 200) + 30,
            b: Math.floor(Math.random() * 200) + 30,
          },
        });
        ball.set(ScaleSpring, { stiffness: 180, damping: 0.3 });
        ball.add(
          WobblesOnHover({ strength: 2 }),
          WobblesOnIdle({ startsAt: start + i * 300, strength: 5 })
        );
        balls.push(ball);
      }
      return balls;
    },
    hover: (entity: Entity) => {
      const hover = entity.get(WobblesOnHover);
      if (hover) springActions(world).impulse(entity, hover.strength);
    },
  };
});
