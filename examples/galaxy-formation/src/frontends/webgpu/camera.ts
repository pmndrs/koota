import { mat4, spherical, vec3 } from 'math';

/**
 * A camera that orbits a target. Dragging turns it around the target, and the wheel or the up and
 * down arrows move it closer or farther. Turns and zooms ease out, and with no input it
 * slowly circles on its own.
 */
export function createCamera(canvas: HTMLCanvasElement) {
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
    fov: (50 * Math.PI) / 180,
  };
  // Looks across the disk at a low angle. The halo spins about the y axis, so the disk forms flat
  // across x and z
  spherical.setFromVec3(camera.orbit, [0, 12, 32]);

  const drag = { active: false, x: 0, y: 0 };
  canvas.addEventListener('pointerdown', (event) => {
    drag.active = true;
    drag.x = event.clientX;
    drag.y = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointerup', () => {
    drag.active = false;
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag.active) return;
    // A drag across the canvas's height turns the camera once around
    camera.spin.theta -= (2 * Math.PI * (event.clientX - drag.x)) / canvas.clientHeight;
    camera.spin.phi -= (2 * Math.PI * (event.clientY - drag.y)) / canvas.clientHeight;
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      // Reversing the wheel cancels the rest of the previous scroll.
      if (camera.spin.wheel * event.deltaY < 0) camera.spin.wheel = 0;
      camera.spin.wheel += event.deltaY * 0.002;
    },
    { passive: false }
  );
  // Captured before the speed slider sees them, so the up and down arrows always zoom
  const arrows: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 };
  window.addEventListener(
    'keydown',
    (event) => {
      if (!(event.key in arrows)) return;
      event.preventDefault();
      camera.zooming = arrows[event.key];
    },
    true
  );
  window.addEventListener('keyup', (event) => {
    if (arrows[event.key] === camera.zooming) camera.zooming = 0;
  });
  window.addEventListener('blur', () => {
    camera.zooming = 0;
  });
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
  mat4.perspectiveZO(camera.projection, camera.fov, aspect, Math.min(0.01, 0.1 * orbit[0]), 5000);
}
