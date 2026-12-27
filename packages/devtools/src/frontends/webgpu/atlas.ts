export interface Font {
  size: number;
  weight: number;
}

/** Where a letter is in the atlas, and its size in the graph. */
export interface Letter {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The letters that the graph uses, each drawn once by the browser. They are as large as they show,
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
  const letters = new Map<string, Letter>();
  let scale = 1;
  let [x, y] = [0, 0];
  let rowHeight = 0;
  let isSent = true;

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
      letters.clear();
      x = y = rowHeight = 0;
      context.clearRect(0, 0, size, size);
      return true;
    },

    getLetter(char: string, { size: fontSize, weight }: Font): Letter {
      const key = `${char}${weight}/${fontSize}`;
      let letter = letters.get(key);
      if (letter === undefined) {
        context.font = `${weight} ${fontSize * scale}px ${family}`;
        context.textBaseline = 'middle';
        context.fillStyle = '#fff';
        const width = context.measureText(char).width / scale;
        const height = fontSize * 1.5;
        const [columns, rows] = [Math.ceil(width * scale) + 2, Math.ceil(height * scale) + 2];
        if (x + columns > size) {
          y += rowHeight;
          x = rowHeight = 0;
        }
        context.fillText(char, x + 1, y + 1 + (height * scale) / 2);
        letter = { x: x + 1, y: y + 1, width, height };
        letters.set(key, letter);
        x += columns;
        rowHeight = Math.max(rowHeight, rows);
        isSent = false;
      }
      return letter;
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
