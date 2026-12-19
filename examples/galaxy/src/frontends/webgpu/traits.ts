import { f32, required, trait } from 'koota';
import type { Camera } from './camera';
import { createLens } from './lens';
import { createPlayback } from './playback';
import type { Renderer } from './renderer';

export const WebGPURenderer = trait(required<Renderer>());
export const Playback = trait(createPlayback);
export const OrbitCamera = trait(required<Camera>());

// Where a black hole is shown. The simulation moves a black hole to the deepest point of the
// potential near it each step, a stand in for the dynamical friction that keeps a real one at its
// galaxy's center. Within the softening the well is nearly flat, so it hops between neighbors. A
// real black hole would drift along the middle of those hops, so the marker eases after them. The
// camera closes in to the size of the black hole, so it is kept in doubles
export const Marker = trait({
  position: [0, 0, 0],
  velocity: [0, 0, 0],
  lens: createLens,
});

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
 * What a renderer draws a body from, in single precision columns it uploads as they are. The
 * simulation keeps doubles, so a snapshot narrows them into these and nothing is packed again.
 *
 * Position and size are in kiloparsecs. For stars, size is the random spread and drift adds
 * shear in kpc along the orbit. Gas uses its velocity in kpc/Myr to stretch clouds along the flow.
 * Key seeds the same light samples and cloud structure every frame.
 *
 * Gas and stars are lit on the GPU. Gas is sent as it is: its size is the width of its kernel and
 * its state is its mass density, internal energy per unit mass, metal mass fraction and mass. A
 * star is lit from its age and current mass. Dark matter uses its position and mass.
 */
export const Sprite = trait({
  position: f32([0, 0, 0]),
  size: f32(0),
  key: f32(-1),
  // Stellar age in Myr and the radius of the parent gas kernel in kpc.
  age: f32(0),
  birthRadius: f32(0),
  drift: f32([0, 0, 0]),
  state: f32([0, 0, 0, 0]),
  incident: f32([0, 0, 0, 0]),
});
