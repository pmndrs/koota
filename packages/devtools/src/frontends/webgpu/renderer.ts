/// <reference types="@webgpu/types" />
import { type Font, type Glyph, createAtlas } from './atlas';
import { createColors } from './colors';
import { createInstances } from './instances';
import { shader } from './shader';

export interface BoxStyle {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  isDashed?: boolean;
  radius?: number;
  /** Which corners are round, from the top left one on in the direction of a clock. */
  round?: number;
}

/** What something is drawn on: a node, or a link when it is somewhere along one. */
export interface Anchor {
  row: number;
  along?: number;
}

export type GraphRenderer = NonNullable<Awaited<ReturnType<typeof createRenderer>>>;

/** The buffers of the shader, in the order of their bindings. */
const stores = ['slides', 'nodeTimes', 'links', 'linkTimes', 'quads'] as const;

/** Prepares a canvas to draw a graph on, unless the browser has no WebGPU for the page. */
export async function createRenderer(canvas: HTMLCanvasElement) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'low-power' });
  const device = await adapter?.requestDevice();
  if (!device) return null;
  try {
    return await prepare(canvas, device);
  } catch (error) {
    // A browser only has a few of them to give.
    device.destroy();
    throw error;
  }
}

async function prepare(canvas: HTMLCanvasElement, device: GPUDevice) {
  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('The canvas has no WebGPU');

  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'premultiplied' });

  const module = device.createShaderModule({ code: shader });
  const { VERTEX, FRAGMENT } = GPUShaderStage;
  const bindings = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX | FRAGMENT, buffer: {} },
      ...stores.map((_, i) => ({
        binding: i + 1,
        visibility: VERTEX | FRAGMENT,
        buffer: { type: 'read-only-storage' as const },
      })),
      { binding: 6, visibility: FRAGMENT, texture: {} },
      { binding: 7, visibility: FRAGMENT, sampler: {} },
    ],
  });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [bindings] });
  // Colors are multiplied with their alpha already.
  const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const;
  const createPipeline = (name: string) =>
    device.createRenderPipelineAsync({
      layout,
      vertex: { module, entryPoint: `${name}Vertex` },
      fragment: {
        module,
        entryPoint: `${name}Fragment`,
        targets: [{ format, blend: { color: over, alpha: over } }],
      },
      primitive: { topology: 'triangle-strip' },
    });
  const [dotPipeline, linkPipeline, quadPipeline] = await Promise.all(
    ['dot', 'link', 'quad'].map(createPipeline)
  );

  const { UNIFORM, STORAGE, COPY_DST } = GPUBufferUsage;
  const frame = device.createBuffer({ size: 48, usage: UNIFORM | COPY_DST });
  const createStore = (size: number) => device.createBuffer({ size, usage: STORAGE | COPY_DST });
  const buffers = stores.map(() => createStore(4096));
  const atlas = createAtlas(device, getComputedStyle(canvas).fontFamily);
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

  let bindGroup: GPUBindGroup | null = null;
  const bind = () =>
    device.createBindGroup({
      layout: bindings,
      entries: [
        { binding: 0, resource: { buffer: frame } },
        ...buffers.map((buffer, i) => ({ binding: i + 1, resource: { buffer } })),
        { binding: 6, resource: atlas.texture.createView() },
        { binding: 7, resource: sampler },
      ],
    });

  const getColor = createColors(canvas);
  const links = createInstances(14);
  const quads = createInstances(14);

  const addQuad = (
    { row, along = -1 }: Anchor,
    [x, y, width, height]: readonly [number, number, number, number]
  ) => {
    const { floats, integers, start } = quads.add();
    integers[start] = row;
    floats.set([along, x, y, width, height], start + 1);
    return { floats, integers, start };
  };

  const addGlyph = (
    anchor: Anchor,
    [x, y]: readonly [number, number],
    glyph: Glyph,
    color: string
  ) => {
    const { floats, integers, start } = addQuad(anchor, [x, y, glyph.width, glyph.height]);
    floats.set([glyph.x, glyph.y], start + 6);
    integers[start + 8] = getColor(color);
    integers[start + 13] = 1;
  };

  return {
    device,
    canvas,
    atlas,
    addGlyph,
    links,
    /** What the last frame has shown, to know when nothing moves any more. */
    movesUntil: 0,

    /** Starts over with what the next frames draw. */
    clear() {
      links.clear();
      quads.clear();
    },

    addLink(link: {
      ends: [number, number];
      start?: [number, number];
      end?: [number, number];
      radii?: [number, number];
      feet?: [number, number];
      bend?: number;
      color: string;
      width: number;
      isDashed?: boolean;
    }) {
      const { floats, integers, start } = links.add();
      integers.set(link.ends, start);
      floats.set([...(link.start ?? [0, 0]), ...(link.end ?? [0, 0])], start + 2);
      floats.set([...(link.radii ?? [0, 0]), ...(link.feet ?? [0, 0]), link.bend ?? 0], start + 6);
      integers[start + 11] = getColor(link.color);
      floats[start + 12] = link.width;
      integers[start + 13] = Number(link.isDashed ?? false);
    },

    addBox(anchor: Anchor, box: readonly [number, number, number, number], style: BoxStyle) {
      const { floats, integers, start } = addQuad(anchor, box);
      integers[start + 8] = getColor(style.fill ?? 'transparent');
      integers[start + 9] = getColor(style.stroke ?? 'transparent');
      floats[start + 10] = style.stroke ? (style.strokeWidth ?? 1) : 0;
      floats[start + 11] = style.radius ?? 0;
      integers[start + 12] = style.round ?? 15;
      integers[start + 13] = style.isDashed ? 2 : 0;
    },

    /** Adds a line of text from its left end, or around its middle. Returns where it ends. */
    addText(
      anchor: Anchor,
      [x, y]: readonly [number, number],
      text: string,
      { color, isCentered, ...font }: Font & { color: string; isCentered?: boolean }
    ): number {
      const letters = Array.from(text, (char) => atlas.getLetter(char, font));
      const width = letters.reduce((sum, letter) => sum + letter.width, 0);
      let left = isCentered ? x - width / 2 : x;
      for (const letter of letters) {
        addGlyph(anchor, [left, y - letter.height / 2], letter, color);
        left += letter.width;
      }
      return left;
    },

    /**
     * Sends numbers to one of the buffers, where they start after some others. The buffer has room
     * for all that it gets.
     */
    write(
      name: (typeof stores)[number],
      data: Parameters<GPUQueue['writeBuffer']>[2],
      count: number,
      { start = 0, total = count } = {}
    ) {
      const i = stores.indexOf(name);
      if (4 * total > buffers[i].size) {
        buffers[i].destroy();
        buffers[i] = createStore(8 * total);
        bindGroup = null;
      }
      device.queue.writeBuffer(buffers[i], 4 * start, data, 0, count);
    },

    send() {
      this.write('links', links.data, links.data.length);
      this.write('quads', quads.data, quads.data.length);
      atlas.send();
    },

    draw(values: number[]) {
      const data = new Float32Array(12);
      data.set(values);
      new Uint32Array(data.buffer)[10] = getColor('var(--surface-1)');
      device.queue.writeBuffer(frame, 0, data);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          { view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' },
        ],
      });
      bindGroup ??= bind();
      pass.setBindGroup(0, bindGroup);
      pass.setPipeline(dotPipeline);
      pass.draw(4);
      if (links.count > 0) {
        pass.setPipeline(linkPipeline);
        pass.draw(50, links.count);
      }
      pass.setPipeline(quadPipeline);
      pass.draw(4, quads.count);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}
