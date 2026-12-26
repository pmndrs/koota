import { beforeEach, describe, expect, it } from 'vitest';
import { SparseSet } from '../src';

describe('SparseSet', () => {
  let set: SparseSet;

  beforeEach(() => {
    set = new SparseSet();
  });

  it('should add values correctly', () => {
    // Should add 0 just fine.
    set.add(0);
    expect(set.toArray()).toEqual([0]);
    expect(set.has(0)).toBe(true);

    set.add(1);
    set.add(2);
    expect(set.toArray()).toEqual([0, 1, 2]);
    expect(set.getIndex(1)).toBe(1);
    expect(set.getIndex(2)).toBe(2);
  });

  it('should not add duplicate values', () => {
    set.add(1);
    set.add(1);
    expect(set.toArray()).toEqual([1]);
  });

  it('should check if a value exists', () => {
    set.add(1);
    expect(set.has(1)).toBe(true);
    expect(set.has(2)).toBe(false);
  });

  it('should remove values correctly', () => {
    set.add(1);
    set.add(2);
    set.remove(1);
    expect(set.toArray()).toEqual([2]);
    expect(set.has(1)).toBe(false);
    expect(set.has(2)).toBe(true);
  });

  it.each([
    ['close together', 3],
    ['far apart', 7919],
  ])('should keep many values that sit %s', (_, step) => {
    const values = Array.from({ length: 200 }, (_, i) => i * step);
    for (const value of values) set.add(value);
    for (const value of values) set.add(value);
    expect(set.length).toBe(200);

    for (let i = 0; i < 200; i += 2) set.remove(values[i]);
    expect(set.length).toBe(100);
    for (let i = 0; i < 200; i++) expect(set.has(values[i])).toBe(i % 2 === 1);
    expect(set.has(7)).toBe(false);
  });

  it('should keep values that start close together and then spread out', () => {
    const close = Array.from({ length: 40 }, (_, i) => 5000 + i);
    const apart = Array.from({ length: 400 }, (_, i) => 100000 + i * 3000);
    for (const value of close) set.add(value);
    set.append(apart, 200);
    for (let i = 200; i < 400; i++) set.add(apart[i]);
    expect(set.length).toBe(440);

    for (let i = 0; i < 400; i += 2) set.remove(apart[i]);
    expect(set.length).toBe(240);
    for (const value of close) expect(set.has(value)).toBe(true);
    for (let i = 0; i < 400; i++) expect(set.has(apart[i])).toBe(i % 2 === 1);
  });

  it('should clear the set correctly', () => {
    set.add(1);
    set.add(2);
    set.clear();
    expect(set.length).toBe(0);
    expect(set.toArray()).toEqual([]);
    expect(set.has(1)).toBe(false);
    expect(set.has(2)).toBe(false);

    set.add(2);
    expect(set.has(1)).toBe(false);
    expect(set.has(2)).toBe(true);
    expect(set.toArray()).toEqual([2]);
  });

  it('should sort the set correctly', () => {
    set.add(3);
    set.add(1);
    set.add(2);
    set.add(4);
    set.remove(4);
    set.sort();
    expect(set.toArray()).toEqual([1, 2, 3]);
    expect(set.getIndex(1)).toBe(0);
    expect(set.getIndex(2)).toBe(1);
    expect(set.getIndex(3)).toBe(2);
    expect(set.has(4)).toBe(false);
  });

  it.each([0, 1, 128])(
    'keeps colliding values distinct when removing generation %i',
    (generation) => {
      const values = [7, (1 << 24) | 7, (128 << 24) | 7, 8];
      for (const value of values) set.add(value);
      set.add(values[0]);
      expect(set.length).toBe(values.length);

      const removed = (generation << 24) | 7;
      set.remove(removed);
      set.sort();
      expect(set.toArray()).toEqual(
        values.filter((value) => value !== removed).sort((a, b) => a - b)
      );
      expect(set.has(removed)).toBe(false);
      for (const value of set.toArray()) {
        expect(set.has(value)).toBe(true);
        expect(set.dense[set.getIndex(value)]).toBe(value);
      }

      set.clear();
      set.add(removed);
      expect(set.toArray()).toEqual([removed]);
      for (const value of values) expect(set.has(value)).toBe(value === removed);
    }
  );

  it('detaches to a fresh array and leaves the old one untouched', () => {
    set.add(1);
    set.add(2);
    set.add(3);
    const before = set.dense;

    set.detach();
    set.remove(1);
    set.add(4);

    expect(before).toEqual([1, 2, 3]);
    expect(set.dense).not.toBe(before);
    expect(set.toArray()).toEqual([3, 2, 4]);
    expect(set.has(1)).toBe(false);
  });

  it('reads live storage without copying and creates independent array snapshots', () => {
    set.add(1);
    set.add(2);
    const dense = set.dense;
    const snapshot = set.toArray();

    set.remove(1);

    expect(set.dense).toBe(dense);
    expect(dense[0]).toBe(2);
    expect(set.length).toBe(1);
    expect(snapshot).toEqual([1, 2]);
    expect(set.toArray()).toEqual([2]);
  });
});
