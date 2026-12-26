const PAGE_SIZE = 1024;
const NO_BLOCKS = new Uint16Array(0);
const NO_BUCKETS = new Int32Array(0);
/** A set up to this size has no index. Searching its values is as fast and takes no memory. */
const SEARCHED = 16;
/** Values a page, on average, from which a set gets blocks. */
const CLOSE = 8;
/** Room in dense a block, below which a set looks at its blocks again. A quarter of CLOSE. */
const THIN = 2;

export class SparseSet {
  /** Zero-copy backing storage. Only entries below length are live. Replaced only by detach. */
  dense: number[] = [];
  /**
   * Low 24 bits select a bucket. Full values remain distinct in dense.
   * Buckets are kept in blocks of 1024, one for each page of values the set has held,
   * so the set costs the same wherever its values start.
   * A bucket counts only when dense holds its value, which lets a block start as zeros.
   * A small set has no blocks and searches dense. A larger one whose values sit far apart
   * keeps a map. Either way the index takes memory by the values the set has held, and their
   * ids only add the two bytes a page that the block numbers take.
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
  /** The length at which a set with a map next counts the pages its values sit in. */
  private review = 0;
  length = 0;
  /** Dense indices link colliding values only after the first collision. */
  private links: number[] | undefined;

  has(val: number): boolean {
    return this.getIndex(val) !== -1;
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
   * Adds to a set that is too large to search. Such a set counts the pages its values sit in
   * when its map is made and each time it doubles, and gets blocks once they sit close together.
   */
  private addSpread(val: number): boolean {
    if (this.find(val) !== -1) return true;
    const dense = this.dense;
    const length = this.length;
    let map = this.map;
    // Entries of values that left stay behind. The map is made again before they outnumber the
    // room dense has, and a set that became small again is searched.
    const stale = map === undefined || map.size > dense.length * 2 + SEARCHED;
    if (length >= SEARCHED && (stale || length >= this.review)) {
      if (this.takeBlocks()) return false;
      this.review = length * 2;
    }
    if (stale) {
      map = this.map = length >= SEARCHED ? new Map() : undefined;
      for (let i = 0; map !== undefined && i < length; i++) map.set(dense[i], i);
    }
    if (map !== undefined) map.set(val, length);
    dense[this.length++] = val;
    return true;
  }

  /** Moves the values into blocks when they sit close together. False when they do not. */
  private takeBlocks(): boolean {
    const dense = this.dense;
    const length = this.length;
    const pages = new Set<number>();
    for (let i = 0; i < length; i++) pages.add((dense[i] >>> 10) & 0x3fff);
    if (length < pages.size * CLOSE) return false;
    // Blocks the set has are handed out again, which leaves out the pages it no longer holds.
    this.map = undefined;
    this.links = undefined;
    this.blocks.fill(0);
    this.blockCount = 0;
    for (const pageId of pages) this.openBlock(pageId);
    this.length = 0;
    for (let i = 0; i < length; i++) this.add(dense[i]);
    return true;
  }

  /**
   * Opens the block for a value in a page that has none. When that would leave the blocks thin
   * for the room dense has, they are handed out again to the pages the set still holds, or
   * given up if its values now sit far apart. Zero says the set took the value without a block.
   */
  private place(val: number, pageId: number): number {
    if (
      this.blocks.length !== 0 &&
      (this.blockCount + 1) * THIN > this.dense.length + 1 &&
      !this.takeBlocks()
    ) {
      this.sparse = NO_BUCKETS;
      this.blocks = NO_BLOCKS;
      this.blockCount = 0;
      this.links = undefined;
      if (this.addLoose(val)) return 0;
    }
    const blocks = this.blocks;
    return (pageId < blocks.length ? blocks[pageId] : 0) || this.openBlock(pageId);
  }

  private openBlock(pageId: number): number {
    if (pageId >= this.blocks.length) {
      const grown = new Uint16Array(
        Math.min(0x4000, Math.max((pageId + 64) & ~63, this.blocks.length * 2))
      );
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
    const count = blocks.length;
    let block = pageId < count ? blocks[pageId] : 0;
    if (block === 0) {
      if (count === 0 && this.addLoose(val)) return;
      block = this.place(val, pageId);
      if (block === 0) return;
    }
    const bucket = ((block - 1) << 10) | (key & 1023);
    const sparse = this.sparse;
    const head = sparse[bucket];

    if (head < this.length && (this.dense[head] & 0xffffff) === key) {
      if (this.linkCollision(val, head)) return;
    } else if (this.links !== undefined) {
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

  /** Adds a run of values at once. One the fast path cannot take goes through add. */
  append(values: readonly number[], count: number): void {
    for (let i = 0; i < count;) {
      if (this.links === undefined && this.blocks !== NO_BLOCKS) i = this.appendRun(values, i, count);
      if (i < count) this.add(values[i++]);
    }
  }

  /** Adds values for as long as their pages have blocks and none collides. Where it stopped. */
  private appendRun(values: readonly number[], i: number, count: number): number {
    const { dense, blocks, sparse } = this;
    const held = blocks.length;
    let length = this.length;
    for (; i < count; i++) {
      const val = values[i];
      const key = val & 0xffffff;
      const pageId = key >>> 10;
      const block = pageId < held ? blocks[pageId] : 0;
      if (block === 0) break;
      const bucket = ((block - 1) << 10) | (key & 1023);
      const head = sparse[bucket];
      if (head < length && (dense[head] & 0xffffff) === key) break;
      sparse[bucket] = length;
      dense[length++] = val;
    }
    this.length = length;
    return i;
  }

  remove(val: number): void {
    const index = this.getIndex(val);
    if (index === -1) return;

    const sparse = this.sparse;
    const links = this.links;
    if (links !== undefined) {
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
      if (this.blocks !== NO_BLOCKS) {
        const bucket = this.bucketOf(swapped);
        if (links === undefined || sparse[bucket] === this.length) {
          sparse[bucket] = index;
        } else {
          let previous = sparse[bucket];
          while (links[previous] !== this.length) previous = links[previous];
          links[previous] = index;
        }
      } else if (this.map !== undefined) this.map.set(swapped, index);
      this.dense[index] = swapped;
      if (links !== undefined) links[index] = links[this.length];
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
    const count = blocks.length;
    if (pageId >= count) return count === 0 ? this.find(val) : -1;
    const block = blocks[pageId];
    if (block !== 0) {
      const index = this.sparse[((block - 1) << 10) | (val & 1023)];
      if (index < this.length) {
        if (this.dense[index] === val) return index;
        if (this.links !== undefined) return this.findCollision(val, index);
      }
    }
    return -1;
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
