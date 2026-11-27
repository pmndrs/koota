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
  relation,
  required,
  table,
  trait,
  type Entity,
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
      indices: [pi, vi],
      start,
      stores: [p, v],
    } of query.getPages()) {
      expect(start).toBe(0);
      expect(pi).toBe(vi);
      expect(pi.length).toBe(matches.length);
      for (let i = 0; i < pi.length; i++) {
        expect(visited.has(matches[i])).toBe(false);
        visited.add(matches[i]);
        p.x[pi[i]] += v.step[vi[i]];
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
      indices: [pi, wi],
    } of world.query(P, Weight).getPages()) {
      for (let i = 0; i < pi.length; i++) w.value[wi[i]] = p.x[pi[i]] += 2;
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
        .flatMap((page) => Array.from(page.indices[0], (i) => page.stores[0].x[i]))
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
    const removed = world.query(createRemoved()(P), V);
    removed.each((p, v, entity) => {
      expect(entity).toBe(a);
      expect([p.point[1], v.n]).toEqual([3, 7]);
    });
    for (const {
      entities,
      indices: [pi, vi],
      stores: [p, v],
    } of removed.getPages()) {
      expect(entities).toEqual([a]);
      expect(p.point[pi[0] * 2 + 1]).toBe(3);
      v.n[vi[0]] += 1;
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
    } of query.getPages()) {
      for (let i = 0; i < members.length; i++) {
        expect(p.x[pi[i]]).toBe(v.n[vi[i]]);
        p.x[pi[i]]++;
      }
    }
    for (let i = 0; i < entities.length; i++) expect(entities[i].get(P)?.x).toBe(i + 1);
    world.destroy();
  });

  it('exposes a counted range for mixed columns whose physical rows coincide', () => {
    const P = table(trait({ x: 0 }));
    const V = trait({ n: 2 });
    const world = createWorld();
    world.add(P);
    const members = [world.spawn(P, V), world.spawn(P, V)];
    const [page] = world.query(P, V).getPages();
    expect(page.entities).toEqual(members);
    expect(page.indices[0]).toBe(page.indices[1]);
    expect(page.start).toBe(page.indices[0][0]);
    for (let i = 0; i < members.length; i++) {
      const row = page.start! + i;
      page.stores[0].x[row] += page.stores[1].n[row];
    }
    expect(members.map((member) => member.get(P)?.x)).toEqual([2, 2]);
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

  it('walks packed object and tuple values in view order and reports changes before removals', () => {
    const Body = table(trait(() => ({ mass: 1 })));
    const Position = table(trait({ point: [0, 0] as const }));
    const Moving = trait();
    const world = createWorld();
    const entities = [3, 1, 2].map((mass) => world.spawn(Body({ mass }), Position, Moving));
    const order = [entities[1], entities[2], entities[0]];
    const observed: number[] = [];
    world.onChange(Body, (entity) => {
      expect(entity.has(Moving)).toBe(true);
      observed.push(entity);
    });
    world
      .query(Body, Position, Moving)
      .sortBy(Body, (body) => body.mass)
      .each((body, p, entity, i) => {
        expect(entity).toBe(order[i]);
        p.point[1] = body.mass++;
        entity.remove(Moving);
      });
    expect(observed).toEqual(order);
    expect(entities.map((entity) => entity.get(Position)?.point[1])).toEqual([3, 1, 2]);
    expect(world.query(Moving).length).toBe(0);
    world.destroy();
  });

  it('gathers sparse values and relation targets alongside packed records after table moves', () => {
    const Body = table(trait(() => ({ mass: 0 })));
    const Weight = trait({ value: 0 });
    const Heavy = table(trait());
    const Parent = relation({ exclusive: true });
    const world = createWorld();
    const parent = world.spawn();
    const entities = Array.from({ length: 1100 }, (_, i) =>
      world.spawn(Body({ mass: i }), Weight({ value: 2 * i }), Parent(parent))
    );
    for (let i = 0; i < entities.length; i += 2) entities[i].add(Heavy);
    const query = world.query(Weight, Parent('*'), Body);
    const order = query.toArray();
    const changed: number[] = [];
    world.onChange(Body, (entity) => changed.push(entity));
    query.each((weight, target, body, entity, i) => {
      expect(target).toBe(parent);
      expect(entity).toBe(query.at(i));
      expect(weight.value).toBe(2 * body.mass);
      body.mass++;
      if (entity === entities[0]) entity.remove(Weight);
    });
    expect(changed).toEqual(order);
    expect(query.length).toBe(1099);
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

  it('returns consecutive native rows after first reading pages in a deferred scope', () => {
    const P = table(trait({ x: 0 }));
    const Flag = table(trait());
    const world = createWorld();
    const query = world.query(P);
    const members = Array.from({ length: 6 }, (_, x) => world.spawn(P({ x })));
    members[1].add(Flag);
    members[1].remove(Flag);

    world.defer(() => {
      const pages = query.getPages();
      expect(pages[0].entities).toEqual(members);
      expect(query.getPages()).toBe(pages);
    });
    const pages = query.getPages();
    const [page] = pages;
    expect(page.start).toBe(0);
    expect(Array.from(page.indices[0])).toEqual([0, 1, 2, 3, 4, 5]);
    expect(page.entities.map((entity) => entity.get(P)!.x)).toEqual(page.stores[0].x.slice(0, 6));
    expect(query.getPages()).toBe(pages);
    world.destroy();
  });

  it('keeps filtered walks aligned when a swap moves a row between chunks without changing membership', () => {
    const P = table(trait({ x: 0 }));
    const Flag = table(trait());
    const Selected = trait();
    const world = createWorld();
    const query = world.query(P, Selected);
    const members = Array.from({ length: 1152 }, (_, x) => world.spawn(P({ x })));
    const selected = members.slice(1024);
    for (const entity of selected) entity.add(Selected);

    function checkRows() {
      const seen: Entity[] = [];
      function visit(p: { x: number }, entity: Entity, index: number) {
        expect(p.x).toBe(1024 + index);
        seen.push(entity);
      }
      query.each(visit);
      expect(seen).toEqual(selected);
    }
    checkRows();
    // The tail chunk loses a matching row to a chunk outside the cached walk.
    members[0].add(Flag);
    checkRows();
    // The overwritten chunk is in the walk and the tail chunk now holds only unselected rows.
    for (let i = 0; i < 1024; i++) world.spawn(P);
    checkRows();
    selected[26].add(Flag);
    checkRows();
    world.destroy();
  });

  it('keeps cached walks in query order after migrations and a spawn inside the callback', () => {
    const P = table(trait({ x: 0 }));
    const V = table(trait({ value: 1 }));
    const Flag = table(trait());
    const world = createWorld();
    const query = world.query(P, V);
    const members = Array.from({ length: 1100 }, (_, i) => world.spawn(P({ x: i }), V));
    function move(p: { x: number }, v: { value: number }) {
      p.x += v.value;
    }
    query.each(move);
    members[2].add(Flag);
    members[4].remove(V);
    const order = query.toArray();
    const visits: number[] = [];
    function visit(p: { x: number }, v: { value: number }, entity: Entity, i: number) {
      visits.push(entity);
      expect(entity).toBe(order[i]);
      if (i === 23) world.spawn(P, V);
      move(p, v);
    }
    query.each(visit);
    expect(visits).toEqual(order);
    expect(members.map((entity) => entity.get(P)!.x)).toEqual(
      members.map((_, i) => i + (i === 4 ? 1 : 2))
    );
    expect(query.length).toBe(order.length + 1);
    function stop(_p: { x: number }, _v: { value: number }, entity: Entity) {
      entity.remove(V);
      throw Error('stop');
    }
    expect(() => query.each(stop)).toThrow('stop');
    expect(query.length).toBe(order.length);
    query.each(move);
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
