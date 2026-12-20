import { createActions, type Entity } from 'koota';
import { Position, Rotation } from '../transform';
import {
  Camera,
  FirstPersonController,
  Follows,
  IsFirstPerson,
  IsThirdPerson,
  OrbitController,
} from './traits';

export const cameraActions = createActions((world) => ({
  spawn: (target: Entity) =>
    world.spawn(
      Camera,
      Position,
      Rotation,
      OrbitController,
      FirstPersonController,
      IsThirdPerson,
      Follows(target)
    ),
  togglePerspective: () => {
    world.query(Camera).forEach((camera) => {
      const perspective = camera.has(IsFirstPerson) ? IsThirdPerson : IsFirstPerson;

      camera.remove(IsFirstPerson, IsThirdPerson);
      camera.add(perspective);
    });
  },
}));
