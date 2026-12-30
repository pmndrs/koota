import type { Entity } from 'koota';
import { Buffer, type ITypedArray } from 'pixi.js';

// A model matrix of 16 numbers, then a color of 4.
export const INSTANCE_SIZE = 20;

/**
 * The transform and color of every block of one kind in a buffer. The rows stay packed, so removing
 * one moves the last row into its place.
 */
export class BlockInstances {
  readonly buffer = new Buffer(undefined, false);
  private data = new Float32Array(1024 * INSTANCE_SIZE);
  private blocks: Entity[] = [];
  private opacity: number;

  constructor(opacity = 1) {
    this.opacity = opacity;
    this.upload();
  }

  get count() {
    return this.blocks.length;
  }

  add(block: Entity) {
    const index = this.blocks.push(block) - 1;
    if (this.data.length < this.count * INSTANCE_SIZE) {
      const grown = new Float32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data.fill(0, index * INSTANCE_SIZE, (index + 1) * INSTANCE_SIZE);
    this.tint(index, 1);
    return index;
  }

  /** Returns the block that moved into the free row, if any did. */
  remove(index: number) {
    const last = this.blocks.pop()!;
    if (index === this.count) return;
    this.blocks[index] = last;
    const start = this.count * INSTANCE_SIZE;
    this.data.copyWithin(index * INSTANCE_SIZE, start, start + INSTANCE_SIZE);
    this.upload();
    return last;
  }

  place(index: number, x: number, y: number, z: number, size: number) {
    const { data } = this;
    const row = index * INSTANCE_SIZE;
    data[row] = data[row + 5] = data[row + 10] = size;
    data[row + 12] = x;
    data[row + 13] = y;
    data[row + 14] = z;
    data[row + 15] = 1;
    this.upload();
  }

  tint(index: number, brightness: number) {
    const color = index * INSTANCE_SIZE + 16;
    this.data.fill(brightness, color, color + 3);
    this.data[color + 3] = this.opacity;
    this.upload();
  }

  // Marks the buffer as changed. PixiJS sends it to the GPU once, when it draws the blocks.
  private upload() {
    // PixiJS types buffer data as an ArrayBuffer, although it takes typed arrays.
    this.buffer.update(this.data as unknown as ITypedArray);
  }
}
