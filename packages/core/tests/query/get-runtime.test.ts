import { afterAll, expect, it, vi } from 'vitest';
import { createChanged, createWorld, Or, trait } from '../../src';

vi.hoisted(() => {
  vi.stubGlobal('__KOOTA_ASSERTS__', false);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

it('checks optional row traits with assertions disabled', () => {
  const world = createWorld();
  const Position = trait({ x: 0 });
  const Link = trait({ to: 0 });
  try {
    const entity = world.spawn(Position({ x: 4 }), Link({ to: 7 }));
    const either = world.query(Or(Position, Link));
    const changed = world.query(Link, createChanged()(Position));
    const links = world
      .query(Position)
      .sortBy(Position, (p) => p.x)
      .select(Link);

    const out = either.get(entity);
    expect(out[1].to).toBe(7);
    out[0].x = -1;
    entity.remove(Link);
    expect(either.has(entity)).toBe(true);
    expect(either.select(Position).get(entity).x).toBe(4);
    expect(() => either.get(entity, out)).toThrow(/TRAIT_PRESENT/);
    expect(out[0].x).toBe(-1);
    expect(() => links.get(entity)).toThrow(/TRAIT_PRESENT/);
    expect(changed.has(entity)).toBe(true);
    expect(() => changed.get(entity)).toThrow(/TRAIT_PRESENT/);
    entity.add(Link({ to: 9 }));
    expect(links.get(entity).to).toBe(9);
  } finally {
    world.destroy();
  }
});
