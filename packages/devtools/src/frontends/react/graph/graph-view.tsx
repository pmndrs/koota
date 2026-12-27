import type { Entity } from '@koota/core';
import { useActions, useQueryFirst, useWorld } from '@koota/react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { graphActions, type LinkDraft, type NodeDraft } from '../../../graph/actions';
import { Node } from '../../../graph/traits';
import { mountGraph } from '../../webgpu/main';
import { onTick } from '../clock';
import { Empty } from '../ui/row';
import styles from './graph-view.module.css';

interface GraphViewProps {
  nodes: NodeDraft[];
  links: LinkDraft[];
  /** Which way the links lead, and how much room there is between the nodes. */
  layout: Parameters<ReturnType<typeof graphActions>['open']>[0];
  /** Bump to fit it into view again, e.g. from a button. */
  fitSignal: number;
  /** Picks a node, with an element that lies over it. */
  onPick: (node: Entity, element: Element) => void;
  /** Tells of the node that is hovered. */
  card?: ReactNode;
  /** Shown while there are no nodes. */
  children: ReactNode;
}

/** A graph to move and to zoom, which has a frontend of its own. */
export function GraphView({
  nodes,
  links,
  layout,
  fitSignal,
  onPick,
  card,
  children,
}: GraphViewProps) {
  const world = useWorld();
  const { open, close, draw, dropGone, fit } = useActions(graphActions);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const [isMissing, setIsMissing] = useState(false);
  const isEmpty = useQueryFirst(Node) === undefined;
  const pick = useRef(onPick);
  useLayoutEffect(() => {
    pick.current = onPick;
  });

  useLayoutEffect(() => {
    open(layout);
    const [canvas, marker] = [canvasRef.current!, markerRef.current!];
    const stop = mountGraph(world, {
      canvas,
      marker,
      onPick: (node) => pick.current(node, marker),
      onFail: () => setIsMissing(true),
    });
    const unfollow = onTick(dropGone);
    return () => {
      unfollow();
      stop();
      close();
    };
    // The layout of a graph stays what it was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world]);

  useLayoutEffect(() => draw(nodes, links), [draw, nodes, links]);
  useEffect(() => {
    if (fitSignal > 0) fit();
  }, [fit, fitSignal]);

  return (
    <div className={styles.view}>
      <canvas ref={canvasRef} className={styles.canvas} aria-label="The graph" />
      <div ref={markerRef} hidden className={styles.marker}>
        {card}
      </div>
      {isMissing ? (
        <div className={styles.note}>
          <Empty>The graph needs WebGPU</Empty>
        </div>
      ) : (
        isEmpty && <div className={styles.note}>{children}</div>
      )}
    </div>
  );
}
