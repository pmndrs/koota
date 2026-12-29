import type { Entity } from '@koota/core';
import { graphActions, type LinkDraft, type NodeDraft } from '../../../graph/actions';
import { Node } from '../../../graph/traits';
import { mountGraph } from '../../webgpu/main';
import { onTick } from '../clock';
import { getDevtools } from '../panel';
import { h } from '../ui/element';
import { createKeptState } from '../ui/kept-state';
import { act, createState, onShown } from '../ui/refresh';
import { Empty } from '../ui/row';
import { bind, type Child, onLeave, when } from '../ui/view';
import styles from './graph-view.module.css';

/** What to draw. */
export interface GraphDraft {
  nodes: NodeDraft[];
  links: LinkDraft[];
}

interface GraphViewProps {
  draft: () => GraphDraft;
  /** Which way the links lead, and how much room there is between the nodes. */
  layout: Parameters<ReturnType<typeof graphActions>['open']>[0];
  /** Picks a node, with an element that lies over it. */
  onPick: (node: Entity, element: Element, part?: 'more') => void;
  /** Tells of the node that is hovered. */
  card?: Child;
}

/** A graph to move and to zoom, which has a frontend of its own. */
export function GraphView(props: GraphViewProps, empty: () => Child): HTMLElement {
  const { draft, layout, onPick, card } = props;
  const world = getDevtools();
  const { open, close, draw, dropGone } = graphActions(world);
  const isMissing = createState(false);

  open(layout, createKeptState('moved nodes', new Map<string, { x: number; y: number }>())());
  onLeave(close);
  bind(draft, ({ nodes, links }) => draw(nodes, links));
  onLeave(onTick(dropGone));

  const canvas = h('canvas', { class: styles.canvas, 'aria-label': 'The graph' });
  const marker = h('div', { hidden: true, class: styles.marker }, card);
  let stop = () => {};
  onShown(() => {
    stop = mountGraph(world, {
      canvas,
      marker,
      onPick: (node, part) => act(() => onPick(node, marker, part)),
      onFail: () => isMissing.set(true),
    });
  });
  onLeave(() => stop());

  return h(
    'div',
    { class: styles.view },
    canvas,
    marker,
    when(
      () => isMissing() || world.queryFirst(Node) === undefined,
      () =>
        h(
          'div',
          { class: styles.note },
          when(isMissing, () => Empty('The graph needs WebGPU'), empty)
        )
    )
  );
}
