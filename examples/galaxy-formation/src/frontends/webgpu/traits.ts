import { required, trait } from 'koota';
import type { Camera } from './camera';
import type { Renderer } from './renderer';

export const WebGPURenderer = trait(required<Renderer>());
export const OrbitCamera = trait(required<Camera>());

// When the frame began in milliseconds and how many seconds passed since the one before. Stale is
// set when the sprites no longer show the world, and cleared once they are shaded and uploaded
export const Frame = trait({ now: 0, seconds: 0, stale: true });

// Speed is the megayears of simulation asked for per second of real time. Owed is the simulated
// time still to step at that speed, and rate the speed the machine kept up
export const Pace = trait({ speed: 1, owed: 0, rate: 0 });

// Where a black hole is shown. The simulation moves a black hole to the deepest point of the
// potential near it each step, a stand in for the dynamical friction that keeps a real one at its
// galaxy's center. Within the softening the well is nearly flat, so it hops between neighbors. A
// real black hole would drift along the middle of those hops, so the marker eases after them. The
// camera closes in to the size of the black hole, so it is kept in doubles
export const Marker = trait({ position: [0, 0, 0] });

// A burst of light that changes size and fades where something happened. It changes from one
// size to another, in the page's pixels, over its life in seconds
export const Flash = trait({
  position: [0, 0, 0],
  color: [0, 0, 0],
  age: 0,
  life: 0,
  from: 0,
  to: 0,
});
