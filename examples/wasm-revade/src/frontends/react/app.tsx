// Based on work by Hendrik Mans: https://github.com/hmans/miniplex/tree/main/apps/demo

import { Canvas, useFrame } from '@react-three/fiber';
import { Not, type Entity } from 'koota';
import { useQuery, useQueryFirst, useTag, useTraitEffect } from 'koota/react';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Frameloop } from './frameloop';
import { Ref } from './traits';
import { Startup } from './startup';
import {
  Bullet,
  Explosion,
  Input,
  IsEnemy,
  IsPlayer,
  IsShieldVisible,
  Transform,
} from '../../traits';

/**
 * Binds a view's Three object to its entity. The transform lives in Wasm memory, so the object
 * takes the current pose now and a system copies every later one into it.
 */
function useTransformRef(entity: Entity) {
  return useCallback(
    (object: THREE.Object3D | null) => {
      if (!object || !entity.isAlive()) return;

      const transform = entity.get(Transform)!;
      object.position.fromArray(transform.position);
      object.quaternion.fromArray(transform.quaternion);
      entity.upsert(Ref, object);

      return () => {
        if (entity.isAlive()) entity.remove(Ref);
      };
    },
    [entity]
  );
}

export function App() {
  return (
    <>
      <Canvas camera={{ position: [0, 0, 50] }}>
        <color attach="background" args={['#111']} />
        <ambientLight intensity={0.2} />
        <directionalLight position={[10, 10, 10]} intensity={0.4} />

        <PlayerRenderer />
        <EnemyRenderer />
        <BulletRenderer />
        <ExplosionRenderer />
      </Canvas>

      <Frameloop />
      <Startup />
    </>
  );
}

function EnemyRenderer() {
  const enemies = useQuery(IsEnemy, Transform, Not(Explosion));
  return enemies.map((enemy) => <EnemyView key={enemy} entity={enemy} />);
}

const EnemyView = ({ entity }: { entity: Entity }) => {
  const groupRef = useRef<THREE.Group>(null);
  const scaleRef = useRef(0);

  const bind = useTransformRef(entity);
  const handleInit = useCallback(
    (group: THREE.Group | null) => {
      groupRef.current = group;
      return bind(group);
    },
    [bind]
  );

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    const progress = Math.min(scaleRef.current + delta * 2, 1);
    const eased = 1 - (1 - progress) ** 3;
    scaleRef.current = progress;
    groupRef.current.scale.setScalar(eased);
  });

  return (
    <group ref={handleInit}>
      <mesh>
        <dodecahedronGeometry />
        <meshBasicMaterial color="white" wireframe />
      </mesh>
    </group>
  );
};

function PlayerRenderer() {
  const player = useQueryFirst(IsPlayer, Transform, Not(Explosion));
  return player && <PlayerView entity={player} />;
}

const PlayerView = ({ entity }: { entity: Entity }) => {
  const [isThrusting, setIsThrusting] = useState(false);

  useTraitEffect(entity, Input, (input) => {
    setIsThrusting(input !== undefined && (input.x !== 0 || input.y !== 0));
  });

  const isShieldVisible = useTag(entity, IsShieldVisible);

  const handleInit = useTransformRef(entity);

  return (
    <group ref={handleInit}>
      <mesh>
        <boxGeometry />
        <meshBasicMaterial color="orange" wireframe />
      </mesh>
      {isThrusting && <ThrusterView />}
      {isShieldVisible && <ShieldView />}
    </group>
  );
};

function ShieldView() {
  return (
    <mesh>
      <sphereGeometry args={[1.1, 8, 8]} />
      <meshBasicMaterial color="blue" wireframe />
    </mesh>
  );
}

function ThrusterView() {
  const meshRef = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    if (!meshRef.current) return;
    // Create a pulsing effect by using a sine wave
    const scale = 0.8 + Math.sin(clock.elapsedTime * 10) * 0.2;
    meshRef.current.scale.setY(scale);
    meshRef.current.position.y = -(1 - scale) / 2;
  });

  return (
    <group position={[0, -1, 0]} rotation={[0, 0, 3.14]}>
      <mesh ref={meshRef}>
        <coneGeometry args={[0.3, 1, 8]} />
        <meshBasicMaterial color="#ff4400" wireframe />
      </mesh>
    </group>
  );
}

function ExplosionRenderer() {
  const explosions = useQuery(Explosion, Transform);
  return explosions.map((explosion) => <ExplosionView key={explosion} entity={explosion} />);
}

function ExplosionView({ entity }: { entity: Entity }) {
  const groupRef = useRef<THREE.Group>(null);
  const particleCount = entity.get(Explosion)!.count;

  const handleInit = useCallback(
    (group: THREE.Group | null) => {
      if (!entity.isAlive() || !group) return;
      groupRef.current = group;
      group.position.fromArray(entity.get(Transform)!.position);
    },
    [entity]
  );

  // Create particles once with their initial state. Their velocities only matter to this view,
  // so they stay here and not on the entity.
  const particles = useMemo(() => {
    const randomOffset = Math.random() * Math.PI * 2;

    return Array.from({ length: particleCount }, (_, i) => {
      const angle = randomOffset + (i / particleCount) * Math.PI * 2;

      return {
        id: `${entity}-${i}`,
        velocity: new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0),
      };
    });
  }, []);

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    if (!entity.isAlive()) return;
    const explosion = entity.get(Explosion);
    if (!explosion) return;
    const { duration, current } = explosion;
    const progress = current / duration;
    const meshes = groupRef.current.children as THREE.Mesh[];

    particles.forEach((particle, i) => {
      const mesh = meshes[i];
      if (!mesh) return;
      mesh.position.addScaledVector(particle.velocity, delta * 40);

      const scale = Math.max(0, 1 - progress);
      mesh.scale.setScalar(scale);
      (mesh.material as THREE.MeshBasicMaterial).opacity = scale;
    });
  });

  return (
    <group ref={handleInit}>
      {particles.map((particle) => (
        <mesh key={particle.id}>
          <sphereGeometry args={[0.2, 8, 8]} />
          <meshBasicMaterial color={[1, 0.5, 0]} transparent />
        </mesh>
      ))}
    </group>
  );
}

function BulletRenderer() {
  const bullets = useQuery(Bullet, Transform, Not(Explosion));
  return bullets.map((bullet) => <BulletView key={bullet} entity={bullet} />);
}

const BulletView = memo(({ entity }: { entity: Entity }) => {
  const handleInit = useTransformRef(entity);

  return (
    <group ref={handleInit}>
      <mesh scale={0.2}>
        <sphereGeometry />
        <meshBasicMaterial color="red" wireframe />
      </mesh>
    </group>
  );
});
