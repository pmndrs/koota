const PAGE_SIZE = 1024;
const NO_BLOCKS = new Uint16Array(0);
const NO_BUCKETS = new Int32Array(0);
/** A set up to this size has no index. Searching its values is as fast and takes no memory. */
const SEARCHED = 16;
/** Values a page, on average, from which blocks cost less than they save. */
const CLOSE = 8;

export class SparseSet {
  /** Zero-copy backing storage. Only entries below length are live. Replaced only by detach. */
  dense: number[] = [];
  /**
   * Low 24 bits select a bucket. Full values remain distinct in dense.
   * Buckets are kept in blocks of 1024, one for each page of values the set has held,
   * so the set costs the same wherever its values start.
   * A bucket counts only when dense holds its value, which lets a block start as zeros.
   * A small set has no blocks and searches dense. A larger one whose values sit far apart
   * keeps a map, so no set pays for a block that holds a value or two.
   */
  private sparse = NO_BUCKETS;
  /** The number of a page's block, counted from one. Zero until the set holds a value there. */
  private blocks = NO_BLOCKS;
  private blockCount = 0;
  /**
   * Where each value sits in dense, for a set without blocks that is too large to search. An
   * entry counts only when dense holds its value there, so clearing leaves the map alone.
   */
  private map: Map<number, number> | undefined;
  /** The length at which a set without blocks next counts the pages its values sit in. */
  private review = SEARCHED;
  length = 0;
  /** Dense indices link colliding values only after the first collision. */
  private links: number[] | undefined;

  has(val: number): boolean {
    if (this.links) return this.getIndex(val) !== -1;
    const pageId = (val >>> 10) & 0x3fff;
    const blocks = this.blocks;
    if (pageId >= blocks.length) return blocks.length === 0 && this.find(val) !== -1;
    const block = blocks[pageId];
    if (block === 0) return false;
    const index = this.sparse[((block - 1) << 10) | (val & 1023)];
    return index < this.length && this.dense[index] === val;
  }

  /** Where a value sits in a set that has no blocks, or -1. */
  private find(val: number): number {
    if (this.map !== undefined) return this.findMapped(val);
    const dense = this.dense;
    for (let i = 0, length = this.length; i < length; i++) if (dense[i] === val) return i;
    return -1;
  }

  private findMapped(val: number): number {
    const index = this.map!.get(val);
    return index !== undefined && index < this.length && this.dense[index] === val ? index : -1;
  }

  /** Adds to a set that has no blocks. False when the value still has to be added through them. */
  private addLoose(val: number): boolean {
    if (this.map === undefined && this.length < SEARCHED) {
      if (this.find(val) === -1) this.dense[this.length++] = val;
      return true;
    }
    return this.addSpread(val);
  }

  /**
   * Adds to a set that is too large to search. Each time such a set doubles it counts the pages
   * its values sit in, and gets blocks once they sit close together. It keeps them from then on.
   */
  private addSpread(val: number): boolean {
    if (this.find(val) !== -1) return true;
    const dense = this.dense;
    const length = this.length;
    if (length >= this.review) {
      const pages = new Set<number>();
      for (let i = 0; i < length; i++) pages.add((dense[i] >>> 10) & 0x3fff);
      if (length >= pages.size * CLOSE) {
        this.map = undefined;
        for (const pageId of pages) this.openBlock(pageId);
        this.length = 0;
        for (let i = 0; i < length; i++) this.add(dense[i]);
        return false;
      }
      this.review = length * 2;
    }
    // Entries of values that left stay behind. The map is made again before they outnumber the
    // rest, and a set that became small again is searched.
    let map = this.map;
    if (map === undefined || map.size > length * 2 + SEARCHED) {
      map = this.map = length >= SEARCHED ? new Map() : undefined;
      for (let i = 0; map !== undefined && i < length; i++) map.set(dense[i], i);
    }
    map?.set(val, length);
    dense[this.length++] = val;
    return true;
  }

  private openBlock(pageId: number): number {
    if (pageId >= this.blocks.length) {
      const grown = new Uint16Array((pageId + 64) & ~63);
      grown.set(this.blocks);
      this.blocks = grown;
    }
    const block = ++this.blockCount;
    if (block * PAGE_SIZE > this.sparse.length) {
      const grown = new Int32Array(Math.max(PAGE_SIZE, this.sparse.length * 2));
      grown.set(this.sparse);
      this.sparse = grown;
    }
    return (this.blocks[pageId] = block);
  }

