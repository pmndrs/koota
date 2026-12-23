import { Global, R, Self, system } from 'koota';
import { Vector3 } from 'three';
import { Camera, Follows } from '../camera/traits';
import { Input } from '../characters/traits';
import { Controls } from '../input/traits';
import { Rotation } from '../transform';
import { Player } from './traits';

const UP = new Vector3(0, 1, 0);
const cameraForward = new Vector3();
const cameraRight = new Vector3();

export const updatePlayerInput = system((world) => {
  world.query(Player, Input, R(Global(Controls)), Self).each((input, { x, y, jump }, entity) => {
    const cameraRotation = world.queryFirst(Camera, Follows(entity), Rotation)?.get(Rotation);

    if (cameraRotation) {
      cameraForward.set(0, 0, -1).applyQuaternion(cameraRotation);
      cameraForward.y = 0;

      if (cameraForward.lengthSq() > 0) {
        cameraForward.normalize();
        cameraRight.crossVectors(cameraForward, UP);
        input.x = cameraRight.x * x + cameraForward.x * y;
        input.y = -(cameraRight.z * x + cameraForward.z * y);
      } else {
        input.x = x;
        input.y = y;
      }
    } else {
      input.x = x;
      input.y = y;
    }

    input.jump = jump;
  });
});
