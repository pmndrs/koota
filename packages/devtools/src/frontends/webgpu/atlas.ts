import { chevron } from '../chevron';

export interface Font {
  size: number;
  weight: number;
}

/** Where a glyph is in the atlas, and its size in the graph. */
export interface Glyph {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The glyphs that the graph uses, each drawn once by the browser. They are as large as they show,
 * so all of them are drawn again when the graph is zoomed far enough.
 */
export function createAtlas(device: GPUDevice, family: string) {
  const size = 1024;
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d')!;
  const { COPY_DST, RENDER_ATTACHMENT, TEXTURE_BINDING } = GPUTextureUsage;
  const texture = device.createTexture({
    size: [size, size],
    format: 'r8unorm',
    usage: COPY_DST | RENDER_ATTACHMENT | TEXTURE_BINDING,
  });
  const glyphs = new Map<string, Glyph>();
  let scale = 1;
  let [x, y] = [0, 0];
  let rowHeight = 0;
  let isSent = true;

  const reserve = (key: string, width: number, height: number) => {
    const columns = Math.ceil(width * scale) + 2;
    const rows = Math.ceil(height * scale) + 2;
    if (x + columns > size) {
      y += rowHeight;
      x = rowHeight = 0;
    }
    const glyph = { x: x + 1, y: y + 1, width, height };
    glyphs.set(key, glyph);
    x += columns;
    rowHeight = Math.max(rowHeight, rows);
    isSent = false;
    return glyph;
  };

  return {
    texture,
    get scale() {
      return scale;
    },

    /** Returns whether the letters have to be placed again. */
    setScale(next: number): boolean {
      // In steps, so that a zoom does not draw them on every frame.
      const step = Math.min(8, 1.25 ** Math.ceil(Math.log(next) / Math.log(1.25)));
      if (step === scale) return false;
      scale = step;
      glyphs.clear();
      x = y = rowHeight = 0;
      context.clearRect(0, 0, size, size);
      return true;
    },

    getLetter(char: string, { size: fontSize, weight }: Font): Glyph {
      const key = `${char}${weight}/${fontSize}`;
      const cached = glyphs.get(key);
      if (cached) return cached;
      context.font = `${weight} ${fontSize * scale}px ${family}`;
      context.textBaseline = 'middle';
      context.fillStyle = '#fff';
      const letter = reserve(key, context.measureText(char).width / scale, fontSize * 1.5);
      context.fillText(char, letter.x, letter.y + (letter.height * scale) / 2);
      return letter;
    },

    getChevron(size: number, open: boolean): Glyph {
      const key = `chevron/${size}/${open}`;
      const cached = glyphs.get(key);
      if (cached) return cached;
      const icon = reserve(key, size, size);
      const pixels = size * scale;
      context.save();
      context.translate(icon.x + (open ? pixels : 0), icon.y);
      if (open) context.rotate(Math.PI / 2);
      context.scale(pixels / 16, pixels / 16);
      context.lineCap = context.lineJoin = 'round';
      context.lineWidth = chevron.strokeWidth;
      context.strokeStyle = '#fff';
      context.stroke(new Path2D(chevron.path));
      context.restore();
      return icon;
    },

    send() {
      if (isSent) return;
      isSent = true;
      device.queue.copyExternalImageToTexture(
        { source: canvas },
        { texture, premultipliedAlpha: true },
        [size, size]
      );
    },
  };
}
