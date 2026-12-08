import { R, type World } from 'koota';
import { Euler, MathUtils, Matrix4, Vector3 } from 'three';
import { Pointer, Wheel } from '../input/traits';
import { Time } from '../time/traits';
import { Position, Rotation } from '../transform';
import {
  Camera,
  FirstPersonController,
  Follows,
  IsFirstPerson,
  IsThirdPerson,
  OrbitController,
} from './traits';

export function subscribeCameraControllerSwap(world: World) {
  const unsubscribeFirstPerson = world.onAdd(IsFirstPerson, (camera) => {
    const controller = camera.get(FirstPersonController);
    const forwardRotation = camera.targetFor(Follows)?.get(Rotation) ?? camera.get(Rotation);
    if (!controller || !forwardRotation) return;

    const euler = new Euler().setFromQuaternion(forwardRotation, 'YXZ');
    camera.set(FirstPersonController, { ...controller, yaw: euler.y, pitch: 0 });
  });

  const unsubscribeThirdPerson = world.onRemove(IsFirstPerson, (camera) => {
    const firstPerson = camera.get(FirstPersonController);
    const orbit = camera.get(OrbitController);
    if (!firstPerson || !orbit) return;

    orbit.spherical.theta = firstPerson.yaw;
    orbit.spherical.phi = MathUtils.clamp(
      Math.PI / 2 + firstPerson.pitch,
      0.000001,
      Math.PI - 0.000001
    );
    orbit.velocity.set(0, 0, 0);
    camera.changed(OrbitController);
  });

  return () => {
    unsubscribeFirstPerson();
    unsubscribeThirdPerson();
  };
}

const euler = new Euler(0, 0, 0, 'YXZ');

export function updateFirstPersonController(world: World) {
  const pointer = world.get(Pointer)!;

  world.query(Camera, IsFirstPerson, FirstPersonController).each((controller, entity) => {
    if (pointer.buttons === 0) return;

    controller.yaw -= pointer.delta.x * Math.PI * controller.rotateSpeed;
    controller.pitch = MathUtils.clamp(
      controller.pitch + pointer.delta.y * Math.PI * controller.rotateSpeed,
      -Math.PI / 2 + 0.01,
      Math.PI / 2 - 0.01
    );

    const target = entity.targetFor(Follows);
    const targetRotation = target?.get(Rotation);

    if (target && targetRotation) {
      targetRotation.setFromEuler(euler.set(0, controller.yaw, 0));
      target.changed(Rotation);
    }
  });
}

export function applyFirstPerson(world: World) {
  world
    .query(Camera, IsFirstPerson, R(FirstPersonController), Follows('*'), Position, Rotation)
    .each((controller, target, position, rotation) => {
      const targetPosition = target.get(Position);
      if (!targetPosition) return;

      position.copy(targetPosition).add(controller.offset);
      rotation.setFromEuler(euler.set(controller.pitch, controller.yaw, 0));
    });
}
const UP = new Vector3(0, 1, 0);
const matrix = new Matrix4();

export function updateOrbitController(world: World) {
  const pointer = world.get(Pointer)!;
  const wheel = world.get(Wheel)!;

  world.query(IsThirdPerson, OrbitController).each((controller) => {
    const { velocity, rotateSpeed, zoomSpeed, damping } = controller;

    // Damping-scaled impulses preserve travel while changing coast time.
    if (pointer.buttons !== 0) {
      velocity.theta -= pointer.delta.x * Math.PI * rotateSpeed * damping;
      velocity.phi += pointer.delta.y * Math.PI * rotateSpeed * damping;
    }

    // Log-space zoom scales evenly at every distance.
    velocity.radius += Math.log(1.1) * wheel.delta * zoomSpeed * damping;
  });
}

export function moveOrbit(world: World) {
  const { delta } = world.get(Time)!;

  world.query(IsThirdPerson, OrbitController).each((controller) => {
    const { spherical, velocity, damping, minDistance, maxDistance } = controller;

    spherical.theta += velocity.theta * delta;
    spherical.phi += velocity.phi * delta;
    // Integrate radius in log space.
    spherical.radius *= Math.exp(velocity.radius * delta);

    // Stop velocity at distance limits.
    const radius = MathUtils.clamp(spherical.radius, minDistance, maxDistance);
    if (radius !== spherical.radius) velocity.radius = 0;
    spherical.radius = radius;

    const phi = spherical.phi;
    // Avoid singularities at the poles.
    spherical.makeSafe();
    if (spherical.phi !== phi) velocity.phi = 0;

    velocity.theta = MathUtils.damp(velocity.theta, 0, damping, delta);
    velocity.phi = MathUtils.damp(velocity.phi, 0, damping, delta);
    velocity.radius = MathUtils.damp(velocity.radius, 0, damping, delta);
  });
}

export function applyOrbit(world: World) {
  world
    .query(IsThirdPerson, R(OrbitController), Position, Rotation)
    .each((controller, position, rotation) => {
      const { spherical, target } = controller;

      position.setFromSpherical(spherical).add(target);
      matrix.lookAt(position, target, UP);
      rotation.setFromRotationMatrix(matrix);
    });
}

export function updateFollowTarget(world: World) {
  world.query(Follows('*'), OrbitController).each((target, controller) => {
    const targetPosition = target.get(Position);

    if (targetPosition) controller.target.copy(targetPosition);
  });
}
