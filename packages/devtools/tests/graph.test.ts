import { trait } from '@koota/core';
import { describe, expect, it } from 'vitest';
import { graphActions } from '../src/graph/actions';
import { layOut } from '../src/graph/layout';
import { settle } from '../src/graph/systems';
import { Node, NodeId, Place } from '../src/graph/traits';
import { createWorld } from '../src/world';

const IsCard = trait();

/** A graph of cards in one column, of 100 by 40 with 10 in between, by how high the unfolded ones are. */
function createColumn() {
  const world = createWorld([]);
  const { open, draw } = graphActions(world);
  open({ leads: 'right', gap: 10, rankGap: 200 }, new Map());

  const show = (heights: Record<string, number> = {}) => {
    const nodes = ['root', 'a', 'b', 'c'].map((id) => {
      const folded = { width: 100, height: 40 };
      return {
        id,
        ...folded,
        height: heights[id] ?? 40,
        folded,
        about: [IsCard, undefined] as const,
      };
    });
    const links = ['a', 'b', 'c'].map((to) => ({ id: to, from: 'root', to }));
    draw(nodes, links);
    settleAll();
  };
  const settleAll = () => {
    layOut(world);
    settle(world);
  };
  const find = (id: string) => world.lookup(NodeId(id))!;
  const getTops = () =>
    ['root', 'a', 'b', 'c'].map(
      (id) => world.get(find(id), Place)!.y - world.get(find(id), Node)!.height / 2
    );
  return { ...graphActions(world), show, settleAll, find, getTops };
}

describe('Graph', () => {
  it('pushes only what an unfolded node would cover', () => {
    const { show, getTops } = createColumn();
    show();
    expect(getTops()).toEqual([50, 0, 50, 100]);

    // The last one of the column has nothing below, and neither has the one in front.
    show({ c: 90, root: 200 });
    expect(getTops()).toEqual([50, 0, 50, 100]);

    // What is pushed pushes the next one, and all of them go back.
    show({ a: 70 });
    expect(getTops()).toEqual([50, 0, 80, 130]);
    show();
    expect(getTops()).toEqual([50, 0, 50, 100]);
  });

  it('leaves out of the way what the user has moved', () => {
    const { show, settleAll, find, getTops, moveNode, dropNode, resetNodes } = createColumn();
    show();
    moveNode(find('b'), { x: 600, y: 70 });
    dropNode();
    settleAll();
    // The last one has room to spare before it.
    show({ a: 90 });
    expect(getTops()).toEqual([50, 0, 50, 100]);

    resetNodes();
    settleAll();
    expect(getTops()).toEqual([50, 0, 100, 150]);
  });
});
