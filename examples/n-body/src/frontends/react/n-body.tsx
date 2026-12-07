import { addAfterEffect, Canvas, useFrame, useThree } from '@react-three/fiber';
import { useActions, useWorld } from 'koota/react';
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import Stats from 'three/addons/libs/stats.module.js';
import { BODY_COUNT, MAX_RADIUS, runSchedule } from '../../index';
import { frontendActions } from '../actions';
import { getMaxPixelRatio } from '../rendering';
import { syncInstances } from '../systems';

function onWindowResize(notify: () => void) {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
}

export function NBody() {
  const { spawnAtPointer } = useActions(frontendActions);
  const frustumSize = 7000;
  const maxDpr = useSyncExternalStore(onWindowResize, () =>
    getMaxPixelRatio(window.innerWidth, window.innerHeight)
  );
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
      gl={{ depth: false }}
      dpr={[Math.min(1, maxDpr), Math.min(2, maxDpr)]}
      camera={{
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
      <CameraZoom frustumSize={frustumSize} />
      <Bodies />
    </Canvas>
  );
}

function CameraZoom({ frustumSize }: { frustumSize: number }) {
  const camera = useThree((state) => state.camera);
  const height = useThree((state) => state.size.height);
  useLayoutEffect(() => {
    camera.zoom = height / frustumSize;
    camera.updateProjectionMatrix();
  }, [camera, height, frustumSize]);
  return null;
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
