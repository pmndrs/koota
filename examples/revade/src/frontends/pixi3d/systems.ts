import { Global, R, Self, system } from 'koota';
import { Explosion, IsShieldVisible } from '../../combat/traits';
import { Controls } from '../../input/traits';
import { Transform } from '../../motion/traits';
import { Time } from '../../time/traits';
import { Growth, SceneObject, Ship, Sparks } from './traits';

export const syncTransforms = system((world) => {
  world.query(R(Transform, SceneObject)).each(({ position, quaternion }, object) => {
    object.position.set(position.$0, position.$1, position.$2);
    object.rotationQuaternion.set(quaternion.$0, quaternion.$1, quaternion.$2, quaternion.$3);
  });
});

export const growObjects = system((world) => {
  world
    .query(Growth, R(SceneObject, Global(Time)), Self)
    .each((growth, object, { delta }, entity) => {
      growth.progress = Math.min(growth.progress + delta * 2, 1);
      object.scale.set(1 - (1 - growth.progress) ** 3);
      if (growth.progress === 1) entity.remove(Growth);
    });
});

export const syncShip = system((world) => {
  world
    .query(R(Ship, Global(Controls, Time)), Self)
    .each(({ flame, shield }, { x, y }, { current }, player) => {
      shield.visible = player.has(IsShieldVisible);
      flame.visible = x !== 0 || y !== 0;
      // The flame flickers in length and stays attached to the stern.
      const length = 0.8 + Math.sin(current / 100) * 0.2;
      flame.scale.y = length;
      flame.y = -(1 + length) / 2;
    });
});

export const syncExplosions = system((world) => {
  world.query(R(Explosion, Sparks)).each(({ age, duration }, { material, sparks }) => {
    const remaining = Math.max(0, 1 - age / duration);
    material.baseColor.a = remaining;
    for (const { mesh, x, y } of sparks) {
      mesh.position.set(x * age * 40, y * age * 40, 0);
      mesh.scale.set(remaining);
    }
  });
});
