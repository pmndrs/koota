import type { Entity } from 'koota';
import { useTrait, useWorld } from 'koota/react';
import { captureRef } from '../capture-ref';
import { ColliderDebugRef } from '../traits';
import { BoxCollider } from '../../physics/traits';

export function BoxColliderDebug({ entity }: { entity: Entity }) {
  const world = useWorld();
  const box = useTrait(entity, BoxCollider);

  if (!box || !new URLSearchParams(window.location.search).has('debug')) return null;

  return (
    <mesh ref={captureRef(world, entity, ColliderDebugRef)} renderOrder={1}>
      <boxGeometry args={box.size.toArray()} />
      <meshBasicMaterial color="red" depthTest={false} transparent wireframe />
    </mesh>
  );
}
