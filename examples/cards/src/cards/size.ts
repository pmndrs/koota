// Card dimensions in CSS pixels.
export const cardSize = { width: 190, height: 270 };

// A picked-up card returns to full size so its text stays readable on small tables.
export function restingScale(width: number, height: number) {
  return Math.min(1, Math.max(0.65, Math.min(width / 640, height / 560)));
}
