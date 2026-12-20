// oxlint-disable react/globals -- Test components expose hook values to assertions.
import { createWorld, type Entity, loadWorld, saveWorld, trait } from '@koota/core';
import { render } from '@testing-library/react';
import { act, StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { useQuery, useTrait, WorldProvider } from '../src';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('a loaded world', () => {
  it('is read again by mounted hooks', async () => {
    const Position = trait({ x: 0 });
    const world = createWorld();
    const first = world.spawn(Position({ x: 1 }));
    const saved = saveWorld(world, { Position });
    let entities: Entity[] = null!;
    let position: { x: number } | undefined;

    function Test() {
      entities = useQuery(Position);
      position = useTrait(first, Position);
      return null;
    }

    await act(async () => {
      render(
        <StrictMode>
          <WorldProvider world={world}>
            <Test />
          </WorldProvider>
        </StrictMode>
      );
    });
    await act(async () => {
      world.spawn(Position);
      world.set(first, Position, { x: 5 });
    });
    expect(entities.length).toBe(2);
    expect(position).toEqual({ x: 5 });

    await act(async () => loadWorld(world, saved, { Position }));
    expect(entities).toEqual([first]);
    expect(position).toEqual({ x: 1 });

    // The hooks still follow the world after the load.
    await act(async () => world.set(first, Position, { x: 2 }));
    expect(position).toEqual({ x: 2 });
    world.destroy();
  });
});
