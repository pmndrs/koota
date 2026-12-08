import { addAfterEffect, Canvas, useFrame, useThree } from '@react-three/fiber';
import { useActions, useWorld } from 'koota/react';
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { BODY_COUNT, MAX_RADIUS } from '../../bodies/config';
import { attachPointer } from '../../input/pointer';
import { meshActions } from '../three/actions';
import { mountUI } from '../../ui';
import { getMaxPixelRatio } from '../../viewport';
import { schedule } from './schedule';

function onWindowResize(notify: () => void) {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
}

export function NBody() {
  const frustumSize = 7000;
  const maxDpr = useSyncExternalStore(onWindowResize, () =>
    getMaxPixelRatio(window.innerWidth, window.innerHeight)
  );

  useEffect(() => {
    const fps = mountUI(document.body);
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
    >
      <CameraZoom frustumSize={frustumSize} />
      <PointerInput frustumSize={frustumSize} />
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

function PointerInput({ frustumSize }: { frustumSize: number }) {
  const world = useWorld();
  const canvas = useThree((state) => state.gl.domElement);
  useEffect(() => attachPointer(world, canvas, frustumSize), [world, canvas, frustumSize]);
  return null;
}

function Bodies() {
  const world = useWorld();
  const { setMesh } = useActions(meshActions);

  useFrame(() => {
    for (const system of schedule) system(world);
  });

  return (
    <instancedMesh ref={setMesh} args={[undefined, undefined, BODY_COUNT + 500]}>
      <circleGeometry args={[MAX_RADIUS / 1.5, 12]} />
      <meshBasicMaterial />
    </instancedMesh>
  );
}
