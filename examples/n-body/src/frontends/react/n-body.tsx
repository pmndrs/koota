import { fpsActions } from '@examples/fps';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useActions, useWorld } from 'koota/react';
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { BODY_COUNT } from '../../bodies/config';
import { attachPointer } from '../pointer';
import { getMaxPixelRatio, viewHeight } from '../viewport';
import { meshActions } from '../three/actions';
import { renderFrame } from './schedule';

function onWindowResize(notify: () => void) {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
}

export function NBody() {
  const fps = useActions(fpsActions);
  const maxDpr = useSyncExternalStore(onWindowResize, () =>
    getMaxPixelRatio(window.innerWidth, window.innerHeight)
  );

  useEffect(() => {
    fps.mount(document.body);
    return () => fps.unmount();
  }, [fps]);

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
      <CameraZoom />
      <PointerInput />
      <Bodies />
    </Canvas>
  );
}

function CameraZoom() {
  const camera = useThree((state) => state.camera);
  const height = useThree((state) => state.size.height);
  useLayoutEffect(() => {
    camera.zoom = height / viewHeight;
    camera.updateProjectionMatrix();
  }, [camera, height]);
  return null;
}

function PointerInput() {
  const world = useWorld();
  const canvas = useThree((state) => state.gl.domElement);
  useEffect(() => attachPointer(world, canvas), [world, canvas]);
  return null;
}

function Bodies() {
  const world = useWorld();
  const { setMesh } = useActions(meshActions);

  useFrame(() => renderFrame(world, performance.now()));

  return (
    <instancedMesh ref={setMesh} args={[undefined, undefined, BODY_COUNT + 200]}>
      <circleGeometry args={[1, 12]} />
      <meshBasicMaterial />
    </instancedMesh>
  );
}
