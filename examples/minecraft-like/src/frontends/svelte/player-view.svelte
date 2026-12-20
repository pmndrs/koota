<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import { useGltf, useGltfAnimations, useMeshopt } from '@threlte/extras';
  import type { Entity } from 'koota';
  import { useQueryFirst, useTrait, useWorld } from 'koota/svelte';
  import { AnimationUtils, Box3, LoopOnce, Mesh, Vector3 } from 'three';
  import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
  import playerUrl from '../../../assets/player.glb?url';
  import { Camera, Follows, IsFirstPerson } from '../../camera/traits';
  import { IsRiding, IsWalking } from '../../characters/traits';
  import { HeldBy, Item, ToolSwing } from '../../items/traits';
  import { BoxCollider, Velocity } from '../../physics/traits';
  import { captureRef } from '../capture-ref';
  import ColliderDebug from './collider-debug.svelte';
  import ItemView from './item-view.svelte';

  let { entity }: { entity: Entity } = $props();

  const world = useWorld();
  const gltf = useGltf(playerUrl, { meshoptDecoder: useMeshopt() });
  const model = $derived.by(() => {
    if (!$gltf) return;
    const copy = clone($gltf.scene);
    copy.traverse((object) => {
      if (!(object instanceof Mesh)) return;

      object.castShadow = true;
      object.receiveShadow = true;
    });
    return copy;
  });

  const box = useTrait(() => entity, BoxCollider);
  const modelOffset = $derived.by((): [number, number, number] => {
    if (!model) return [0, 0, 0];
    const bounds = new Box3().setFromObject(model);
    const center = bounds.getCenter(new Vector3());

    return [-center.x, -bounds.min.y - (box.current?.size.y ?? 0) / 2, -center.z];
  });

  const firstPersonCamera = useQueryFirst(() => [Camera, IsFirstPerson, Follows(entity)]);
  const heldItem = useQueryFirst(() => [Item, HeldBy(entity)]);
  const rightArmJoint = $derived(model?.getObjectByName('RightArm'));

  const { actions } = useGltfAnimations<'still_test' | 'walking_test' | 'riding' | 'tool_swing'>(
    // The swing is additive so it layers over whichever locomotion clip is playing.
    () =>
      $gltf && {
        ...$gltf,
        animations: $gltf.animations.map((clip) =>
          clip.name === 'tool_swing' ? AnimationUtils.makeClipAdditive(clip.clone()) : clip
        ),
      },
    () => model
  );

  useTask((delta) => {
    const { still_test: idleAction, walking_test: walkAction, riding: ridingAction } = $actions;
    if (!idleAction || !walkAction || !ridingAction) return;

    const nextAction = entity.has(IsRiding)
      ? ridingAction
      : entity.has(IsWalking)
        ? walkAction
        : idleAction;
    const locomotionActions = [idleAction, walkAction, ridingAction];

    // Keep every clip scheduled so a transition never exposes its default full weight.
    if (locomotionActions.some((action) => !action.isScheduled())) {
      for (const action of locomotionActions) {
        action
          .reset()
          .setEffectiveWeight(action === nextAction ? 1 : 0)
          .play();
      }
    } else {
      const blendStep = delta / 0.15;
      for (const action of locomotionActions) {
        const target = action === nextAction ? 1 : 0;
        const weight = action.getEffectiveWeight();
        if (weight === target) continue;

        action.setEffectiveWeight(
          weight < target ? Math.min(weight + blendStep, target) : Math.max(weight - blendStep, target)
        );
      }
    }

    const velocity = entity.get(Velocity);
    if (!velocity) return;

    const horizontalSpeed = Math.hypot(velocity.x, velocity.z);
    const cyclesPerSecond = horizontalSpeed / 2;
    const timeScale = cyclesPerSecond * walkAction.getClip().duration;
    walkAction.timeScale = Math.min(Math.max(timeScale, 1), 8);
  });

  $effect(() => {
    const swingAction = $actions.tool_swing;
    if (!swingAction) return;

    return world.onAdd(ToolSwing, (swinging) => {
      if (swinging !== entity) return;

      const { duration } = swinging.get(ToolSwing)!;
      swingAction.reset().setLoop(LoopOnce, 1).setDuration(duration).play();
    });
  });
</script>

{#if model && firstPersonCamera.current === undefined}
  <T.Group oncreate={captureRef(world, entity)}>
    <T is={model} position={modelOffset} />
    {#if rightArmJoint && heldItem.current !== undefined}
      <T.Group attach={rightArmJoint}>
        <ItemView item={heldItem.current} display="thirdPerson" />
      </T.Group>
    {/if}
  </T.Group>
  <ColliderDebug {entity} />
{/if}
