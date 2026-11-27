import { describe, expect, it, vi } from 'vitest';
import {
  createChanged,
  createRemoved,
  createWorld,
  getEntityId,
  getStore,
  IsExcluded,
  Not,
  Or,
  required,
  table,
  trait,
} from '../../src';

describe('table storage', () => {
  it('walks packed values after migration, swap removal and deferred edits across pages', () => {
    const P = table(trait({ x: 0, v: [1, 2] as const }));
    const V = table(trait({ step: 3 }));
    const Mark = trait();
    const world = createWorld();
    const entities = Array.from({ length: 2100 }, (_, i) => world.spawn(P({ x: i }), V));
    const query = world.query(P, V);
    entities[3].remove(V);
    entities[5].add(Mark);
    const visited = new Set<number>();
    for (const {
      entities: matches,
      indices,
      stores: [p, v],
    } of query.getPages()) {
      for (let i = 0; i < indices.length; i++) {
        expect(visited.has(matches[i])).toBe(false);
        visited.add(matches[i]);
        p.x[indices[i]] += v.step[indices[i]];
      }
    }
    expect(visited.size).toBe(2099);
    query.each((p, v, entity, i) => {
      expect(entity).toBe(query.at(i));
      p.v[0] += v.step;
      if (entity === entities[12]) entity.remove(V);
    });
    expect(entities[3].get(P)).toEqual({ x: 3, v: [1, 2] });
    expect(entities[12].get(P)).toEqual({ x: 15, v: [4, 2] });
    expect(query.length).toBe(2098);
    expect(world.query(P, Mark).first).toBe(entities[5]);
    world.destroy();
  });

  it('preserves retained values and mixes sparse and packed columns in both directions', () => {
    const P = table(trait({ x: 0 }));
    const Ref = table(trait(() => ({ name: 'first' })));
    const Weight = trait({ value: 1 });
    const world = createWorld({ retain: 1 });
    const a = world.spawn(P({ x: 5 }), Ref, Weight);
    const b = world.spawn(P({ x: 11 }), Ref, Weight);
    const Changed = createChanged();
    world.query(Changed(P));
    const changed = vi.fn();
    world.onChange(P, changed);
    world.query(Weight, P).each((w, p) => {
      p.x += w.value;
    });
    expect(changed).toHaveBeenCalledTimes(2);
    expect(world.query(Changed(P)).length).toBe(2);
    for (const {
      stores: [p, w],
      indices,
    } of world.query(P, Weight).getPages()) {
      for (const i of indices) w.value[i] = p.x[i] += 2;
    }
    const raw = getStore(world, P);
    const eid = getEntityId(a);
    expect(raw.x[eid >>> 10][eid & 1023]).toBe(8);
    expect(Object.keys(raw.x[eid >>> 10])).toContain(String(eid & 1023));
    a.remove(P);
    const Removed = createRemoved();
    b.destroy();
    const records = new Map();
    world.query(Removed(P)).each((p, e) => records.set(e, p.x));
    expect(records).toEqual(
      new Map([
        [a, 8],
        [b, 14],
      ])
    );
    const pages = world.query(createRemoved()(P)).getPages();
    expect(
      pages
        .flatMap((page) => Array.from(page.indices, (i) => page.stores[0].x[i]))
        .sort((a, b) => a - b)
    ).toEqual([8, 14]);
    a.add(P({ x: 19 }));
    expect(a.get(Ref)?.name).toBe('first');
    expect(raw.x[eid >>> 10][eid & 1023]).toBe(19);
    world.destroy();
  });

  it('keeps sparse filters, table exclusions and mixed retained rows aligned with their entities', () => {
    const P = table(trait({ point: [0, 0] as const }));
    const V = table(trait({ n: 0 }));
    const Asleep = table(trait());
    const Selected = trait();
    const world = createWorld({ retain: 0 });
    const a = world.spawn(P({ point: [2, 3] }), V({ n: 7 }), Selected);
    const b = world.spawn(P({ point: [5, 6] }), V({ n: 11 }), Asleep);
    const active = world.query(P, Not(Asleep));
    expect(active.getPages().flatMap((page) => page.entities)).toEqual([a]);
    b.remove(Asleep);
    b.add(Selected);
    const selected = world.query(P, V, Selected);
    expect(selected.getPages().flatMap((page) => page.entities)).toEqual([a, b]);
    a.remove(P);
    for (const {
      entities,
      indices,
      stores: [p, v],
    } of world.query(createRemoved()(P), V).getPages()) {
      expect(entities).toEqual([a]);
      expect(p.point[indices[0] * 2 + 1]).toBe(3);
      v.n[indices[0]] += 1;
    }
    expect(a.get(V)?.n).toBe(8);
    a.destroy();
    const next = world.spawn(P, V);
    expect(next.get(P)).toEqual({ point: [0, 0] });
    expect(b.get(P)).toEqual({ point: [5, 6] });
    world.destroy();
  });

  it('exposes native columns and independent indices for a mixed projection', () => {
    const P = table(trait({ x: 0 }));
    const V = trait({ n: 0 });
    const Flag = table(trait());
    const world = createWorld();
    const entities = Array.from({ length: 1150 }, (_, i) => world.spawn(P({ x: i }), V({ n: i })));
    const query = world.query(V, P);
    for (let i = 0; i < entities.length; i += 2) entities[i].add(Flag);
    for (const {
      stores: [v, p],
      indices: [vi, pi],
      entities: members,
    } of query.getPages({ indices: 'per-store' })) {
      for (let i = 0; i < members.length; i++) {
        expect(p.x[pi[i]]).toBe(v.n[vi[i]]);
        p.x[pi[i]]++;
      }
    }
    for (let i = 0; i < entities.length; i++) expect(entities[i].get(P)?.x).toBe(i + 1);
    world.destroy();
  });

  it('walks an Or projection when a row carries only one of the selected records', () => {
    const P = table(trait({ point: [0, 0] as const }));
    const V = table(trait(() => ({ n: 0 })));
    const world = createWorld();
    const left = world.spawn(P({ point: [3, 5] }));
    const right = world.spawn(V({ n: 7 }));
    world.query(Or(P, V)).each((p, v, entity) => {
      if (entity.has(P)) p.point[0]++;
      if (entity.has(V)) v.n++;
    });
    expect(left.get(P)).toEqual({ point: [4, 5] });
    expect(right.get(V)).toEqual({ n: 8 });
    world.destroy();
  });

  it('keeps the starting sequence during nested walks, immediate spawns and thrown callbacks', () => {
    const P = table(trait({ n: 0 }));
    const Flag = table(trait());
    const world = createWorld();
    const first = world.spawn(P),
      second = world.spawn(P);
    const query = world.query(P);
    const visits: number[] = [];
    query.each((p, entity) => {
      visits.push(entity);
      if (entity === first) {
        world.spawn(P, Flag);
        entity.add(Flag);
        query.each((inner) => {
          inner.n++;
        });
      }
      p.n++;
    });
    expect(visits).toEqual([first, second]);
    expect(first.get(P)?.n).toBe(2);
    expect(second.get(P)?.n).toBe(2);
    expect(() =>
      query.each((_p, entity) => {
        entity.remove(P);
        throw Error('stop');
      })
    ).toThrow('stop');
    expect(query.length).toBe(2);
    world.destroy();
  });

  it('handles failed initialization, exclusions, world reset, and independent worlds', () => {
    const P = table(trait({ x: required<number>() }));
    const Tag = table(trait());
    const a = createWorld(),
      b = createWorld();
    const first = a.spawn(P({ x: 4 }));
    const broken = table(
      trait({
        field: () => {
          throw new Error('failed');
        },
      })
    );
    expect(() => first.add(broken)).toThrow('failed');
    expect(first.has(broken)).toBe(false);
    const other = b.spawn(P({ x: 7 }), Tag);
    a.add(P({ x: 1 }));
    const hidden = a.spawn(P({ x: 2 }), IsExcluded);
    expect(
      a
        .query(P)
        .getPages()
        .flatMap((page) => page.entities)
    ).toEqual([first]);
    hidden.remove(IsExcluded);
    expect(
      a
        .query(P)
        .getPages()
        .flatMap((page) => page.entities)
    ).toEqual([first, hidden]);
    expect(
      a
        .query(P, Not(Tag))
        .sortBy(P, (p) => p.x)
        .toArray()
    ).toEqual([hidden, first]);
    a.reset();
    expect(a.query(P).length).toBe(0);
    expect(other.get(P)).toEqual({ x: 7 });
    expect(() => table(IsExcluded)).toThrow();
    a.destroy();
    b.destroy();
  });
});
