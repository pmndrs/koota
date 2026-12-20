import { trait, type Entity } from 'koota';

// Pointer coordinates and viewport dimensions use CSS pixels.
export const Pointer = trait({ x: 0, y: 0 });
export const Viewport = trait({ width: 0, height: 0 });
export const ReducedMotion = trait();

export const Dragging = trait({ offsetX: 0, offsetY: 0 });

// Entity centers in CSS pixels. Each frame publishes the same ordered samples to all consumers.
export const DragSamples = trait(() => {
  const pending: { entity: Entity; x: number; y: number; pickup?: true }[] = [];
  const current: typeof pending = [];
  return { pending, current };
});
