import { f32, required, trait } from 'koota';
import type { Camera } from './camera';
import { createPlayback } from './playback';
import type { Renderer } from './renderer';

export const WebGPURenderer = trait(required<Renderer>());
export const Playback = trait(createPlayback);
export const OrbitCamera = trait(required<Camera>());

// Masses in solar masses, radius in kpc and rates in solar masses per Myr. Counts are simulation
// particles of each kind
export const Frame = trait({
  stellarMass: 0,
  gasMass: 0,
  darkMatterMass: 0,
  starCount: 0,
  gasCount: 0,
  darkMatterCount: 0,
  metallicity: 0,
  halfMassRadius: 0,
  formationRate: 0,
});

// Where a black hole is shown. The simulation moves a black hole to the deepest point of the
// potential near it each step, a stand in for the dynamical friction that keeps a real one at its
// galaxy's center. Within the softening the well is nearly flat, so it hops between neighbors. A
// real black hole would drift along the middle of those hops, so the marker eases after them. The
// camera closes in to the size of the black hole, so it is kept in doubles
export const Marker = trait({ position: [0, 0, 0], velocity: [0, 0, 0], glow: 0 });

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
 * Position and size are in kiloparsecs. For stars, size is the random spread and drift adds
 * shear in kpc along the orbit. Gas uses its velocity in kpc/Myr to stretch clouds along the flow.
 * Key seeds the same light samples and cloud structure every frame. Dust attenuates
 * background light and nebula is the emission from ionized gas around young stars.
 */
export const Sprite = trait({
  position: f32([0, 0, 0]),
  light: f32([0, 0, 0]),
  size: f32(0),
  key: f32(-1),
  // Stellar age in Myr and the radius of the parent gas kernel in kpc.
  age: f32(0),
  birthRadius: f32(0.3),
  drift: f32([0, 0, 0]),
  dust: f32(0),
  nebula: f32([0, 0, 0]),
});

// How bright what shines typically is per area, the average of each body's brightness weighted by
// the light it sends, for a frontend to set its exposure by. It belongs to the galaxy, not the
// view, so it stays the same as the camera moves
export const Brightness = trait({ typical: 0 });
