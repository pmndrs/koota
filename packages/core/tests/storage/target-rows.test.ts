import { beforeEach, describe, expect, it } from 'vitest';
import { $compiler, createWorld, f64, i32, Row, trait, type Entity } from '../../src';

describe('Kept rows of referred entities', () => {
  const world = createWorld();
  const Span = trait({ height: i32(0) }).setStorage('table');
  const Around = trait({ entities: f64([0, 0]) }).setStorage('table');
  beforeEach(() => world.reset());

  const rowOf = (entity: Entity) => world.query(Span).select(Row).get(entity) as number;
  const spawnRing = (count: number) => {
    const spans: Entity[] = [];
    for (let i = 0; i < count; i++) spans.push(world.spawn(Span({ height: i }), Around));
    for (let i = 0; i < count; i++) {
      spans[i].set(Around, { entities: [spans[(i + count - 1) % count], spans[(i + 1) % count]] });
    }
    return spans;
  };
  /** The rows that the kept rows should hold, found entity by entity. */
  const expected = (spans: Entity[]) =>
    spans
      .slice()
      .sort((a, b) => rowOf(a) - rowOf(b))
      .flatMap((span) =>
        (span.get(Around)!.entities as number[]).map((entity) => rowOf(entity as Entity))
      );

  it('keeps the row of each reference as it is written', () => {
    const spans = spawnRing(5);
    const kept = $compiler.targetRows(world, Around, 'entities');
    expect(kept.current()).toBe(true);
    expect(Array.from(kept.rows.slice(0, 10))).toEqual(expected(spans));

    spans[0].set(Around, { entities: [spans[3], spans[4]] });
    expect(kept.current()).toBe(true);
    expect(Array.from(kept.rows.slice(0, 10))).toEqual(expected(spans));
  });

  it('leaves the rows unused after a row moved, and makes them again at the next change', () => {
    const spans = spawnRing(5);
    const kept = $compiler.targetRows(world, Around, 'entities');
    const [gone] = spans.splice(1, 1);
    for (const span of spans) span.set(Around, { entities: [spans[0], spans[0]] });
    gone.destroy();

    // A read finds the rows out of date and changes nothing.
    const before = Array.from(kept.rows);
    expect(kept.current()).toBe(false);
    expect(Array.from(kept.rows)).toEqual(before);

    world.spawn();
    expect(kept.current()).toBe(true);
    expect(Array.from(kept.rows.slice(0, 8))).toEqual(expected(spans));
  });
});
