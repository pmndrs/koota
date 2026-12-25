import { useFrame, type ThreeEvent } from '@react-three/fiber';
import type { Entity } from 'koota';
import {
  IsDevtoolsHovered,
  IsDevtoolsHovering,
  IsDevtoolsInspecting,
  IsDevtoolsSelected,
} from 'koota/devtools/react';
import { useTag, useWorld } from 'koota/react';
import { useRef } from 'react';
import { DoubleSide, type Group } from 'three';

/** Fades an entity back while another one is hovered in the devtools. */
export function useHighlightOpacity(entity: Entity) {
  const isHovering = useTag(useWorld(), IsDevtoolsHovering);
  const isHovered = useTag(entity, IsDevtoolsHovered);
  const isSelected = useTag(entity, IsDevtoolsSelected);
  return isHovering && !isHovered && !isSelected ? 0.15 : 1;
}

/** While the devtools inspect, points them at the entity under the mouse and opens it on a click. */
export function useInspect(entity: Entity) {
  const isInspecting = useTag(useWorld(), IsDevtoolsInspecting);
  if (!isInspecting) return null;
  return {
    onPointerMove: (event: ThreeEvent<PointerEvent>) => {
      // Only the nearest of the entities under the mouse is meant.
      event.stopPropagation();
      if (entity.isAlive()) entity.add(IsDevtoolsHovered);
    },
    onPointerOut: () => {
      if (entity.isAlive()) entity.remove(IsDevtoolsHovered);
    },
    // Enemies move, so by the time the mouse is released it may be over another one.
    onPointerDown: (event: ThreeEvent<PointerEvent>) => {
      event.stopPropagation();
      if (entity.isAlive()) entity.add(IsDevtoolsSelected);
    },
  };
}

/**
 * Looks again at what is under the mouse every frame while the devtools inspect, since entities
 * also move while the mouse rests.
 */
export function InspectPointer() {
  const isInspecting = useTag(useWorld(), IsDevtoolsInspecting);
  useFrame(({ events, gl }) => {
    if (isInspecting && gl.domElement.matches(':hover')) events.update?.();
  });
  return null;
}

/** Marks an entity that is hovered or selected in the devtools. */
export function Highlight({ entity, radius }: { entity: Entity; radius: number }) {
  const isHovered = useTag(entity, IsDevtoolsHovered);
  const isSelected = useTag(entity, IsDevtoolsSelected);
  if (!isHovered && !isSelected) return null;
  return <Ring radius={radius} isSelected={isSelected} />;
}

/**
 * Flat ring in the play plane that faces the camera. A selected entity also gets a translucent
 * disc so it stays obvious while the mouse moves on. Both are drawn last and over everything, and a
 * selection over what is hovered.
 */
function Ring({ radius, isSelected }: { radius: number; isSelected: boolean }) {
  const group = useRef<Group>(null);

  // The entity's group turns with it, so the ring turns back by as much to stay still.
  useFrame(() => {
    if (group.current) group.current.quaternion.copy(group.current.parent!.quaternion).invert();
  });

  // Cyan and magenta sit far from the white, orange and red wireframes of the scene.
  const color = isSelected ? '#ff00ff' : '#00ffff';
  return (
    <group ref={group} scale={radius} renderOrder={isSelected ? 2 : 1}>
      <mesh>
        <ringGeometry args={[1.35, 1.55, 48]} />
        <meshBasicMaterial
          color={color}
          side={DoubleSide}
          transparent
          depthTest={false}
          toneMapped={false}
        />
      </mesh>
      {isSelected && (
        <mesh>
          <circleGeometry args={[1.35, 48]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={0.2}
            depthTest={false}
            toneMapped={false}
          />
        </mesh>
      )}
    </group>
  );
}
