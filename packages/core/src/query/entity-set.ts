import type { Entity } from '../entity/types';

/**
 * A list of entities that holds each once and knows where it is. Entities keep the order they were
 * added in, except that the last one takes the place of one removed. A set compares whole handles,
 * so a dead entity is not mistaken for a live one with its id. Speed and memory follow how many
 * entities a set has held and never what their ids are.
 */
export class EntitySet {
  /** Only the entries below length are live. Replaced only by detach. */
  dense: Entity[] = [];
  length = 0;
  /**
   * A hash table of places in dense, counted from one so that zero is a free slot. An entity is in
   * the first slot that was free from its home on. Multiplying by the golden ratio spreads the homes
   * of handles that are close together or evenly spaced. At least half of the slots stay free.
   */
  private slots = new Int32Array(2);
  /** Leaves as many bits of a hash as it takes to name a slot. */
  private shift = 31;

  has(entity: Entity): boolean {
    return this.getIndex(entity) !== -1;
  }

  /** Where an entity is in dense, or -1. */
  getIndex(entity: Entity): number {
    return this.slots[this.findSlot(entity)] - 1;
  }

  add(entity: Entity): void {
    const slot = this.findSlot(entity);
    const { slots } = this;
    if (slots[slot] !== 0) return;
    this.dense[this.length] = entity;
    slots[slot] = ++this.length;
    if (this.length * 2 >= slots.length) this.grow();
  }

  remove(entity: Entity): void {
    const slot = this.findSlot(entity);
    const place = this.slots[slot];
    if (place === 0) return;
    this.freeSlot(slot);
    const last = this.dense[--this.length];
    if (last === entity) return;
    this.dense[place - 1] = last;
    this.slots[this.findSlot(last)] = place;
  }

  clear(): void {
    // Removing a few entities is faster than wiping the slots, above all where there once were many.
    if (this.length < Math.max(8, this.slots.length / 16)) {
      while (this.length > 0) this.remove(this.dense[this.length - 1]);
    } else {
      this.slots.fill(0);
      this.length = 0;
    }
  }

  /** Moves the live entries to a fresh array, so a reader holding the old one keeps its contents. */
  detach(): void {
    this.dense = this.dense.slice(0, this.length);
  }

  private grow() {
    this.slots = new Int32Array(this.slots.length * 2);
    this.shift -= 1;
    for (let i = 0; i < this.length; i++) this.slots[this.findSlot(this.dense[i])] = i + 1;
  }

  /** The slot of an entity, or the free one it would take. */
  private findSlot(entity: Entity): number {
    const { dense, slots } = this;
    let slot = Math.imul(entity, 0x9e3779b1) >>> this.shift;
    while (slots[slot] !== 0 && dense[slots[slot] - 1] !== entity)
      slot = (slot + 1) & (slots.length - 1);
    return slot;
  }

  /** Frees a slot and moves later entries back over it, so none is cut off from its home. */
  private freeSlot(free: number) {
    const { dense, slots, shift } = this;
    const mask = slots.length - 1;
    for (let slot = (free + 1) & mask; slots[slot] !== 0; slot = (slot + 1) & mask) {
      const home = Math.imul(dense[slots[slot] - 1], 0x9e3779b1) >>> shift;
      if (((slot - home) & mask) < ((slot - free) & mask)) continue;
      slots[free] = slots[slot];
      free = slot;
    }
    slots[free] = 0;
  }
}
