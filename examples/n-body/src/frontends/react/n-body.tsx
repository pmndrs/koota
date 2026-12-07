import { addAfterEffect, Canvas, useFrame } from '@react-three/fiber';
import { useActions, useWorld } from 'koota/react';
import { useEffect, useRef } from 'react';
import Stats from 'three/addons/libs/stats.module.js';
import { BODY_COUNT, MAX_RADIUS, runSchedule } from '../../index';
import { frontendActions } from '../actions';
import { syncInstances } from '../systems';

export function NBody() {
  const { spawnAtPointer } = useActions(frontendActions);
  const frustumSize = 7000;
  const aspect = window.innerWidth / window.innerHeight;
  const isPointerDown = useRef(false);

  useEffect(() => {
    const fps = new Stats();
    fps.dom.style.pointerEvents = 'none';
    document.body.appendChild(fps.dom);
    const unsubscribe = addAfterEffect(() => fps.update());
    return () => {
      unsubscribe();
      fps.dom.remove();
    };
  }, []);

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
  const { setMesh } = useActions(frontendActions);

  useFrame(() => {
    runSchedule(world);
    syncInstances(world);
  });

  return (
    <instancedMesh ref={setMesh} args={[undefined, undefined, BODY_COUNT + 500]}>
      <circleGeometry args={[MAX_RADIUS / 1.5, 12]} />
      <meshBasicMaterial />
    </instancedMesh>
  );
}
