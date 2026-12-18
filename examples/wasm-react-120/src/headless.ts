import { actions, Position, Time, Wall, world } from './balls';
import { simulate } from './schedule';

world.set(Wall, { width: 1600, height: 900 });
const { createBall } = actions(world);
for (let i = 0; i < 1000; i++) {
  createBall().set(Position, { x: Math.random() * 800 + 100, y: Math.random() * 500 + 100 });
}
setInterval(() => {
  world.set(Time, { now: performance.now() });
  simulate(world);
}, 1000 / 120);
