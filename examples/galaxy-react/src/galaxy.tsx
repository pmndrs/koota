import { BODY_COUNT, MAX_RADIUS, stepGalaxy } from '@examples/galaxy';
import { createRepulsorInput } from '@examples/galaxy/view/pointer';
import { initializeInstances, stepGalaxyView } from '@examples/galaxy/view/schedule';
import { Canvas, useFrame } from '@react-three/fiber';
import { useWorld } from 'koota/react';
import { useCallback, useMemo, useRef } from 'react';
import type { InstancedMesh } from 'three';
import { useStats } from './use-stats';

export function Galaxy() {
  const world = useWorld();
  const frustumSize = 7000;
  const aspect = window.innerWidth / window.innerHeight;
  const isPointerDown = useRef(false);
  const spawnAtPointer = useMemo(() => createRepulsorInput(world, frustumSize), [world, frustumSize]);

  return (
    <Canvas
      orthographic
      camera={{
        left: (-frustumSize * aspect) / 2,
        right: (frustumSize * aspect) / 2,
        top: frustumSize / 2,
        bottom: -frustumSize / 2,
        near: 0.1,
        far: 500,
        position: [0, 0, 100],
      }}
      onPointerDown={(event) => {
        isPointerDown.current = true;
        spawnAtPointer(event);
      }}
      onPointerMove={(event) => {
        if (isPointerDown.current) spawnAtPointer(event);
      }}
      onPointerUp={() => {
        isPointerDown.current = false;
      }}
      onPointerOut={() => {
        isPointerDown.current = false;
      }}
    >
      <Bodies />
    </Canvas>
  );
}

function Bodies() {
  const world = useWorld();
  const mesh = useRef<InstancedMesh | null>(null);
  const stats = useStats({ Bodies: () => BODY_COUNT });

  const attachMesh = useCallback((node: InstancedMesh | null) => {
    mesh.current = node;
    if (node) initializeInstances(node);
  }, []);

  useFrame((_, delta) => {
    void stats.measure(() => {
      stepGalaxy(world, delta);
      if (mesh.current) stepGalaxyView(world, mesh.current);
    });
    stats.updateStats();
  });

  return (
    <instancedMesh ref={attachMesh} args={[undefined, undefined, BODY_COUNT + 500]}>
      <circleGeometry args={[MAX_RADIUS / 1.5, 12]} />
      <meshBasicMaterial />
    </instancedMesh>
  );
}
