import { Global, Index, Not, R, system } from 'koota';
import { Color, Matrix4 } from 'three';
import { Circle, Position, Velocity } from '../../bodies/traits';
import { Repulsor } from '../../repulsors/traits';
import { InstancedMesh, ThreeScene } from './traits';

/** Places one instance of the circle per body. Repulsors come last, so they draw on top. */
export const syncInstances = system((world) => {
  const mesh = world.get(InstancedMesh);
  if (!mesh) return;
  const matrix = new Matrix4();
  const color = new Color();

  const place = (index: number, { x, y }: { x: number; y: number }, radius: number) => {
    matrix.makeScale(radius, radius, 1).setPosition(x, y, 0);
    mesh.setMatrixAt(index, matrix);
  };

  const bodies = world.query(R(Position, Velocity, Circle), Not(Repulsor), Index);
  bodies.each((position, velocity, circle, index) => {
    // Faster bodies are brighter.
    const intensity = Math.min(Math.hypot(velocity.x, velocity.y) / 800, 1);
    color.r = Math.max(0, intensity - 0.2) / 0.8;
    color.g = Math.max(0, intensity - 0.7) / 0.3;
    color.b = 0.4 + intensity * 0.6;
    place(index, position, circle.radius);
    mesh.setColorAt(index, color);
  });

  const repulsors = world.query(R(Position, Circle), Index, Repulsor);
  color.setRGB(1, 0, 0);
  repulsors.each((position, circle, index) => {
    place(bodies.length + index, position, circle.radius);
    mesh.setColorAt(bodies.length + index, color);
  });

  mesh.count = Math.min(bodies.length + repulsors.length, mesh.instanceMatrix.count);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor!.needsUpdate = true;
});

export const renderScene = system((world) => {
  world.query(R(Global(ThreeScene))).each(({ renderer, scene, camera }) => {
    renderer.render(scene, camera);
  });
});
