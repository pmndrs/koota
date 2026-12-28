import { Not, R, system } from 'koota';
import {
  Awareness,
  Fatigue,
  IsAlert,
  IsFleeing,
  IsSelected,
  IsVisible,
  Position,
  Velocity,
} from '../../../scenarios/crowd/traits';
import { createScenario as create } from '../scenarios/crowd';

/** The walks of the crowd in systems, where the Vite plugin compiles them. The rest is shared. */
const move = system((world) => {
  world.query(Position, R(Velocity)).each((position, velocity) => {
    position.x += velocity.x;
    position.y += velocity.y;
  });
});

const draw = system((world, drawn: Float64Array) => {
  let n = 0;
  world.query(R(Position), IsVisible).each((position) => {
    drawn[n++] = position.x;
    drawn[n++] = position.y;
  });
  return n;
});

const think = system((world) => {
  world.query(R(Velocity), Fatigue, IsFleeing).each((velocity, fatigue) => {
    fatigue.value += velocity.x + velocity.y;
  });
  world.query(Awareness, IsAlert, Not(IsSelected)).each((awareness) => {
    awareness.level++;
  });
});

export function createScenario() {
  return create(undefined, (world, drawn) => ({
    move: () => move(world),
    draw: () => draw(world, drawn),
    think: () => think(world),
  }));
}
