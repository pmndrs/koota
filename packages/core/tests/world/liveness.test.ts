import { afterAll, expect, it, vi } from 'vitest';
import { createWorld, trait } from '../../src';

vi.hoisted(() => {
  vi.stubGlobal('__KOOTA_ASSERTS__', false);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

it('checks the world and generation of an entity with assertions off', () => {
  const world = createWorld();
  const other = createWorld();
  const Active = trait();
  const entity = world.spawn(Active);
  expect(world.has(entity)).toBe(true);
  expect(other.has(entity)).toBe(false);

  entity.destroy();
  const next = world.spawn();
  expect(next.id()).toBe(entity.id());
  expect(world.has(entity)).toBe(false);
  expect(world.has(next)).toBe(true);
  expect(world.has(next, Active)).toBe(false);
  world.destroy();
  other.destroy();
});
