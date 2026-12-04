import { Global, R, type World } from 'koota';
import * as THREE from 'three';
import { Avoidance, Movement, SpatialHashMap, Transform } from '../traits';

const acceleration = new THREE.Vector3();

export function updateAvoidance(world: World) {
  world
    .query(R(Avoidance, Transform), Movement, R(Global(SpatialHashMap)))
    .each((avoidance, { position }, { velocity }, spatialHashMap) => {
      let neighbors = spatialHashMap.getNearbyEntities(
        position.x,
        position.y,
        position.z,
        avoidance.range,
        avoidance.neighbors
      );

      // Only avoid other avoidance entities
      neighbors = neighbors.filter((neighbor) => {
        return (
          neighbor.has(Avoidance) &&
          neighbor.get(Transform)!.position.distanceTo(position) <= avoidance.range
        );
      });

      if (neighbors.length) {
        acceleration.setScalar(0);

        for (const neighbor of neighbors) {
          acceleration.add(neighbor.get(Transform)!.position).sub(position);
        }

        acceleration.divideScalar(-neighbors.length).normalize().multiplyScalar(2);
        velocity.add(acceleration);
      }
    });
}
