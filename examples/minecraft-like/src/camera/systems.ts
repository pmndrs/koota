import { Global, R, Self, system } from 'koota';
import { Euler, MathUtils, Matrix4, Vector3 } from 'three';
import { Look } from '../input/traits';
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

export const subscribeCameraControllerSwap = system((world) => {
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
    camera.markChanged(OrbitController);
  });

  return () => {
    unsubscribeFirstPerson();
    unsubscribeThirdPerson();
  };
});

const euler = new Euler(0, 0, 0, 'YXZ');

export const updateFirstPersonController = system((world) => {
  world
    .query(Camera, IsFirstPerson, FirstPersonController, R(Global(Look)), Self)
    .each((controller, look, entity) => {
      if (look.yaw === 0 && look.pitch === 0) return;

      controller.yaw += look.yaw * controller.rotateSpeed;
      controller.pitch = MathUtils.clamp(
        controller.pitch + look.pitch * controller.rotateSpeed,
        -Math.PI / 2 + 0.01,
        Math.PI / 2 - 0.01
      );

      const target = entity.targetFor(Follows);
      const targetRotation = target?.get(Rotation);

      if (target && targetRotation) {
        targetRotation.setFromEuler(euler.set(0, controller.yaw, 0));
        target.markChanged(Rotation);
      }
    });
});

export const applyFirstPerson = system((world) => {
  world
    .query(Camera, IsFirstPerson, R(FirstPersonController), Follows('*'), Position, Rotation)
    .each((controller, target, position, rotation) => {
      const targetPosition = target.get(Position);
      if (!targetPosition) return;

      position.copy(targetPosition).add(controller.offset);
      rotation.setFromEuler(euler.set(controller.pitch, controller.yaw, 0));
    });
});
const UP = new Vector3(0, 1, 0);
const matrix = new Matrix4();

export const updateOrbitController = system((world) => {
  world.query(IsThirdPerson, OrbitController, R(Global(Look))).each((controller, look) => {
    const { velocity, rotateSpeed, zoomSpeed, damping } = controller;

    // Damping-scaled impulses preserve travel while changing coast time.
    velocity.theta += look.yaw * rotateSpeed * damping;
    velocity.phi += look.pitch * rotateSpeed * damping;

    // Log-space zoom scales evenly at every distance.
    velocity.radius += Math.log(1.1) * look.zoom * zoomSpeed * damping;
  });
});

export const moveOrbit = system((world) => {
  world.query(IsThirdPerson, OrbitController, R(Global(Time))).each((controller, { delta }) => {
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
});

export const applyOrbit = system((world) => {
  world
    .query(IsThirdPerson, R(OrbitController), Position, Rotation)
    .each((controller, position, rotation) => {
      const { spherical, target } = controller;

      position.setFromSpherical(spherical).add(target);
      matrix.lookAt(position, target, UP);
      rotation.setFromRotationMatrix(matrix);
    });
});

export const updateFollowTarget = system((world) => {
  world.query(Follows('*'), OrbitController).each((target, controller) => {
    const targetPosition = target.get(Position);

    if (targetPosition) controller.target.copy(targetPosition);
  });
});
