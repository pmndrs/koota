import { PerspectiveCamera } from '@react-three/drei';
import type { Entity } from 'koota';
import { useQuery } from 'koota/react';
import { Position, Rotation } from '../../transform';
import { captureRef } from '../capture-ref';
import { Camera } from '../../camera/traits';

export function CameraRenderer() {
  const cameras = useQuery(Camera, Position, Rotation);
  return cameras.map((entity) => <CameraView key={entity} entity={entity} />);
}

function CameraView({ entity }: { entity: Entity }) {
  return <PerspectiveCamera ref={captureRef(entity)} makeDefault fov={70} />;
}
