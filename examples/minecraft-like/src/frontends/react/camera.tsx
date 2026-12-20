import { PerspectiveCamera } from '@react-three/drei';
import type { Entity } from 'koota';
import { useQuery, useWorld } from 'koota/react';
import { Position, Rotation } from '../../transform';
import { captureRef } from '../capture-ref';
import { Camera } from '../../camera/traits';

export function CameraRenderer() {
  const cameras = useQuery(Camera, Position, Rotation);
  return cameras.map((entity) => <CameraView key={entity} entity={entity} />);
}

function CameraView({ entity }: { entity: Entity }) {
  const world = useWorld();
  return <PerspectiveCamera ref={captureRef(world, entity)} makeDefault fov={70} />;
}
