/**
 * Reads colors from the styles of the panel, so that a graph has the same ones. Each is any value
 * that a style can have, and comes out as the four bytes that the shader takes.
 */
export function createColors(element: HTMLElement) {
  const context = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
  const colors = new Map<string, number>();

  return (style: string): number => {
    let color = colors.get(style);
    if (color === undefined) {
      element.style.color = style;
      context.fillStyle = getComputedStyle(element).color;
      element.style.color = '';
      context.clearRect(0, 0, 1, 1);
      context.fillRect(0, 0, 1, 1);
      const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
      color = (red | (green << 8) | (blue << 16) | (alpha << 24)) >>> 0;
      colors.set(style, color);
    }
    return color;
  };
}
