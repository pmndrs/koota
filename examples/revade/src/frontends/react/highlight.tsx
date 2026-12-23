import type { Entity } from 'koota';
import { IsDevtoolsHovered, IsDevtoolsHovering, IsDevtoolsSelected } from 'koota/devtools/react';
import { useTag, useWorld } from 'koota/react';
import { DoubleSide } from 'three';

/** Fades an entity back while another one is hovered in the devtools. */
export function useHighlightOpacity(entity: Entity) {
  const isHovering = useTag(useWorld(), IsDevtoolsHovering);
  const isHovered = useTag(entity, IsDevtoolsHovered);
  const isSelected = useTag(entity, IsDevtoolsSelected);
  return isHovering && !isHovered && !isSelected ? 0.15 : 1;
}

/**
 * Flat ring around an entity that is hovered or selected in the devtools. It lies in the play
 * plane facing the camera, and a selected entity also gets a translucent disc so it stays obvious
 * while the mouse moves on.
 */
export function Highlight({ entity, radius }: { entity: Entity; radius: number }) {
  const isHovered = useTag(entity, IsDevtoolsHovered);
  const isSelected = useTag(entity, IsDevtoolsSelected);
  if (!isHovered && !isSelected) return null;

  // Cyan and magenta sit far from the white, orange and red wireframes of the scene.
  const color = isSelected ? '#ff00ff' : '#00ffff';
  return (
    <group scale={radius}>
      <mesh>
        <ringGeometry args={[1.35, 1.55, 48]} />
        <meshBasicMaterial color={color} side={DoubleSide} toneMapped={false} />
      </mesh>
      {isSelected && (
        <mesh>
          <circleGeometry args={[1.35, 48]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={0.2}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      )}
    </group>
  );
}
