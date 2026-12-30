import type { Entity, World } from '@koota/core';
import { graphActions } from '../../graph/actions';
import { Graph, IsFitted, IsHovered, IsPreviewed, Node } from '../../graph/traits';
import { cardBox } from './cards';
import { isOnCircle } from './circles';
import { getPlace, getView } from './motion';
import { Card, Circle, HoldHeader, Slide } from './traits';

/** What place of the graph is at a place on the canvas. */
function toGraph(world: World, left: number, top: number) {
  const { x, y, scale } = getView(world, performance.now());
  return { x: (left - x) / scale, y: (top - y) / scale };
}

/** The node at a place on the canvas. */
function findNode(world: World, left: number, top: number) {
  const now = performance.now();
  const { x, y } = toGraph(world, left, top);
  // A node that has only just come is not drawn yet. One drawn later lies over those before it.
  const nodes = world.query(Node, Slide).toArray().reverse();
  // A preview can cover another card.
  const previewed = world.queryFirst(IsPreviewed, Card);
  if (previewed !== undefined) {
    const index = nodes.indexOf(previewed);
    if (index > 0) [nodes[0], nodes[index]] = [previewed, nodes[0]];
  }
  for (const node of nodes) {
    const place = getPlace(world, node, now);
    const [dx, dy] = [x - place.x, y - place.y];
    if (world.has(node, Circle)) {
      if (isOnCircle(world, node, dx, dy)) return { node };
      continue;
    }
    const box = cardBox(world, node);
    const right = box.left + box.width;
    if (dx < box.left || dx > right || dy < box.top || dy > box.top + box.height) continue;
    const more = world.get(node, Card)?.more;
    if (more) {
      // Include the padding so the whole corner responds.
      const target = more.size + 2 * more.inset;
      if (right - dx <= target && dy - box.top < target) {
        const corner = { right: place.x + right, top: place.y + box.top };
        return { node, part: 'more' as const, corner };
      }
    }
    return { node };
  }
}

/**
 * Whether a wheel is that of a mouse, which a browser does not say. Firefox counts its lines. In
 * Chromium a notch is always 120 of `wheelDelta`, no matter how far it scrolls, and a trackpad has 3
 * for each pixel. Safari has 3 for both, so there it is never a mouse.
 */
