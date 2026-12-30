import { Global, R, Self, system } from 'koota';
import { MathUtils } from 'three';
import { Camera, Follows, IsFirstPerson } from '../../../camera/traits';
import { IsRiding, IsWalking } from '../../../characters/traits';
import { ToolSwing } from '../../../items/traits';
import { Velocity } from '../../../physics/traits';
import { Pig } from '../../../pigs/traits';
import { Player } from '../../../player/traits';
import { Time } from '../../../time/traits';
import { SceneObject } from '../traits';
import { CharacterRig } from './traits';

// The walk clips speed up with the character so the feet keep up with the ground.
export const posePlayer = system((world) => {
  world
    .query(Player, R(CharacterRig, Velocity, Global(Time)), Self)
    .each((rig, velocity, { delta }, player) => {
      // The camera sits inside the head in first person.
      const isFirstPerson = world.queryFirst(Camera, IsFirstPerson, Follows(player)) !== undefined;
      player.get(SceneObject)!.visible = !isFirstPerson;

      const speed = Math.hypot(velocity.x, velocity.z);
      if (player.has(IsRiding)) rig.play('riding', delta);
      else if (player.has(IsWalking))
        rig.play('walking_test', delta, MathUtils.clamp(speed * 1.5, 1, 8));
      else rig.play('still_test', delta);

      const swing = player.get(ToolSwing);
      if (swing) rig.layer('tool_swing', 'RightArm', swing.elapsed);
    });
});

export const posePigs = system((world) => {
  world
    .query(Pig, R(CharacterRig, Velocity, Global(Time)), Self)
    .each((rig, velocity, { delta }, pig) => {
      const speed = Math.hypot(velocity.x, velocity.z);
      const clip = pig.has(IsWalking) ? 'animation.pig.walk' : undefined;
      rig.play(clip, delta, MathUtils.clamp(speed * 0.5, 1, 4));
    });
});
