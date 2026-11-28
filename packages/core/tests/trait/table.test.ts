import { describe, expect, it, vi } from 'vitest';
import {
  createChanged,
  createRemoved,
  createWorld,
  getStore,
  IsExcluded,
  Not,
  Or,
  relation,
  required,
  trait,
  type Entity,
  type QueryPage,
} from '../../src';

function pageEntities(pages: readonly QueryPage<any>[]) {
  return pages.flatMap((page) => page.entities.slice(0, page.count));
}

describe('table storage', () => {
  it('fixes the storage of a trait when it is defined', () => {
    expect(trait({ x: 0 }).storage).toBe('sparse');
    expect(trait({ x: 0 }, { storage: 'table' }).storage).toBe('table');
    expect(trait({}, { storage: 'table' }).storage).toBe('table');
  });

  it('walks packed values after migration, swap removal and deferred edits across pages', () => {
    const P = trait({ x: 0, v: [1, 2] as const }, { storage: 'table' });
    const V = trait({ step: 3 }, { storage: 'table' });
    const Mark = trait();
    const world = createWorld();
    const entities = Array.from({ length: 2100 }, (_, i) => world.spawn(P({ x: i }), V));
    const query = world.query(P, V);
    entities[3].remove(V);
    entities[5].add(Mark);
    const visited = new Set<number>();
    for (const {
      entities: matches,
      count,
      start,
      stores: [p, v],
    } of query.getPages()) {
      expect(start).toBe(0);
      for (let i = 0; i < count; i++) {
        expect(visited.has(matches[i])).toBe(false);
        visited.add(matches[i]);
        p.x[i] += v.step[i];
      }
    }
    expect(visited.size).toBe(2099);
    visited.clear();
    query.each((p, v, entity) => {
      visited.add(entity);
      p.v[0] += v.step;
      if (entity === entities[12]) entity.remove(V);
    });
    expect(visited.size).toBe(2099);
    expect(entities[3].get(P)).toEqual({ x: 3, v: [1, 2] });
    expect(entities[12].get(P)).toEqual({ x: 15, v: [4, 2] });
    expect(query.length).toBe(2098);
    expect(world.query(P, Mark).first).toBe(entities[5]);
    world.destroy();
  });

  it('reads table and sparse columns together and reports changes', () => {
    const P = trait({ x: 0 }, { storage: 'table' });
    const Weight = trait({ value: 1 });
    const world = createWorld();
    const a = world.spawn(P({ x: 5 }), Weight);
    const b = world.spawn(P({ x: 11 }), Weight);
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
      count,
    } of world.query(P, Weight).getPages()) {
      for (let i = 0; i < count; i++) w.value[wi[i]] = p.x[pi[i]] += 2;
    }
    expect([a.get(P)?.x, b.get(Weight)?.value]).toEqual([8, 14]);
    world.destroy();
  });

  it('drops the value of a removed table trait and keeps the rest of the row', () => {
    const P = trait({ x: 0 }, { storage: 'table' });
    const Ref = trait(() => ({ name: 'first' }), { storage: 'table' });
    const world = createWorld();
    const a = world.spawn(P({ x: 5 }), Ref);
    const Removed = createRemoved();
    world.query(Removed(P));
    a.remove(P);
    expect(world.query(Removed(P)).toArray()).toEqual([a]);
    expect(a.get(P)).toBeUndefined();
    a.add(P);
    expect(a.get(P)).toEqual({ x: 0 });
    expect(a.get(Ref)?.name).toBe('first');
    expect(() => getStore(world, P)).toThrow();
    world.destroy();
  });

  it('keeps sparse filters and table exclusions aligned with their entities', () => {
    const P = trait({ point: [0, 0] as const }, { storage: 'table' });
    const V = trait({ n: 0 }, { storage: 'table' });
    const Asleep = trait({}, { storage: 'table' });
    const Selected = trait();
    const world = createWorld({ retain: 0 });
    const a = world.spawn(P({ point: [2, 3] }), V({ n: 7 }), Selected);
    const b = world.spawn(P({ point: [5, 6] }), V({ n: 11 }), Asleep);
    const c = world.spawn(P({ point: [8, 9] }), V({ n: 13 }));
    expect(new Set(pageEntities(world.query(P, Not(Asleep)).getPages()))).toEqual(new Set([a, c]));
    b.remove(Asleep);
    b.add(Selected);
    const selected = world.query(P, V, Selected);
    expect(new Set(pageEntities(selected.getPages()))).toEqual(new Set([a, b]));
    for (const {
      entities,
      count,
      indices: [pi, vi],
      stores: [p, v],
    } of selected.getPages()) {
      for (let i = 0; i < count; i++) {
        expect(p.point[pi[i] * 2]).toBe(entities[i].get(P)!.point[0]);
        v.n[vi[i]] += 1;
      }
    }
    expect([a, b, c].map((entity) => entity.get(V)!.n)).toEqual([8, 12, 13]);
    a.destroy();
    const next = world.spawn(P, V);
    expect(next.get(P)).toEqual({ point: [0, 0] });
    expect(b.get(P)).toEqual({ point: [5, 6] });
    world.destroy();
  });

  it('exposes native columns and independent indices for a mixed projection', () => {
    const P = trait({ x: 0 }, { storage: 'table' });
    const V = trait({ n: 0 });
    const Flag = trait({}, { storage: 'table' });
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
    const P = trait({ x: 0 }, { storage: 'table' });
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
    const P = trait({ point: [0, 0] as const }, { storage: 'table' });
    const V = trait(() => ({ n: 0 }), { storage: 'table' });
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
    const Body = trait(() => ({ mass: 1 }), { storage: 'table' });
    const Position = trait({ point: [0, 0] as const }, { storage: 'table' });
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
    const Body = trait(() => ({ mass: 0 }), { storage: 'table' });
    const Weight = trait({ value: 0 });
    const Heavy = trait({}, { storage: 'table' });
    const Parent = relation({ exclusive: true });
    const world = createWorld();
    const parent = world.spawn();
    const entities = Array.from({ length: 1100 }, (_, i) =>
      world.spawn(Body({ mass: i }), Weight({ value: 2 * i }), Parent(parent))
    );
    for (let i = 0; i < entities.length; i += 2) entities[i].add(Heavy);
    const query = world.query(Weight, Parent('*'), Body);
    const changed = new Set<number>();
    world.onChange(Body, (entity) => changed.add(entity));
    query.each((weight, target, body, entity) => {
      expect(target).toBe(parent);
      expect(weight.value).toBe(2 * body.mass);
      body.mass++;
      if (entity === entities[0]) entity.remove(Weight);
    });
    expect(changed).toEqual(new Set(entities));
    expect(query.length).toBe(1099);
    world.destroy();
  });

  it('keeps the starting members during nested walks, immediate spawns and thrown callbacks', () => {
    const P = trait({ n: 0 }, { storage: 'table' });
    const Flag = trait({}, { storage: 'table' });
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
    expect(new Set(visits)).toEqual(new Set([first, second]));
    expect(visits).toHaveLength(2);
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

  it('keeps a held page valid while a deferred scope spawns and removes', () => {
    const P = trait({ x: 0 }, { storage: 'table' });
    const world = createWorld();
    const query = world.query(P);
    const spawned = Array.from({ length: 6 }, (_, x) => world.spawn(P({ x })));
    world.defer(() => {
      const [page] = query.getPages();
      world.spawn(P({ x: 99 }));
      spawned[2].remove(P);
      expect(page.count).toBe(6);
      const {
        entities,
        start,
        stores: [p],
      } = page;
      for (let i = 0; i < page.count; i++) {
        expect(p.x[start! + i]).toBe(spawned.indexOf(entities[i] as Entity));
      }
      expect(pageEntities(query.getPages())).toHaveLength(7);
    });
    expect(pageEntities(query.getPages())).toHaveLength(6);
    world.destroy();
  });

  it('reads each entity its own row in a filtered walk after rows move between chunks', () => {
    const P = trait({ x: 0 }, { storage: 'table' });
    const Flag = trait({}, { storage: 'table' });
    const Selected = trait();
    const world = createWorld();
    const query = world.query(P, Selected);
    const members = Array.from({ length: 1152 }, (_, x) => world.spawn(P({ x })));
    const selected = members.slice(1024);
    for (const entity of selected) entity.add(Selected);

    const expected = new Map(members.map((entity, x) => [entity, x]));
    function checkRows() {
      const seen = new Set<Entity>();
      function visit(p: { x: number }, entity: Entity) {
        expect(p.x).toBe(expected.get(entity));
        seen.add(entity);
      }
      query.each(visit);
      expect(seen).toEqual(new Set(selected));
    }
    checkRows();
    // A selected row from the last chunk fills the row this entity leaves in the first.
    members[0].add(Flag);
    checkRows();
    for (let i = 0; i < 1024; i++) world.spawn(P);
    checkRows();
    selected[26].add(Flag);
    checkRows();
    world.destroy();
  });

  it('visits every member once after migrations and leaves out a spawn made by the callback', () => {
    const P = trait({ x: 0 }, { storage: 'table' });
    const V = trait({ value: 1 }, { storage: 'table' });
    const Flag = trait({}, { storage: 'table' });
    const world = createWorld();
    const query = world.query(P, V);
    const spawned = Array.from({ length: 1100 }, (_, i) => world.spawn(P({ x: i }), V));
    function move(p: { x: number }, v: { value: number }) {
      p.x += v.value;
    }
    query.each(move);
    spawned[2].add(Flag);
    spawned[4].remove(V);
    const before = query.toArray();
    const visits: number[] = [];
    function visit(p: { x: number }, v: { value: number }, entity: Entity, i: number) {
      expect(i).toBe(visits.length);
      visits.push(entity);
      if (i === 23) world.spawn(P, V);
      move(p, v);
    }
    query.each(visit);
    expect(visits).toHaveLength(before.length);
    expect(new Set(visits)).toEqual(new Set(before));
    expect(spawned.map((entity) => entity.get(P)!.x)).toEqual(
      spawned.map((_, i) => i + (i === 4 ? 1 : 2))
    );
    expect(query.length).toBe(before.length + 1);
    function stop(_p: { x: number }, _v: { value: number }, entity: Entity) {
      entity.remove(V);
      throw Error('stop');
    }
    expect(() => query.each(stop)).toThrow('stop');
    expect(query.length).toBe(before.length);
    query.each(move);
    world.destroy();
  });

  it('walks the right entities from hooks while a spawn or destroy is part way', () => {
    const P = trait({ x: 0 }, { storage: 'table' });
    const V = trait({ n: 0 }, { storage: 'table' });
    const world = createWorld();
    const alone = world.query(P, Not(V));
    const plain = Array.from({ length: 80 }, (_, x) => world.spawn(P({ x })));
    plain[0].add(IsExcluded);
    const seen: Entity[][] = [];
    function visit() {
      const visits: Entity[] = [];
      alone.each((_p, entity) => visits.push(entity));
      seen.push(visits);
    }
    // The new entity holds only P when this runs, and its row already sits beside V.
    const stopAdd = world.onAdd(P, visit);
    const spawned = world.spawn(P({ x: 99 }), V);
    stopAdd();
    expect(new Set(seen[0])).toEqual(new Set([...plain.slice(1), spawned]));
    // The dying entity has lost one trait when this runs, and its row has not left yet.
    world.onRemove(V, visit);
    world.onRemove(P, visit);
    spawned.destroy();
    for (const visits of seen.slice(1)) {
      expect(visits).not.toContain(plain[0]);
      expect(visits.length).toBe(alone.length);
    }
    expect(seen).toHaveLength(3);
    expect(alone.length).toBe(79);
    world.destroy();
  });

  it('steps over excluded entities that share a table with the query', () => {
    const P = trait({ x: 0 }, { storage: 'table' });
    const world = createWorld();
    const query = world.query(P);
    const spawned = Array.from({ length: 200 }, (_, x) => world.spawn(P({ x })));
    const hidden = [spawned[0], spawned[77], spawned[199]];
    for (const entity of hidden) entity.add(IsExcluded);
    const expected = new Set(spawned.filter((entity) => !hidden.includes(entity)));
    const walked = new Set<Entity>();
    query.each((p, entity) => {
      expect(p.x).toBe(spawned.indexOf(entity));
      walked.add(entity);
    });
    expect(walked).toEqual(expected);
    const paged = new Set<Entity>();
    for (const {
      entities,
      count,
      start,
      stores: [p],
    } of query.getPages()) {
      for (let i = 0; i < count; i++) {
        expect(p.x[start! + i]).toBe(spawned.indexOf(entities[i] as Entity));
        paged.add(entities[i] as Entity);
      }
    }
    expect(paged).toEqual(expected);
    world.destroy();
  });

  it('walks only the query from a query hook that runs before other queries catch up', () => {
    const A = trait({ x: 0 }, { storage: 'table' });
    const Tag = trait();
    const world = createWorld();
    world.query(A);
    const tagged = world.query(A, Tag);
    const members = Array.from({ length: 100 }, (_, x) => world.spawn(A({ x }), Tag));
    // Holds A without the tag, so it shares the table and never matches the tagged query.
    const stranger = world.spawn(A({ x: -1 }));
    const visited: Entity[] = [];
    world.onExit([A], () => tagged.each((_a, entity) => visited.push(entity)));
    members[10].remove(A);
    expect(visited).not.toContain(stranger);
    expect(visited.length).toBe(100);
    world.destroy();
  });

  it('keeps a write from a hook walk that spawns while an entity is being destroyed', () => {
    const P = trait({ x: 0 }, { storage: 'table' });
    const V = trait({ n: 0 }, { storage: 'table' });
    const world = createWorld();
    const all = world.query(P);
    const entities = Array.from({ length: 10 }, (_, x) => world.spawn(P({ x }), V));
    const last = entities[9];
    let wrote = false;
    world.onRemove(V, () => {
      if (wrote) return;
      all.each((p, entity) => {
        if (entity !== last) return;
        world.spawn(P, V);
        p.x = 123;
        wrote = true;
      });
    });
    entities[2].destroy();
    expect(last.get(P)!.x).toBe(123);
    world.destroy();
  });

  it('handles failed initialization, exclusions, world reset, and independent worlds', () => {
    const P = trait({ x: required<number>() }, { storage: 'table' });
    const Tag = trait({}, { storage: 'table' });
    const a = createWorld(),
      b = createWorld();
    const first = a.spawn(P({ x: 4 }));
    const broken = trait(
      {
        field: () => {
          throw new Error('failed');
        },
      },
      { storage: 'table' }
    );
    expect(() => first.add(broken)).toThrow('failed');
    expect(first.has(broken)).toBe(false);
    const other = b.spawn(P({ x: 7 }), Tag);
    a.add(P({ x: 1 }));
    const hidden = a.spawn(P({ x: 2 }), IsExcluded);
    expect(pageEntities(a.query(P).getPages())).toEqual([first]);
    hidden.remove(IsExcluded);
    expect(new Set(pageEntities(a.query(P).getPages()))).toEqual(new Set([first, hidden]));
    expect(
      a
        .query(P, Not(Tag))
        .sortBy(P, (p) => p.x)
        .toArray()
    ).toEqual([hidden, first]);
    a.reset();
    expect(a.query(P).length).toBe(0);
    expect(other.get(P)).toEqual({ x: 7 });
    a.destroy();
    b.destroy();
  });
});
