import { Canvas, useFrame } from '@react-three/fiber';
import { useActions, useWorld } from 'koota/react';
import { useRef } from 'react';
import { BODY_COUNT, MAX_RADIUS, stepNBody } from '../../index';
import { frontendActions } from '../actions';
import { syncInstances } from '../systems';
import { useStats } from './use-stats';

export function NBody() {
  const { spawnAtPointer } = useActions(frontendActions);
  const frustumSize = 7000;
  const aspect = window.innerWidth / window.innerHeight;
  const isPointerDown = useRef(false);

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
        spawnAtPointer(event, frustumSize);
      }}
      onPointerMove={(event) => {
        if (isPointerDown.current) spawnAtPointer(event, frustumSize);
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
  const { setInstanceMesh } = useActions(frontendActions);
  const stats = useStats({ Bodies: () => BODY_COUNT });

  useFrame((_, delta) => {
    void stats.measure(() => {
      stepNBody(world, delta);
      syncInstances(world);
    });
    stats.updateStats();
  });

  return (
    <instancedMesh ref={setInstanceMesh} args={[undefined, undefined, BODY_COUNT + 500]}>
      <circleGeometry args={[MAX_RADIUS / 1.5, 12]} />
      <meshBasicMaterial />
    </instancedMesh>
  );
}
