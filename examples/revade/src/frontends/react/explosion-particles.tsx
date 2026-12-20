import { useFrame } from '@react-three/fiber';
import type { Entity } from 'koota';
import { useWorld } from 'koota/react';
import { useRef, useState } from 'react';
import type { BufferGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { Explosion } from '../../combat/traits';

export function ExplosionParticles({ entity }: { entity: Entity }) {
  const world = useWorld();
  const group = useRef<Group>(null);
  const [directions] = useState(() => {
    const count = world.has(entity) ? (world.get(entity, Explosion)?.count ?? 0) : 0;
    const start = Math.random() * Math.PI * 2;
    return Array.from({ length: count }, (_, i) => {
      const angle = start + (i / count) * Math.PI * 2;
      return { x: Math.cos(angle), y: Math.sin(angle) };
    });
  });
  useFrame(() => {
    if (!group.current || !world.has(entity)) return;
    const explosion = world.get(entity, Explosion);
    if (!explosion) return;
    const scale = Math.max(0, 1 - explosion.age / explosion.duration);
    const particles = group.current.children as Mesh<BufferGeometry, MeshBasicMaterial>[];
    particles.forEach((mesh, i) => {
      const { x, y } = directions[i];
      mesh.position.set(x * explosion.age * 40, y * explosion.age * 40, 0);
      mesh.scale.setScalar(scale);
      mesh.material.opacity = scale;
    });
  });
  return (
    <group ref={group}>
      {directions.map((_, i) => (
        <mesh key={i}>
          <sphereGeometry args={[0.2, 8, 8]} />
          <meshBasicMaterial color={[1, 0.5, 0]} transparent />
        </mesh>
      ))}
    </group>
  );
}
