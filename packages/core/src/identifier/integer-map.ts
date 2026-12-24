/** The slots of a map without keys, which is never written. The first key makes others. */
const NO_SLOTS: unknown[] = [0, undefined, 0, undefined];

/** 2^32 divided by the golden ratio. The high bits of a product with it spread runs of integers. */
const SCATTER = 0x9e3779b1;

/** Whether an integer map can hold a key, which takes one of 32 bits with its sign. */
export /* @inline @pure */ function isInteger(key: unknown): key is number {
  return typeof key === 'number' && (key | 0) === key;
}

/**
 * A map from integers of 32 bits to anything but undefined, for keys that are looked up, taken
 * and given back all the time. It is one list with each key next to its value. A key goes to the
 * slot its hash names or to the next free one after it. The list stays less than half full, so
 * nearly every key is found at once.
 */
export class IntegerMap<T> {
  size = 0;
  /** The bits of a hash to drop, which leaves a slot. */
  private shift = 31;
  /** A key and its value by turns. The value of a free slot is undefined. */
  private slots = NO_SLOTS as (number | T | undefined)[];

  get(key: number): T | undefined {
    const { slots } = this;
    const slot = (Math.imul(key, SCATTER) >>> this.shift) * 2;
    const value = slots[slot + 1] as T | undefined;
    if (value === undefined || slots[slot] === key) return value;
    return slots[findSlot(slots, key, slot) + 1] as T | undefined;
  }

  has(key: number): boolean {
    return this.get(key) !== undefined;
  }

  set(key: number, value: T) {
    let slot = findSlot(this.slots, key, this.home(key));
    if (this.slots[slot + 1] === undefined) {
      if (++this.size * 4 >= this.slots.length) {
        // The first list has eight slots.
        this.resize(Math.min(this.shift - 1, 29));
        slot = findSlot(this.slots, key, this.home(key));
      }
      this.slots[slot] = key;
    }
    this.slots[slot + 1] = value;
  }

  delete(key: number) {
    const { slots } = this;
    const last = slots.length - 1;
    let free = findSlot(slots, key, this.home(key));
    if (slots[free + 1] === undefined) return;
    // A key pushed past the free slot moves back into it, so that no search stops short of it.
    for (let next = (free + 2) & last; slots[next + 1] !== undefined; next = (next + 2) & last) {
      const pushed = (next - this.home(slots[next] as number)) & last;
      if (pushed < ((next - free) & last)) continue;
      slots[free] = slots[next];
      slots[free + 1] = slots[next + 1];
      free = next;
    }
    slots[free + 1] = undefined;
    // Made smaller well below the size that made it grow, so a key that comes and goes doesn't
    // resize the list each time.
    if (--this.size * 16 < slots.length && slots.length > 16) this.resize(this.shift + 1);
  }

  /** Where the slot a key belongs in starts. */
  private home(key: number): number {
    return (Math.imul(key, SCATTER) >>> this.shift) * 2;
  }

  private resize(shift: number) {
    const previous = this.slots;
    const slots = new Array<number | T | undefined>(2 ** (33 - shift));
    for (let i = 0; i < slots.length; i += 2) {
      slots[i] = 0;
      slots[i + 1] = undefined;
    }
    this.shift = shift;
    this.slots = slots;
    for (let i = 0; i < previous.length; i += 2) {
      if (previous[i + 1] === undefined) continue;
      const key = previous[i] as number;
      const slot = findSlot(slots, key, this.home(key));
      slots[slot] = key;
      slots[slot + 1] = previous[i + 1];
    }
  }
}

/** The slot that holds a key, or the free one it would take, from the slot it belongs in on. */
function findSlot(slots: unknown[], key: number, slot: number): number {
  const last = slots.length - 1;
  while (slots[slot + 1] !== undefined && slots[slot] !== key) slot = (slot + 2) & last;
  return slot;
}
