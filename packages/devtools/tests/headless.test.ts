// @vitest-environment node
import { createWorld } from '@koota/core';
import { expect, it } from 'vitest';
import { createDevtools, IsDevtoolsSelected } from '../src/frontends/html';

it('runs without a page', () => {
  const world = createWorld();
  const [first, second] = [world.spawn(), world.spawn()];
  const devtools = createDevtools(world);

  first.add(IsDevtoolsSelected);
  second.add(IsDevtoolsSelected);
  expect(first.has(IsDevtoolsSelected)).toBe(false);
  expect(second.has(IsDevtoolsSelected)).toBe(true);

  devtools.unmount();
  expect(second.has(IsDevtoolsSelected)).toBe(false);
});
