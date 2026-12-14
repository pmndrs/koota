import { f32, required, trait } from 'koota';
import type { Camera } from './camera';
import type { Renderer } from './renderer';

export const WebGPURenderer = trait(required<Renderer>());
export const OrbitCamera = trait(required<Camera>());

export const Readout = trait(required<HTMLElement>());

// Total mass of the stars in the most recent simulation snapshot, in solar masses.
export const Frame = trait({ stellarMass: 0 });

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

/**
 * What a body looks like, in single precision columns a renderer uploads as they are. The
 * simulation keeps doubles, so shading narrows them into these and nothing is packed again.
 *
 * Position and size are in kiloparsecs. Light is the body's color times its brightness. Key is a
 * number that stays with the body from frame to frame, for a renderer to scatter what it breaks
 * it into by. Drift is how far what a star cluster breaks into has spread each way along its path,
 * in kiloparsecs on each axis. Dust is how much a gas particle dims the light that passes through
 * it. Nebula is the light of the gas a young cluster ionizes around it.
 */
export const Sprite = trait({
  position: f32([0, 0, 0]),
  light: f32([0, 0, 0]),
  size: f32(0),
  key: f32(-1),
  drift: f32([0, 0, 0]),
  dust: f32(0),
  nebula: f32([0, 0, 0]),
});

// How bright what shines typically is per area, the average of each body's brightness weighted by
// the light it sends, for a frontend to set its exposure by. It belongs to the galaxy, not the
// view, so it stays the same as the camera moves
export const Brightness = trait({ typical: 0 });
