import type { Entity, World } from '@koota/core';
import { graphActions } from '../../graph/actions';
import { Graph, Revision } from '../../graph/traits';
import { attachPointer } from './pointer';
import { createRenderer } from './renderer';
import { renderFrame, updateGraph } from './schedule';
import { LastRoom, Marker, Renderer, ViewSlide } from './traits';

interface GraphHost {
  canvas: HTMLCanvasElement;
  /** Kept over the node that is hovered, for what is told of it. */
  marker: HTMLElement;
  onPick: (node: Entity, part?: 'more') => void;
  /** The page has no WebGPU, or has lost it. */
  onFail: () => void;
}

/**
 * Draws the graph of a world on a canvas until it is stopped. A frame is only drawn when the graph
 * has changed or something in it still moves.
 */
export function mountGraph(world: World, { canvas, marker, onPick, onFail }: GraphHost): () => void {
  let isMounted = true;
  let stop = () => {};

  const start = async () => {
    const renderer = await createRenderer(canvas).catch(() => null);
    const graph = world.queryFirst(Graph);
    if (!isMounted || graph === undefined) return renderer?.device.destroy();
    if (renderer === null) return onFail();
    world.add(graph, Renderer(renderer), Marker(marker), ViewSlide, LastRoom);

    let frameId = 0;
    let density = 0;
    const update = () => {
      updateGraph(world, performance.now(), density);
      frameId ||= requestAnimationFrame(draw);
    };
    const draw = (now: number) => {
      frameId = 0;
      // The panel can show at another scale, and the page on another screen.
      const scale = canvas.getBoundingClientRect().width / canvas.offsetWidth || 1;
      if (density !== scale * devicePixelRatio) {
        density = scale * devicePixelRatio;
        update();
      }
      renderFrame(world, now, density);
      if (now < renderer.movesUntil) frameId ||= requestAnimationFrame(draw);
    };
    frameId = requestAnimationFrame(draw);
    // At once, so that the devtools' clock counts it as part of what they take.
    const unfollow = world.onChange(graph, Revision, () => {
      if (density > 0) update();
    });
    const observer = new ResizeObserver(() => {
      graphActions(world).resize(canvas.clientWidth, canvas.clientHeight);
    });
    observer.observe(canvas);
    const detach = attachPointer(world, canvas, onPick);

    stop = () => {
      cancelAnimationFrame(frameId);
      unfollow();
      observer.disconnect();
      detach();
      // The page that the canvas is on may still slide out, with the last frame on it.
      setTimeout(() => renderer.device.destroy(), 1000);
    };
    void renderer.device.lost.then(({ reason }) => {
      if (reason === 'destroyed' || !isMounted) return;
      stop();
      onFail();
    });
  };
  void start();

  return () => {
    isMounted = false;
    stop();
  };
}