function isMouseWheel(event: WheelEvent & { wheelDeltaY?: number }): boolean {
  // Firefox gives lines only to those who ask for the mode first.
  const { deltaMode, deltaX, deltaY, wheelDeltaY = 0 } = event;
  if (deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return true;
  return deltaX === 0 && wheelDeltaY % 120 === 0 && Math.abs(wheelDeltaY + deltaY * 3) >= 1;
}

/**
 * Moves a node with a drag, or all of the graph when there is none below. Two fingers move the graph
 * too, and a pinch or the wheel of a mouse zooms it. Any wheel zooms it with the control or command
 * key. What a drag ends on is not picked.
 */
export function attachPointer(
  world: World,
  canvas: HTMLCanvasElement,
  onPick: (node: Entity, part?: 'more') => void
): () => void {
  const { hover, preview, moveView, moveNode, dropNode } = graphActions(world);
  const controller = new AbortController();
  const listen = <T extends Event>(type: string, listener: (event: T) => void) =>
    canvas.addEventListener(type, listener as EventListener, {
      passive: false,
      signal: controller.signal,
    });

  /** Where the mouse is, in the pixels of the panel, which can show at another scale. */
  const locate = ({ clientX, clientY }: Pick<MouseEvent, 'clientX' | 'clientY'>) => {
    const { left, top, width } = canvas.getBoundingClientRect();
    const scale = width / canvas.offsetWidth || 1;
    return { x: (clientX - left) / scale, y: (clientY - top) / scale, scale };
  };
  const point = (event: MouseEvent) => {
    const { x, y } = locate(event);
    const hit = findNode(world, x, y);
    const node = hit?.node;
    // Keep an existing preview open on the way to its button.
    if (hit?.part === 'more') hover(world.has(hit.node, IsHovered) ? hit.node : undefined, hit.node);
    else hover(node);
    canvas.style.cursor = node ? 'pointer' : '';
    const card = node && world.get(node, Card);
    const title = (hit?.part === 'more' ? card?.moreTitle : card?.title) ?? '';
    if (canvas.title !== title) canvas.title = title;
    return hit;
  };

  let rest: ReturnType<typeof setTimeout> | undefined;
  /** Opens a card once the mouse has rested on it. One that is on its way to a drag stays shut. */
  const awaitRest = (event: MouseEvent) => {
    clearTimeout(rest);
    const hit = point(event);
    if (!hit || hit.part === 'more') return;
    rest = setTimeout(() => {
      // The graph can have moved under the mouse.
      const { x, y } = locate(event);
      if (findNode(world, x, y)?.node === hit.node) preview();
    }, 300);
  };

  interface Drag {
    x: number;
    y: number;
    view: ReturnType<typeof getView>;
    /** The node that is moved, by how far from its middle it was taken. */
    held?: { node: Entity; dx: number; dy: number };
    hasMoved: boolean;
  }

  let drag: Drag | null = null;
  const hold = (node: Entity, { x, y }: { x: number; y: number }) => {
    const place = getPlace(world, node, performance.now());
    const at = toGraph(world, x, y);
    const { width, height } = world.get(node, Node)!;
    // A card shrinks once it is dragged, and stays below the pointer.
    const limit = (value: number, most: number) => Math.max(-most, Math.min(value, most));
    return { node, dx: limit(at.x - place.x, width / 2), dy: limit(at.y - place.y, height / 2) };
  };
  listen('pointerdown', (event: PointerEvent) => {
    clearTimeout(rest);
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    const at = locate(event);
    const node = findNode(world, at.x, at.y)?.node;
    const view = getView(world, performance.now());
    drag = { ...at, view, held: node && hold(node, at), hasMoved: false };
  });
  listen('pointermove', (event: PointerEvent) => {
    if (!drag) return awaitRest(event);
    const { x, y } = locate(event);
    const [dx, dy] = [x - drag.x, y - drag.y];
    if (!drag.hasMoved && Math.hypot(dx, dy) < 3) return;
    if (!drag.hasMoved) hover();
    drag.hasMoved = true;
    canvas.style.cursor = 'grabbing';
    if (drag.held) {
      const at = toGraph(world, x, y);
      return moveNode(drag.held.node, { x: at.x - drag.held.dx, y: at.y - drag.held.dy });
    }
    moveView({ x: drag.view.x + dx, y: drag.view.y + dy, scale: drag.view.scale });
  });
  const endDrag = () => {
    if (drag?.held && drag.hasMoved) dropNode();
    drag = null;
  };
  listen('pointerup', (event: PointerEvent) => {
    const isClick = drag !== null && !drag.hasMoved;
    endDrag();
    const hit = point(event);
    if (!isClick || !hit) return;
    if (hit.part === 'more') {
      hover(undefined, hit.node);
      world.query(Graph).remove(IsFitted);
      world.add(hit.node, HoldHeader(hit.corner));
    }
    onPick(hit.node, hit.part);
    if (hit.part === 'more') point(event);
  });
  listen('pointercancel', () => {
    endDrag();
    hover();
  });
  listen('pointerleave', () => {
    clearTimeout(rest);
    if (!drag) hover();
  });

  const zoom = (to: number, event: Pick<MouseEvent, 'clientX' | 'clientY'>) => {
    const { x, y } = locate(event);
    const view = getView(world, performance.now());
    const scale = Math.max(0.25, Math.min(to, 4));
    const k = scale / view.scale;
    moveView({ x: x - (x - view.x) * k, y: y - (y - view.y) * k, scale });
  };

  let lastMouseWheel = -Infinity;
  // Two fingers on a trackpad are a wheel in both directions. A pinch is a wheel with the control
  // key, except in Safari, which has events of its own for it.
  listen('wheel', (event: WheelEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const now = performance.now();
    const { x, y, scale } = getView(world, now);
    if (event.ctrlKey || event.metaKey) {
      // One notch of a mouse is many times what a pinch sends at once.
      const delta = Math.max(-25, Math.min(event.deltaY, 25));
      return zoom(scale * Math.exp(-delta * 0.01), event);
    }
    if (isMouseWheel(event)) lastMouseWheel = now;
    // While it turns, a notch of a mouse can look like that of a trackpad.
    if (event.deltaX === 0 && now - lastMouseWheel < 300) {
      return zoom(scale * Math.exp(-Math.sign(event.deltaY) * 0.15), event);
    }
    const { scale: panelScale } = locate(event);
    moveView({ x: x - event.deltaX / panelScale, y: y - event.deltaY / panelScale, scale });
  });

  let startScale = 1;
  listen('gesturestart', (event: Event) => {
    event.preventDefault();
    startScale = getView(world, performance.now()).scale;
  });
  listen('gesturechange', (event: MouseEvent & { scale: number }) => {
    event.preventDefault();
    zoom(startScale * event.scale, event);
  });

  return () => {
    clearTimeout(rest);
    controller.abort();
  };
}
