import { Global, R, system } from 'koota';
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { Camera, Follows, IsFirstPerson } from '../../../camera/traits';
import { ToolSwing } from '../../../items/traits';
import { IsGrounded, Velocity } from '../../../physics/traits';
import { Time } from '../../../time/traits';
import { setRotation } from '../rotation';
import { PixiScene } from '../traits';
import { HandMotion } from './traits';

/** Moves the first-person hand the way Minecraft does, with its speeds converted from ticks. */
export const moveHand = system((world) => {
  const player = world.queryFirst(Camera, IsFirstPerson, Follows('*'))?.targetFor(Follows);
  world
    .query(Global(HandMotion), R(Global(PixiScene, Time)))
    .each((motion, { hand: { object, arm } }, { delta }) => {
      object.visible = player !== undefined;
      if (!player) {
        motion.raised = 0;
        return;
      }

      // The view sways with each stride.
      const velocity = player.get(Velocity)!;
      const speed = Math.hypot(velocity.x, velocity.z);
      const sway = player.has(IsGrounded) ? Math.min(speed / 20, 0.1) : 0;
      motion.sway = MathUtils.damp(motion.sway, sway, 10, delta);
      motion.walked += speed * delta * 0.6;
      const stride = -motion.walked * Math.PI;
      object.position.set(
        Math.sin(stride) * motion.sway * 0.5,
        -Math.abs(Math.cos(stride) * motion.sway),
        0
      );
      const tilt = new Euler(
        MathUtils.degToRad(Math.abs(Math.cos(stride - 0.2) * motion.sway) * 5),
        0,
        MathUtils.degToRad(Math.sin(stride) * motion.sway * 3),
        'ZXY'
      );
      setRotation(object, new Quaternion().setFromEuler(tilt));

      // The hand comes up into view when first person starts.
      motion.raised = Math.min(motion.raised + delta * 8, 1);

      const swing = player.get(ToolSwing);
      const progress = swing ? Math.min(swing.elapsed / swing.duration, 1) : 0;
      const early = Math.sin(Math.sqrt(progress) * Math.PI);
      const late = Math.sin(progress ** 2 * Math.PI);
      arm.position.set(
        0.56 - 0.4 * early,
        -0.52 - 0.6 * (1 - motion.raised) + 0.2 * Math.sin(Math.sqrt(progress) * Math.PI * 2),
        -0.72 - 0.2 * Math.sin(progress * Math.PI)
      );
      const rotation = new Quaternion();
      for (const [axis, degrees] of [
        [new Vector3(0, 1, 0), 45 - late * 20],
        [new Vector3(0, 0, 1), early * -20],
        [new Vector3(1, 0, 0), early * -80],
        [new Vector3(0, 1, 0), -45],
      ] as const) {
        const step = new Quaternion().setFromAxisAngle(axis, MathUtils.degToRad(degrees));
        rotation.multiply(step);
      }
      setRotation(arm, rotation);
    });
});
