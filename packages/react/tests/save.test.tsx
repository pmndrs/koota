// oxlint-disable react/globals -- Test components expose hook values to assertions.
import { createWorld, type Entity, required, trait } from '@koota/core';
import { render } from '@testing-library/react';
import { act, StrictMode, useCallback } from 'react';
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
    const saved = world.save();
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

    await act(async () => world.load(saved));
    expect(entities).toEqual([first]);
    expect(position).toEqual({ x: 1 });

    // The hooks still follow the world after the load.
    await act(async () => world.set(first, Position, { x: 2 }));
    expect(position).toEqual({ x: 2 });
    world.destroy();
  });

  it('keeps the views React mounted and mounts one for an entity that comes back', async () => {
    const Position = trait({ x: 0 });
    const View = trait(required<HTMLElement>());
    const world = createWorld();
    const entities = [1, 2, 3].map((x) => world.spawn(Position({ x })));

    // React owns the trait. It gives the entity its element when that mounts, whether or not a
    // load left the entity holding an empty one, and removes it when the element unmounts.
    function Item({ entity }: { entity: Entity }) {
      const attach = useCallback(
        (element: HTMLElement | null) => {
          if (!element || !world.has(entity)) return;
          world.upsert(entity, View, element);
          return () => {
            if (world.has(entity)) world.remove(entity, View);
          };
        },
        [entity]
      );
      return <div ref={attach} data-entity={entity} />;
    }
    function List() {
      return useQuery(Position).map((entity) => <Item key={entity} entity={entity} />);
    }

    const { container } = await act(async () =>
      render(
        <WorldProvider world={world}>
          <List />
        </WorldProvider>
      )
    );
    const mounted = entities.map((entity) => world.get(entity, View)!);
    expect(mounted.every((element) => container.contains(element))).toBe(true);
    const saved = world.save({ exclude: [View] });

    let later!: Entity;
    await act(async () => {
      world.destroy(entities[1]);
      later = world.spawn(Position);
      world.set(entities[0], Position, { x: 9 });
    });
    expect(container.children.length).toBe(3);

    await act(async () => world.load(saved));

    // The survivors keep the elements they had and the sim state is the saved one.
    expect(world.get(entities[0], Position)).toEqual({ x: 1 });
    expect(world.get(entities[0], View)).toBe(mounted[0]);
    expect(world.get(entities[2], View)).toBe(mounted[2]);
    // The entity that came back has a new element and the one the load removed has none.
    expect(world.has(later)).toBe(false);
    const again = world.get(entities[1], View)!;
    expect(again).not.toBe(mounted[1]);
    expect(container.contains(again)).toBe(true);
    expect(container.children.length).toBe(3);
    expect(world.query(View).length).toBe(3);
    world.destroy();
  });
});
