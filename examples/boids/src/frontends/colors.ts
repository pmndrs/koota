import { color } from 'math/color';

export function getBackgroundColors() {
  return {
    plum: color.fromColorInput(getComputedStyle(document.body).backgroundColor)!,
    violet: color.fromColorInput('#706a98')!,
    rose: color.fromColorInput('#a06677')!,
    lilac: color.fromColorInput('#95779a')!,
  };
}

export function createBirdColors(capacity: number) {
  const palette = ['#ffccad', '#f5bccc', '#cbc0f6', '#aed9f0', '#b7e3cd'].map((hex) =>
    color.fromColorInput(hex)!
  );
  const colors = new Float32Array(capacity * 3);
  for (let i = 0; i < capacity; i++) {
    colors.set(palette[i % palette.length], i * 3);
  }
  return colors;
}
