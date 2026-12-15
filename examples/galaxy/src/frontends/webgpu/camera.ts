import { mat4, spherical, vec3 } from 'math';

/**
 * A camera that orbits a target. Dragging turns it around the target, and the wheel or the up and
 * down arrows move it closer or farther. Turns and zooms ease out, and with no input it
 * slowly circles on its own.
 */
export function createCamera() {
  const camera = {
    target: vec3.create(),
    // The way from the target to the camera, one unit long
    back: vec3.create(),
    // Distance, angle around the y axis from +z, and angle down from +y
    orbit: spherical.create(),
    // Turn and zoom still to be applied, eased out over the next frames. Zoom is in e-folds of
    // the distance
    spin: { theta: 0, phi: 0, zoom: 0, wheel: 0 },
    // Which way a held arrow key zooms, in for -1 and out for 1
    zooming: 0,
    view: mat4.create(),
    projection: mat4.create(),
    magnification: 1,
    shimmerLag: 0,
    get fov() {
      return 2 * Math.atan(Math.tan((25 * Math.PI) / 180) / this.magnification);
    },
  };
  // Looks across the disk at a low angle. The halo spins about the y axis, so the disk forms flat
  // across x and z
  spherical.setFromVec3(camera.orbit, [0, 12, 32]);

  return camera;
}

export type Camera = ReturnType<typeof createCamera>;
const up = vec3.fromValues(0, 1, 0);

/**
 * Applies a share of the pending turn and zoom and the slow circling, then rebuilds the matrices.
 * A held arrow adds two e-folds of distance a second to the pending zoom.
 */
export function updateCamera(camera: Camera, seconds: number, aspect: number) {
  const share = 1 - 0.95 ** (60 * seconds);
  const { orbit, spin } = camera;
  const previous = orbit[0] / camera.magnification;
  spin.zoom += 2 * camera.zooming * seconds;
  // Apply 95% of a wheel scroll in a quarter second at any frame rate.
  const wheel = spin.wheel * (1 - Math.exp(-12 * seconds));
  spin.wheel -= wheel;
  // The nearest is inside the dark disk of even the first black hole, a few hundred thousand
  // kilometers, so zooming all the way in sees only black
  orbit[0] = Math.min(Math.max(orbit[0] * Math.exp(spin.zoom * share + wheel), 1e-12), 2000);
  orbit[1] += spin.theta * share - 0.0314 * seconds;
  orbit[2] += spin.phi * share;
  spin.theta -= spin.theta * share;
  spin.phi -= spin.phi * share;
  spin.zoom -= spin.zoom * share;
  spherical.makeSafe(orbit, orbit);

  // Turns from the way the camera looks, then moves the target to the distance in front of it.
  // Built from a direction rather than from the eye less the target, so the camera can close to a
  // black hole's size where the two differ by less than their rounding
  spherical.toVec3(camera.back, [1, orbit[1], orbit[2]]);
  mat4.lookAt(camera.view, camera.back, [0, 0, 0], up);
  const [x, y, z] = camera.target;
  const { view } = camera;
  for (let row = 0; row < 3; row++) {
    view[12 + row] = -(view[row] * x + view[4 + row] * y + view[8 + row] * z);
  }
  view[14] -= orbit[0];
  // Inside the star field the remaining trip produces very little parallax.
  // Gradually narrow the lens from 200 pc down to a few AU.
  const focus = Math.min(1, Math.max(0, Math.log10(0.2 / orbit[0]) / 7));
  camera.magnification = 1 + 1.4 * focus * focus * (3 - 2 * focus);
  // Ease the glints through the change in log scale without slowing the camera.
  const distance = orbit[0] / camera.magnification;
  camera.shimmerLag = (camera.shimmerLag + Math.log(distance / previous)) * Math.exp(-10 * seconds);
  // Keep passing stars in view inside the last parsec.
  mat4.perspectiveZO(camera.projection, camera.fov, aspect, Math.min(0.0001, 0.01 * orbit[0]), 5000);
}
