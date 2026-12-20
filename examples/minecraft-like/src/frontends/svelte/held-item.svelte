<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import type { Entity } from 'koota';
  import { useQueryFirst, useWorld } from 'koota/svelte';
  import { type Group, MathUtils, Quaternion, Vector3 } from 'three';
  import { HeldBy, Item, ToolSwing } from '../../items/traits';
  import { IsGrounded, Velocity } from '../../physics/traits';
  import ItemView from './item-view.svelte';

  let { entity }: { entity: Entity } = $props();
  const world = useWorld();

  const heldItem = useQueryFirst(() => [Item, HeldBy(entity)]);
  let bob = $state.raw<Group>();
  let arm = $state.raw<Group>();

  const deg = MathUtils.DEG2RAD;
  const ticksPerSecond = 20;
  const xAxis = new Vector3(1, 0, 0);
  const yAxis = new Vector3(0, 1, 0);
  const zAxis = new Vector3(0, 0, 1);
  const q1 = new Quaternion();
  const q2 = new Quaternion();
  // Minecraft's `walkDist` and `bob`, tracked per second instead of per tick.
  const walk = { distance: 0, amount: 0 };
  // Minecraft's `mainHandHeight`: the item rises into view over a few ticks when equipped.
  let equip = 0;

  useTask((delta) => {
    if (!bob || !arm) return;

    // View bobbing follows the player's stride.
    const velocity = entity.get(Velocity);
    const speed = velocity ? Math.hypot(velocity.x, velocity.z) : 0;
    const targetAmount = entity.has(IsGrounded) ? Math.min(speed / ticksPerSecond, 0.1) : 0;
    walk.amount += (targetAmount - walk.amount) * (1 - Math.exp(-delta * 10));
    walk.distance += speed * delta * 0.6;

    const stride = -walk.distance * Math.PI;
    const amount = walk.amount;
    bob.position.set(Math.sin(stride) * amount * 0.5, -Math.abs(Math.cos(stride) * amount), 0);
    bob.rotation.set(
      Math.abs(Math.cos(stride - 0.2) * amount) * 5 * deg,
      0,
      Math.sin(stride) * amount * 3 * deg,
      'ZXY'
    );

    equip = Math.min(1, equip + delta * 0.4 * ticksPerSecond);

    // Attack swing, straight from Minecraft's ItemInHandRenderer.
    const swing = entity.get(ToolSwing);
    const progress = swing ? Math.min(swing.elapsed / swing.duration, 1) : 0;
    const sqrtProgress = Math.sqrt(progress);
    const f = Math.sin(progress * progress * Math.PI);
    const f1 = Math.sin(sqrtProgress * Math.PI);

    arm.position.set(
      0.56 - 0.4 * f1,
      -0.52 - 0.6 * (1 - equip) + 0.2 * Math.sin(sqrtProgress * Math.PI * 2),
      -0.72 - 0.2 * Math.sin(progress * Math.PI)
    );
    arm.quaternion
      .setFromAxisAngle(yAxis, (45 - f * 20) * deg)
      .multiply(q1.setFromAxisAngle(zAxis, f1 * -20 * deg))
      .multiply(q2.setFromAxisAngle(xAxis, f1 * -80 * deg))
      .multiply(q1.setFromAxisAngle(yAxis, -45 * deg));
  });
</script>

<T.Group bind:ref={bob}>
  <T.Group bind:ref={arm}>
    {#if heldItem.current !== undefined}
      <ItemView item={heldItem.current} display="firstPerson" />
    {/if}
  </T.Group>
</T.Group>
