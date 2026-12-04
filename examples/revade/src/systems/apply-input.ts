import { Global, type World } from 'koota';
import * as THREE from 'three';
import { Input, IsPlayer, Movement, Time, Transform } from '../traits';

const UP = new THREE.Vector3(0, 1, 0);
const tmpvec3 = new THREE.Vector3();

export function applyInput(world: World) {
  world
    .query(IsPlayer, Input, Transform, Movement, Global(Time))
    .each((input, transform, { velocity, thrust }, { delta }) => {
      velocity.add(tmpvec3.set(input.x, input.y, 0).multiplyScalar(thrust * delta * 100));
      transform.quaternion.setFromUnitVectors(UP, velocity.clone().normalize());
    });
}
