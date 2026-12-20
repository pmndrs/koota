<script lang="ts">
  import { T } from '@threlte/core';
  import type { Entity } from 'koota';
  import { useWorld } from 'koota/svelte';
  import type { Snippet } from 'svelte';
  import type { Group } from 'three';
  import { Transform } from '../../motion/traits';
  import { SceneObject } from '../traits';

  let { entity, children }: { entity: Entity; children: Snippet } = $props();
  const world = useWorld();

  function attach(group: Group) {
    if (!entity.isAlive()) return;
    const transform = entity.get(Transform)!;
    group.position.fromArray(transform.position);
    group.quaternion.fromArray(transform.quaternion);
    entity.add(SceneObject(group));
    return () => {
      if (entity.isAlive()) entity.remove(SceneObject);
    };
  }
</script>

<T.Group oncreate={attach}>
  {@render children()}
</T.Group>
