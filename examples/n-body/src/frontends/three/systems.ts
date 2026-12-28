import { Global, R, system } from 'koota';
import { SPEED } from '../../bodies/config';
import { visitBodies } from '../bodies';
import { InstancedMesh, ThreeScene } from './traits';

/**
 * Writes one instance per body into the mesh, bodies first and repulsors after them. An instance
 * is a column-major matrix that scales and places a circle, and a color.
 */
export const syncInstances = system((world) => {
  const mesh = world.get(InstancedMesh);
  if (!mesh) return;
  const matrices = mesh.instanceMatrix.array;
  const colors = mesh.instanceColor!.array;
  const capacity = mesh.instanceMatrix.count;
  mesh.count = 0;
  visitBodies(world, ({ columns: { position, velocity, radius }, count }, repulsor) => {
    const rows = Math.min(count, capacity - mesh.count);
    for (let row = 0; row < rows; row++) {
      const instance = mesh.count++;
      const m = instance * 16;
      const scale = radius[row] / 60;
      matrices[m] = scale;
      matrices[m + 5] = scale;
      matrices[m + 10] = scale;
      matrices[m + 12] = position[row * 2];
      matrices[m + 13] = position[row * 2 + 1];
      matrices[m + 15] = 1;

      const c = instance * 3;
      if (repulsor) {
        colors[c] = 1;
        colors[c + 1] = 0;
        colors[c + 2] = 0;
        continue;
      }

      // Faster bodies are brighter.
      const speed = Math.hypot(velocity[row * 2], velocity[row * 2 + 1]);
      const intensity = Math.min((speed / 8) * Math.sqrt(SPEED), 1);
      colors[c] = Math.floor((Math.max(0, intensity - 0.2) / 0.8) * 255) / 255;
      colors[c + 1] = Math.floor((Math.max(0, intensity - 0.7) / 0.3) * 255) / 255;
      colors[c + 2] = Math.floor(intensity * 155 + 100) / 255;
    }
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor!.needsUpdate = true;
});

export const renderScene = system((world) => {
  world.query(R(Global(ThreeScene))).each(({ renderer, scene, camera }) => {
    renderer.render(scene, camera);
  });
});
