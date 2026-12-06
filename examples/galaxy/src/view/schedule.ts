import { R, type World } from 'koota';
import { Color, Object3D, type InstancedMesh } from 'three';
import { Circle, Position, Velocity } from '../bodies/traits';
import { Repulse } from '../repulsors/traits';
import { colorFromSpeed } from './color';

const dummy = new Object3D();
const color = new Color();

export function initializeInstances(mesh: InstancedMesh) {
  mesh.count = 0;
  mesh.setColorAt(0, color.setRGB(1, 1, 1));
}

export function stepGalaxyView(world: World, mesh: InstancedMesh) {
  let index = 0;
  world.query(R(Position, Circle, Velocity)).each((position, circle, velocity, entity) => {
    if (index === mesh.instanceMatrix.count) return;

    dummy.position.set(position.x, position.y, 0);
    dummy.scale.setScalar(circle.radius / 60);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);

    if (entity.has(Repulse)) {
      color.setRGB(1, 0, 0);
    } else {
      const { r, g, b } = colorFromSpeed(Math.hypot(velocity.x, velocity.y));
      color.setRGB(r / 255, g / 255, b / 255);
    }
    mesh.setColorAt(index, color);
    index++;
  });

  mesh.count = index;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor!.needsUpdate = true;
}
