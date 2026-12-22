import { Global, R, Self, system } from 'koota';
import { random } from 'math/random';
import { Input } from '../characters/traits';
import { IsGrounded, Velocity } from '../physics/traits';
import { Rides } from '../riding/traits';
import { Time } from '../time/traits';
import { Wander } from './traits';
export const updateWanderInput = system((world) => {
  world
    .query(Wander, Input, R(Velocity, Global(Time)), Self)
    .each((wander, input, velocity, { delta }, entity) => {
      // A rider is steering, so the mount has no mind of its own.
      if (world.queryFirst(Rides(entity))) return;

      const isWalking = wander.heading.lengthSq() > 0;
      wander.timer -= delta;

      // Walking into a block goes nowhere, so give up on that heading early.
      if (isWalking && entity.has(IsGrounded) && Math.hypot(velocity.x, velocity.z) < 0.1) {
        wander.blocked += delta;
      } else {
        wander.blocked = 0;
      }

      if (wander.timer <= 0 || wander.blocked >= 0.3) {
        wander.blocked = 0;

        if (isWalking) {
          wander.heading.set(0, 0);
          wander.timer = random.float(Math.random, wander.minRest, wander.maxRest);
        } else {
          const angle = random.float(Math.random, 0, Math.PI * 2);
          wander.heading.set(Math.cos(angle), Math.sin(angle)).multiplyScalar(wander.speed);
          wander.timer = random.float(Math.random, wander.minWalk, wander.maxWalk);
        }
      }

      input.x = wander.heading.x;
      input.y = wander.heading.y;
      input.jump = false;
    });
});
