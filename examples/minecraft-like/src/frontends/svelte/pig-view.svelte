<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import { useGltf, useGltfAnimations, useMeshopt } from '@threlte/extras';
  import type { Entity } from 'koota';
  import { useTag, useTrait, useWorld } from 'koota/svelte';
  import { Box3, Mesh, Vector3 } from 'three';
  import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
  import pigUrl from '../../../assets/pig.glb?url';
  import { IsWalking } from '../../characters/traits';
  import { BoxCollider, Velocity } from '../../physics/traits';
  import { captureRef } from '../capture-ref';
  import ColliderDebug from './collider-debug.svelte';

  let { entity }: { entity: Entity } = $props();
  const world = useWorld();

  const gltf = useGltf(pigUrl, { meshoptDecoder: useMeshopt() });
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

  const { actions } = useGltfAnimations<'animation.pig.walk'>(
    () => $gltf,
    () => model
  );
  const isWalking = useTag(() => entity, IsWalking);

  $effect(() => {
    const walkAction = $actions['animation.pig.walk'];
    if (!walkAction) return;

    if (isWalking.current) walkAction.reset().fadeIn(0.15).play();
    else walkAction.fadeOut(0.15);
  });

  useTask(() => {
    const walkAction = $actions['animation.pig.walk'];
    const velocity = entity.get(Velocity);
    if (!walkAction || !velocity) return;

    const horizontalSpeed = Math.hypot(velocity.x, velocity.z);
    const cyclesPerSecond = horizontalSpeed / 1.5;
    const timeScale = cyclesPerSecond * walkAction.getClip().duration;
    walkAction.timeScale = Math.min(Math.max(timeScale, 1), 4);
  });
</script>

{#if model}
  <T.Group oncreate={captureRef(world, entity)}>
    <T is={model} position={modelOffset} />
  </T.Group>
  <ColliderDebug {entity} />
{/if}
