import { mat4, spherical, vec3 } from 'math';

/**
 * A camera that orbits a target. Dragging turns it around the target, and the wheel or the up and
 * down arrows move it closer or farther. Turns and arrow zooms ease out, and with no input it
 * slowly circles on its own.
 */
export function createCamera(canvas: HTMLCanvasElement) {
  const camera = {
    target: vec3.create(),
    eye: vec3.create(),
    // Distance, angle around the y axis from +z, and angle down from +y
    orbit: spherical.create(),
    // Turn and zoom still to be applied, eased out over the next frames. Zoom is in e-folds of
    // the distance
    spin: { theta: 0, phi: 0, zoom: 0 },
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
      camera.orbit[0] = Math.min(
        Math.max(camera.orbit[0] * Math.exp(event.deltaY * 0.001), 0.02),
        2000
      );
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
 * A held arrow adds about one e-fold of distance a second to the pending zoom.
 */
export function updateCamera(camera: Camera, seconds: number, aspect: number) {
  const share = 1 - 0.95 ** (60 * seconds);
  const { orbit, spin } = camera;
  spin.zoom += camera.zooming * seconds;
  // The nearest is far inside the black hole's dark disk, so zooming all the way in sees only black
  orbit[0] = Math.min(Math.max(orbit[0] * Math.exp(spin.zoom * share), 0.02), 2000);
  orbit[1] += spin.theta * share - 0.0314 * seconds;
  orbit[2] += spin.phi * share;
  spin.theta -= spin.theta * share;
  spin.phi -= spin.phi * share;
  spin.zoom -= spin.zoom * share;
  spherical.makeSafe(orbit, orbit);

  spherical.toVec3(camera.eye, orbit);
  vec3.add(camera.eye, camera.eye, camera.target);
  mat4.lookAt(camera.view, camera.eye, camera.target, up);
  mat4.perspectiveZO(camera.projection, camera.fov, aspect, 0.01, 5000);
}
