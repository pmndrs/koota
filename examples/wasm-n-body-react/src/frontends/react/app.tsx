import { Canvas, useFrame } from '@react-three/fiber';
import { CONSTANTS, schedule } from '@examples/wasm-n-body';
import { useActions, useWorld } from 'koota/react';
import { StrictMode, useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';
import { actions } from './actions';
import { syncThreeObjects } from './systems/sync-three-objects';
import { InstancedMesh } from './traits/instanced-mesh';
import { fpsActions, drawFps, updateFps } from '@examples/fps';

export function App() {
  const frustumSize = 7000;
  const aspect = window.innerWidth / window.innerHeight;
  const isPointerDown = useRef(false);

  const { spawnRepulsor, spawnBodies, spawnCentralMasses, destroyAllBodies } = useActions(actions);

  useLayoutEffect(() => {
    spawnCentralMasses(1);
    spawnBodies(CONSTANTS.NBODIES - 1);

    return () => {
      destroyAllBodies();
    };
  }, [destroyAllBodies, spawnBodies, spawnCentralMasses]);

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
      onPointerDown={(e) => {
        isPointerDown.current = true;
        spawnRepulsor(e, frustumSize);
      }}
      onPointerMove={(e) => {
        if (isPointerDown.current) spawnRepulsor(e, frustumSize);
      }}
      onPointerUp={() => {
        isPointerDown.current = false;
      }}
      onPointerOut={() => {
        isPointerDown.current = false;
      }}
    >
      <StrictMode>
        <Simulation />
        <Bodies />
      </StrictMode>
    </Canvas>
  );
}

function Bodies() {
  const world = useWorld();
  const geo = new THREE.CircleGeometry(CONSTANTS.MAX_RADIUS / 1.5, 12);
  const mat = new THREE.MeshBasicMaterial();

  return (
    <instancedMesh
      ref={(node) => {
        if (!node) return;
        // Set initial scale to zero
        for (let i = 0; i < node.count; i++) {
          node.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
          node.setColorAt(i, new THREE.Color(1, 1, 1));
        }

        const entity = world.spawn(InstancedMesh({ object: node }));
        // The mesh is recreated on every refresh, so its entity has to go with it.
        return () => entity.destroy();
      }}
      args={[geo, mat, CONSTANTS.NBODIES + 500]}
    />
  );
}

function Simulation() {
  const world = useWorld();
  useLayoutEffect(() => {
    const { mount, unmount } = fpsActions(world);
    mount(document.body);
    return unmount;
  }, [world]);

  useFrame(() => {
    const ctx = { world };
    schedule(ctx);
    syncThreeObjects(ctx);
    updateFps(world);
    drawFps(world);
  });

  return null;
}
