// Based on Hendrik Mans's Miniplex demo: https://github.com/hmans/miniplex/tree/main/apps/demo
import { fpsActions } from '@examples/fps';
import { Canvas, useFrame } from '@react-three/fiber';
import type { Entity } from 'koota';
import { useActions, useHas, useQuery, useQueryFirst, useTrait, useWorld } from 'koota/react';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import type { Group, Mesh } from 'three';
import { Bullet } from '../../bullets/traits';
import { Explosion, IsShieldVisible } from '../../combat/traits';
import { IsEnemy } from '../../enemies/traits';
import { Controls } from '../../input/traits';
import { Transform } from '../../motion/traits';
import { IsPlayer } from '../../player/traits';
import { ExplosionParticles } from './explosion-particles';
import { Highlight, InspectPointer, useHighlightOpacity, useInspect } from './highlight';
import { attachKeyboard } from '../keyboard';
import { renderFrame } from '../schedule';
import { SceneObject } from '../traits';

export function Revade() {
  const fps = useActions(fpsActions);
  useEffect(() => {
    fps.mount(document.body);
    return () => fps.unmount();
  }, [fps]);

  return (
    <Canvas camera={{ position: [0, 0, 50], fov: 50, far: 2000 }}>
      <color attach="background" args={['#111']} />
      <ambientLight intensity={0.2} />
      <directionalLight position={[10, 10, 10]} intensity={0.4} />
      <Frameloop />
      <InspectPointer />
      <PlayerShip />
      <Enemies />
      <Bullets />
      <Explosions />
    </Canvas>
  );
}

function Frameloop() {
  const world = useWorld();
  useEffect(() => attachKeyboard(world, window), [world]);
  useFrame(() => {
    renderFrame(world, performance.now());
  }, -1);
  return null;
}

function PlayerShip() {
  const player = useQueryFirst(IsPlayer, Transform);
  if (player === undefined) return null;
  return (
    <EntityGroup entity={player}>
      <Player entity={player} />
      <Highlight entity={player} radius={1.1} />
    </EntityGroup>
  );
}

function Enemies() {
  return useQuery(IsEnemy, Transform).map((enemy) => (
    <EntityGroup key={enemy} entity={enemy}>
      <Enemy entity={enemy} />
      <Highlight entity={enemy} radius={1} />
    </EntityGroup>
  ));
}

function Bullets() {
  return useQuery(Bullet, Transform).map((bullet) => (
    <EntityGroup key={bullet} entity={bullet}>
      <BulletMesh entity={bullet} />
      <Highlight entity={bullet} radius={0.5} />
    </EntityGroup>
  ));
}

function BulletMesh({ entity }: { entity: Entity }) {
  const opacity = useHighlightOpacity(entity);
  return (
    <mesh scale={0.2}>
      <sphereGeometry />
      <meshBasicMaterial color="red" wireframe transparent opacity={opacity} />
    </mesh>
  );
}

function Explosions() {
  return useQuery(Explosion, Transform).map((explosion) => (
    <EntityGroup key={explosion} entity={explosion}>
      <ExplosionParticles entity={explosion} />
    </EntityGroup>
  ));
}

function EntityGroup({ entity, children }: { entity: Entity; children: ReactNode }) {
  const attach = useCallback(
    (group: Group | null) => {
      if (!group || !entity.isAlive()) return;
      const transform = entity.get(Transform)!;
      group.position.fromArray(transform.position);
      group.quaternion.fromArray(transform.quaternion);
      entity.add(SceneObject(group));
      return () => {
        if (entity.isAlive()) entity.remove(SceneObject);
      };
    },
    [entity]
  );
  return (
    <group ref={attach} {...useInspect(entity)}>
      {children}
    </group>
  );
}

function Player({ entity }: { entity: Entity }) {
  const controls = useTrait(useWorld(), Controls);
  const shield = useHas(entity, IsShieldVisible);
  const opacity = useHighlightOpacity(entity);
  return (
    <>
      <mesh>
        <boxGeometry />
        <meshBasicMaterial color="orange" wireframe transparent opacity={opacity} />
      </mesh>
      {controls && (controls.x !== 0 || controls.y !== 0) && <Thruster />}
      {shield && (
        <mesh>
          <sphereGeometry args={[1.1, 8, 8]} />
          <meshBasicMaterial color="blue" wireframe />
        </mesh>
      )}
    </>
  );
}

function Thruster() {
  const mesh = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    if (!mesh.current) return;
    const scale = 0.8 + Math.sin(clock.elapsedTime * 10) * 0.2;
    mesh.current.scale.setY(scale);
    mesh.current.position.y = -(1 - scale) / 2;
  });
  return (
    <group position={[0, -1, 0]} rotation={[0, 0, 3.14]}>
      <mesh ref={mesh}>
        <coneGeometry args={[0.3, 1, 8]} />
        <meshBasicMaterial color="#ff4400" wireframe />
      </mesh>
    </group>
  );
}

function Enemy({ entity }: { entity: Entity }) {
  const mesh = useRef<Mesh>(null);
  const progress = useRef(0);
  const opacity = useHighlightOpacity(entity);
  useFrame((_, delta) => {
    if (!mesh.current) return;
    progress.current = Math.min(progress.current + delta * 2, 1);
    mesh.current.scale.setScalar(1 - (1 - progress.current) ** 3);
  });
  return (
    <mesh ref={mesh}>
      <dodecahedronGeometry />
      <meshBasicMaterial color="white" wireframe transparent opacity={opacity} />
    </mesh>
  );
}
