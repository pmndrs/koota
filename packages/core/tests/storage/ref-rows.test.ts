import { beforeEach, describe, expect, it } from 'vitest';
import { $compiler, createWorld, f64, i32, Row, trait, type Entity } from '../../src';

describe('Kept rows of the entities a field refers to', () => {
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
  /** The kept rows of every holder, in the order given. */
  const keptRows = (kept: ReturnType<typeof $compiler.refRows>, spans: Entity[]) => {
    const at = kept.rows.findIndex((rows) => rows !== undefined);
    const rows = kept.rows[at]!;
    const owners = kept.owners[at]!;
    return spans.flatMap((span) =>
      [rowOf(span) * 2, rowOf(span) * 2 + 1].map((i) => (Number.isNaN(owners[i]) ? -1 : rows[i]))
    );
  };
  /** The rows they should hold, found entity by entity. A dead entity has none. */
  const trueRows = (spans: Entity[]) =>
    spans.flatMap((span) =>
      (span.get(Around)!.entities as unknown as Entity[]).map((entity) =>
        entity.isAlive() ? rowOf(entity) : -1
      )
    );

  it('writes the row of a reference with the reference', () => {
    const spans = spawnRing(5);
    const kept = $compiler.refRows(world, Around, 'entities');
    expect(kept.use()).toBe(true);
    expect(keptRows(kept, spans)).toEqual(trueRows(spans));

    spans[0].set(Around, { entities: [spans[3], spans[4]] });
    spans.push(world.spawn(Span, Around({ entities: [spans[2], spans[1]] })));
    expect(kept.use()).toBe(true);
    expect(keptRows(kept, spans)).toEqual(trueRows(spans));
  });

  it('has no row for a reference written behind its back', () => {
    const spans = spawnRing(5);
    const kept = $compiler.refRows(world, Around, 'entities');
    for (const [around] of world.query(Around).tables()) around.entities[0] = spans[3];
    const rows = kept.rows.find((rows) => rows !== undefined)!;
    const owners = kept.owners.find((owners) => owners !== undefined)!;
    // The row is still the old one, and it is no longer owned by what the field holds.
    expect(rows[0]).toBe(rowOf(spans[4]));
    expect(owners[0]).not.toBe(spans[3]);
  });

  it('makes the rows again within the change that moved a row', () => {
    const spans = spawnRing(5);
    const kept = $compiler.refRows(world, Around, 'entities');
    const [gone] = spans.splice(1, 1);
    gone.destroy();
    expect(kept.use()).toBe(true);
    expect(keptRows(kept, spans)).toEqual(trueRows(spans));
  });

  it('waits for a walk to ask when the rows went out of date unused', () => {
    const spans = spawnRing(6);
    const kept = $compiler.refRows(world, Around, 'entities');
    spans.splice(1, 1)[0].destroy();
    spans.splice(1, 1)[0].destroy();

    // A read finds the rows out of date and changes nothing.
    const before = kept.owners.map((owners) => owners && Array.from(owners));
    expect(kept.use()).toBe(false);
    expect(kept.owners.map((owners) => owners && Array.from(owners))).toEqual(before);

    world.spawn();
    expect(kept.use()).toBe(true);
    expect(keptRows(kept, spans)).toEqual(trueRows(spans));
  });
});
