import { fpsActions } from '@examples/fps';
import { Canvas, useFrame } from '@react-three/fiber';
import { useActions, useWorld, useQueryFirst, useTrait } from 'koota/react';
import { useEffect, useMemo, useRef } from 'react';
import { type DirectionalLight, Vector3 } from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { output, vec4 } from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { Controls } from '../../input/traits';
import { Player } from '../../player/traits';
import { Time } from '../../time/traits';
import { Position } from '../../transform';
import { BlockRenderer } from './blocks/blocks';
import { CameraRenderer } from './camera';
import { GroundRenderer } from './ground';
import { attachKeyboard, attachPointer, attachWheel } from '../input';
import { FirstPersonView } from './items';
import { PigRenderer } from './pigs';
import { PlayerRenderer } from './player';
import { renderFrame } from '../schedule';

export function Game() {
  const fps = useActions(fpsActions);
  useEffect(() => {
    fps.mount(document.body);
    return () => fps.unmount();
  }, [fps]);

  return (
    <>
      <Canvas
        shadows="percentage"
        camera={{ fov: 45 }}
        gl={async ({ canvas, antialias, alpha }) => {
          const renderer = new WebGPURenderer({
            canvas: canvas as HTMLCanvasElement,
            antialias,
            alpha,
          });
          await renderer.init();
          return renderer;
        }}
      >
        <Frameloop />
        <Sky />
        <ambientLight intensity={0.3 * Math.PI} />
        <Sun />
        <PlayerRenderer />
        <PigRenderer />
        <GroundRenderer />
        <BlockRenderer />
        <CameraRenderer />
        <FirstPersonView />
      </Canvas>
      {new URLSearchParams(window.location.search).has('debug') && (
        <>
          <Clock />
          <ControlsView />
        </>
      )}
    </>
  );
}

function Frameloop() {
  const world = useWorld();
  useEffect(() => attachKeyboard(world), [world]);
  useEffect(() => attachPointer(world), [world]);
  useEffect(() => attachWheel(world), [world]);
  useFrame(() => renderFrame(world, performance.now()), -2);
  return null;
}

function Sky() {
  const sky = useMemo(() => {
    const sky = new SkyMesh();
    sky.scale.setScalar(1000);
    sky.turbidity.value = 10;
    sky.rayleigh.value = 0.5;
    sky.sunPosition.value.set(100, 20, 100);
    sky.material.outputNode = vec4(output.rgb.pow(1 / 2.4), output.a);
    return sky;
  }, []);
  return <primitive object={sky} />;
}
// Where the sun sits relative to the player.
const SUN_OFFSET = new Vector3(100, 100, 100);
// Half-width of the square the sun casts shadows into, enough to cover a generated world.
const SHADOW_EXTENT = 72;

// A directional light needs one shadow pass where a point light needs six, which matters once a
// world of blocks is casting. It follows the player so the shadow area covers wherever they are.
function Sun() {
  const world = useWorld();
  const light = useRef<DirectionalLight>(null);
  const player = useQueryFirst(Player, Position);

  useFrame(() => {
    const sun = light.current;
    if (!sun || player === undefined) return;
    const center = world.get(player, Position);
    if (!center) return;

    sun.position.copy(center).add(SUN_OFFSET);
    sun.target.position.copy(center);
    sun.target.updateMatrixWorld();
  });

  return (
    <directionalLight
      ref={light}
      castShadow
      intensity={0.8 * Math.PI}
      position={SUN_OFFSET}
      shadow-mapSize={[2048, 2048]}
      shadow-camera-left={-SHADOW_EXTENT}
      shadow-camera-right={SHADOW_EXTENT}
      shadow-camera-top={SHADOW_EXTENT}
      shadow-camera-bottom={-SHADOW_EXTENT}
      shadow-camera-near={10}
      shadow-camera-far={400}
      shadow-bias={-0.0005}
    />
  );
}

function Clock() {
  const world = useWorld();
  const time = useTrait(world, Time);

  if (!time) return null;

  return (
    <div style={{ position: 'absolute', top: 0, right: 0, color: 'white' }}>
      <div>Current Time: {(time.current / 1000).toFixed(2)} s</div>
      <div>Delta Time: {(time.delta * 1000).toFixed(4)} ms</div>
    </div>
  );
}

function ControlsView() {
  const world = useWorld();
  const controls = useTrait(world, Controls);

  if (!controls) return null;

  return (
    <div style={{ position: 'absolute', top: 50, right: 0, color: 'white' }}>
      <div>
        Move: {controls.x.toFixed(2)}, {controls.y.toFixed(2)}
      </div>
      <div>Jump: {controls.jump ? 'yes' : 'no'}</div>
    </div>
  );
}
