import type { TraitRecord } from 'koota';
import { cardSize, restingScale } from '../cards/size';
import type { Viewport } from '../input/traits';
import type { Hand } from './traits';

export type FanSlot = { x: number; y: number; rotation: number };

export function fanSlots(
  hand: TraitRecord<typeof Hand>,
  count: number,
  { width, height }: TraitRecord<typeof Viewport>
): FanSlot[] {
  const halfAngle = count > 1 ? (hand.fanSpreadDeg * Math.PI) / 360 : 0;
  const tilt = Math.abs(halfAngle) * 0.45;
  const cardWidth = cardSize.width * Math.cos(tilt) + cardSize.height * Math.sin(tilt);
  // Keep the tilted outer cards inside the table with a 14px margin.
  const halfSpan = Math.max(0, (width - cardWidth * restingScale(width, height)) / 2 - 14);
  const radius =
    halfAngle === 0
      ? hand.fanRadius
      : Math.min(hand.fanRadius, halfSpan / Math.sin(Math.abs(halfAngle)));
  const top = (height - radius * (1 - Math.cos(halfAngle))) / 2;

  return Array.from({ length: count }, (_, i) => {
    const angle = count > 1 ? ((2 * i) / (count - 1) - 1) * halfAngle : 0;
    return {
      x: width / 2 + radius * Math.sin(angle),
      y: top + radius * (1 - Math.cos(angle)),
      rotation: ((angle * 180) / Math.PI) * 0.45,
    };
  });
}

export function nearestSlot(slots: FanSlot[], x: number) {
  let nearest = 0;
  for (let i = 1; i < slots.length; i++) {
    if (Math.abs(slots[i].x - x) < Math.abs(slots[nearest].x - x)) nearest = i;
  }
  return nearest;
}
