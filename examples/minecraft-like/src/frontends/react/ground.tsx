import { useTexture } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import type { Entity } from 'koota';
import { useActions, useQueryFirst, useWorld } from 'koota/react';
import { RepeatWrapping } from 'three';
import grassImg from '../../../assets/grass.jpg';
import { itemActions } from '../../items/actions';
import { Position } from '../../transform';
import { captureRef } from '../capture-ref';
import { Ground } from '../../terrain/traits';

export function GroundRenderer() {
  const ground = useQueryFirst(Ground, Position);
  return ground ? <GroundView key={ground} entity={ground} /> : null;
}

function GroundView({ entity }: { entity: Entity }) {
  const world = useWorld();
  const { interactWith } = useActions(itemActions);
  const texture = useTexture(grassImg);
  texture.wrapS = texture.wrapT = RepeatWrapping;

  const handlePointerDown = (event: ThreeEvent<PointerEvent>) => {
    if (event.button !== 0 || !event.face) return;

    event.stopPropagation();
    interactWith(entity, { point: event.point, normal: event.face.normal });
  };

  return (
    <mesh
      receiveShadow
      ref={captureRef(world, entity)}
      rotation-x={-Math.PI / 2}
      onPointerDown={handlePointerDown}
    >
      <planeGeometry args={[1000, 1000]} />
      <meshStandardMaterial map={texture} map-repeat={[240, 240]} color="green" />
    </mesh>
  );
}
