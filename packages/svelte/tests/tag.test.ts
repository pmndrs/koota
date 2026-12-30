import { createWorld, trait } from '@koota/core';
import { render } from '@testing-library/svelte';
import { ComponentProps, tick } from 'svelte';
import { beforeEach, describe, expect, it } from 'vitest';
import TagTest from './components/TagTest.svelte';
import { WORLD_KEY } from '../src/world/world-context';

describe('useTag', () => {
  const IsTagged = trait();
  let world = createWorld();

  const renderSubject = (props: ComponentProps<typeof TagTest>) => {
    return render(TagTest, {
      context: new Map([[WORLD_KEY, world]]),
      props,
    });
  };

  beforeEach(() => {
    world = createWorld();
  });

  it('reactively returns a boolean for a trait', async () => {
    const entity = world.spawn(IsTagged);

    const { getByTestId } = renderSubject({
      target: entity,
      tag: IsTagged,
    });

    await tick();
    expect(getByTestId('value').textContent).toBe('true');

    world.remove(entity, IsTagged);
    await tick();
    expect(getByTestId('value').textContent).toBe('false');
  });

  it('works with a world', async () => {
    const IsPaused = trait();

    const { getByTestId } = renderSubject({
      target: world,
      tag: IsPaused,
    });

    world.add(IsPaused);

    await tick();
    expect(getByTestId('value').textContent).toBe('true');

    world.remove(IsPaused);
    await tick();
    expect(getByTestId('value').textContent).toBe('false');
  });
});