  /** Where a held value's bucket sits. */
  private bucketOf(val: number): number {
    return ((this.blocks[(val >>> 10) & 0x3fff] - 1) << 10) | (val & 1023);
  }

  add(val: number): void {
    const key = val & 0xffffff;
    const pageId = key >>> 10;
    const blocks = this.blocks;
    let block = pageId < blocks.length ? blocks[pageId] : 0;
    if (block === 0) {
      if (blocks.length === 0 && this.addLoose(val)) return;
      block = this.blocks[pageId] || this.openBlock(pageId);
    }
    const bucket = ((block - 1) << 10) | (key & 1023);
    const sparse = this.sparse;
    const head = sparse[bucket];

    if (head < this.length && (this.dense[head] & 0xffffff) === key) {
      if (this.linkCollision(val, head)) return;
    } else if (this.links) {
      this.links[this.length] = -1;
    }

    sparse[bucket] = this.length;
    this.dense[this.length++] = val;
  }

  /** Links a value behind the one that holds its bucket. True when the set already holds it. */
  private linkCollision(val: number, head: number): boolean {
    if (this.has(val)) return true;
    this.links ??= new Array<number>(this.length).fill(-1);
    this.links[this.length] = head;
    return false;
  }

  /** Adds a run of values at once. A value the set already holds falls back to add. */
  append(values: readonly number[], count: number): void {
    const { dense } = this;
    let length = this.length;
    let i = 0;
    if (!this.links && this.blocks.length !== 0) {
      for (; i < count; i++) {
        const val = values[i];
        const key = val & 0xffffff;
        const pageId = key >>> 10;
        const block =
          (pageId < this.blocks.length ? this.blocks[pageId] : 0) || this.openBlock(pageId);
        const bucket = ((block - 1) << 10) | (key & 1023);
        const head = this.sparse[bucket];
        if (head < length && (dense[head] & 0xffffff) === key) break;
        this.sparse[bucket] = length;
        dense[length++] = val;
      }
      this.length = length;
    }
    for (; i < count; i++) this.add(values[i]);
  }

  remove(val: number): void {
    const index = this.getIndex(val);
    if (index === -1) return;

    const sparse = this.sparse;
    const links = this.links;
    if (links) {
      const bucket = this.bucketOf(val);
      let previous = sparse[bucket];
      if (previous === index) {
        sparse[bucket] = links[index] === -1 ? this.length : links[index];
      } else {
        while (links[previous] !== index) previous = links[previous];
        links[previous] = links[index];
      }
    }

    this.length--;
    const swapped = this.dense[this.length];
    if (swapped !== val) {
      if (this.blocks.length !== 0) {
        const bucket = this.bucketOf(swapped);
        if (!links || sparse[bucket] === this.length) {
          sparse[bucket] = index;
        } else {
          let previous = sparse[bucket];
          while (links[previous] !== this.length) previous = links[previous];
          links[previous] = index;
        }
      } else this.map?.set(swapped, index);
      this.dense[index] = swapped;
      if (links) links[index] = links[this.length];
    }
  }

  clear(): void {
    this.length = 0;
    this.links = undefined;
  }

  sort(): void {
    this.dense.length = this.length;
    this.dense.sort((a, b) => a - b);
    this.length = 0;
    for (let i = 0; i < this.dense.length; i++) {
      this.add(this.dense[i]);
    }
  }

  /** Returns the live dense index, or -1 when absent. */
  getIndex(val: number): number {
    const pageId = (val >>> 10) & 0x3fff;
    const blocks = this.blocks;
    if (pageId >= blocks.length) return blocks.length === 0 ? this.find(val) : -1;
    const block = blocks[pageId];
    if (block === 0) return -1;
    const index = this.sparse[((block - 1) << 10) | (val & 1023)];
    if (!(index < this.length)) return -1;
    if (this.dense[index] === val) return index;
    return this.links ? this.findCollision(val, index) : -1;
  }

  private findCollision(val: number, index: number): number {
    if ((this.dense[index] & 0xffffff) !== (val & 0xffffff)) return -1;
    const links = this.links!;
    for (index = links[index]; index >= 0; index = links[index]) {
      if (this.dense[index] === val) return index;
    }
    return -1;
  }

  /** Moves the live entries to a fresh array, so a reader holding the old one keeps its contents. */
  detach(): void {
    this.dense = this.dense.slice(0, this.length);
  }

  /** Copies the current contents into an independent array. */
  toArray(): number[] {
    return this.dense.slice(0, this.length);
  }
}
