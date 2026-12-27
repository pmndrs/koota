import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorld, f64, i32, list, trait, u8, u16 } from '../../src';

describe('Packed lists', () => {
  const world = createWorld();
  const Spans = trait(list({ area: u8(1), floor: u16(0), next: i32([-1, 0]), weight: f64(0) }));
  beforeEach(() => world.reset());

  it('gives new elements the defaults and keeps the others', () => {
    world.add(Spans);
    const spans = world.get(Spans)!;
    expect(spans.length).toBe(0);

    spans.resize(2);
    expect(Array.from(spans.area.subarray(0, 2))).toEqual([1, 1]);
    expect(Array.from(spans.next.subarray(0, 4))).toEqual([-1, 0, -1, 0]);

    spans.floor[1] = 7;
    spans.next[3] = 9;
    spans.resize(100);
    expect(spans.length).toBe(100);
    expect(spans.floor[1]).toBe(7);
    expect(Array.from(spans.next.subarray(2, 6))).toEqual([-1, 9, -1, 0]);
    expect(spans.area[99]).toBe(1);

    // Elements that come back are new ones.
    spans.resize(1);
    spans.resize(2);
    expect([spans.floor[1], spans.next[3]]).toEqual([0, 0]);
  });

  it('packs its fields into one block without gaps', () => {
    world.add(Spans);
    const spans = world.get(Spans)!;
    spans.resize(3);
    const columns = [spans.area, spans.floor, spans.next, spans.weight];
    expect(new Set(columns.map((column) => column.buffer)).size).toBe(1);
    expect(spans.area.buffer.byteLength).toBe(3 * (1 + 2 + 8 + 8));
  });

  it('belongs to whatever holds the trait and reports changes like any other', () => {
    const [a, b] = [world.spawn(Spans), world.spawn(Spans)];
    const changed = vi.fn();
    world.onChange(Spans, changed);
    a.get(Spans)!.resize(4);
    a.changed(Spans);
    expect([a.get(Spans)!.length, b.get(Spans)!.length]).toEqual([4, 0]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('rejects fields it cannot pack', () => {
    expect(() => list({ length: u8(0) })).toThrow('LIST_FIELD');
    expect(() => list({ name: 'a' as never })).toThrow('LIST_FIELD');
  });
});
