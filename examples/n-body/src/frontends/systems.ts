import { R, type World } from 'koota';
import { Color, Object3D } from 'three';
import { SPEED } from '../bodies/config';
import { Circle, Position, Velocity } from '../bodies/traits';
import { Repulse } from '../repulsors/traits';
import { InstancedMesh } from './traits';

const dummy = new Object3D();
const color = new Color();

export function syncInstances(world: World) {
  const mesh = world.get(InstancedMesh)?.object;
  if (!mesh) return;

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
      const speed = Math.hypot(velocity.x, velocity.y);
      const intensity = Math.min((speed / 8) * Math.sqrt(SPEED), 1);
      const red = Math.floor((Math.max(0, intensity - 0.2) / 0.8) * 255);
      const green = Math.floor((Math.max(0, intensity - 0.7) / 0.3) * 255);
      const blue = Math.floor(intensity * 155 + 100);
      color.setRGB(red / 255, green / 255, blue / 255);
    }
    mesh.setColorAt(index, color);
    index++;
  });

  mesh.count = index;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor!.needsUpdate = true;
}
