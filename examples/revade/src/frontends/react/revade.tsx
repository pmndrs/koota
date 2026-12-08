// Based on Hendrik Mans's Miniplex demo: https://github.com/hmans/miniplex/tree/main/apps/demo
import { addAfterEffect, Canvas, useFrame } from '@react-three/fiber';
import type { Entity } from 'koota';
import { useHas, useQuery, useQueryFirst, useTrait, useWorld } from 'koota/react';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import type { Group, Mesh } from 'three';
import Stats from 'three/addons/libs/stats.module.js';
import { Bullet } from '../../bullets/traits';
import { Explosion, IsShieldVisible } from '../../combat/traits';
import { IsEnemy } from '../../enemies/traits';
import { Controls } from '../../input/traits';
import { Transform } from '../../motion/traits';
import { IsPlayer } from '../../player/traits';
import { updateTime } from '../../time/systems';
import { ExplosionParticles } from './explosion-particles';
import { attachKeyboard } from './keyboard';
import { schedule } from './schedule';
import { syncTransform } from './systems';
import { SceneObject } from './traits';

export function Revade() {
  useEffect(() => {
    const fps = new Stats();
    fps.dom.style.pointerEvents = 'none';
    document.body.append(fps.dom);
    const unsubscribe = addAfterEffect(() => fps.update());
    return () => {
      unsubscribe();
      fps.dom.remove();
    };
  }, []);

  return (
    <Canvas camera={{ position: [0, 0, 50], fov: 50, far: 2000 }}>
      <color attach="background" args={['#111']} />
      <ambientLight intensity={0.2} />
      <directionalLight position={[10, 10, 10]} intensity={0.4} />
      <Frameloop />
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
  useEffect(() => {
    // Start from the current tick when the tab becomes visible again.
    const resume = () => {
      if (!document.hidden) updateTime(world);
    };
    resume();
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, [world]);
  useFrame(() => {
    if (document.hidden) return;
    for (const system of schedule) system(world);
  }, -1);
  return null;
}

function PlayerShip() {
  const player = useQueryFirst(IsPlayer, Transform);
  if (player === undefined) return null;
  return (
    <EntityGroup entity={player}>
      <Player entity={player} />
    </EntityGroup>
  );
}

function Enemies() {
  return useQuery(IsEnemy, Transform).map((enemy) => (
    <EntityGroup key={enemy} entity={enemy}>
      <Enemy />
    </EntityGroup>
  ));
}

function Bullets() {
  return useQuery(Bullet, Transform).map((bullet) => (
    <EntityGroup key={bullet} entity={bullet}>
      <mesh scale={0.2}>
        <sphereGeometry />
        <meshBasicMaterial color="red" wireframe />
      </mesh>
    </EntityGroup>
  ));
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
      syncTransform(entity.get(Transform)!, group);
      entity.add(SceneObject(group));
      return () => {
        if (entity.isAlive()) entity.remove(SceneObject);
      };
    },
    [entity]
  );
  return <group ref={attach}>{children}</group>;
}

function Player({ entity }: { entity: Entity }) {
  const controls = useTrait(useWorld(), Controls);
  const shield = useHas(entity, IsShieldVisible);
  return (
    <>
      <mesh>
        <boxGeometry />
        <meshBasicMaterial color="orange" wireframe />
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

function Enemy() {
  const mesh = useRef<Mesh>(null);
  const progress = useRef(0);
  useFrame((_, delta) => {
    if (!mesh.current) return;
    progress.current = Math.min(progress.current + delta * 2, 1);
    mesh.current.scale.setScalar(1 - (1 - progress.current) ** 3);
  });
  return (
    <mesh ref={mesh}>
      <dodecahedronGeometry />
      <meshBasicMaterial color="white" wireframe />
    </mesh>
  );
}
