import type { Entity, World } from '@koota/core';
import { graphActions } from '../../graph/actions';
import { Node } from '../../graph/traits';
import { getPlace, getView } from './motion';
import { Card, Circle, Slide } from './traits';

/** The node at a place on the canvas. */
function findNode(world: World, left: number, top: number): Entity | undefined {
  const now = performance.now();
  const view = getView(world, now);
  const [x, y] = [(left - view.x) / view.scale, (top - view.y) / view.scale];
  // A node that has only just come is not drawn yet.
  const nodes = world.query(Node, Slide).toArray();
  return nodes.find((node) => {
    const place = getPlace(world, node, now);
    const [dx, dy] = [Math.abs(x - place.x), Math.abs(y - place.y)];
    if (world.has(node, Circle)) return Math.hypot(dx, dy) <= world.get(node, Circle)!.radius;
    const { width, height } = world.get(node, Node)!;
    return dx <= width / 2 && dy <= height / 2;
  });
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
 * Moves the graph with a drag or two fingers, and zooms it with a pinch or the wheel of a mouse.
 * Any wheel zooms it with the control or command key. What a drag ends on is not picked.
 */
export function attachPointer(
  world: World,
  canvas: HTMLCanvasElement,
  onPick: (node: Entity) => void
): () => void {
  const { hover, moveView } = graphActions(world);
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
    const node = findNode(world, x, y);
    hover(node);
    canvas.style.cursor = node ? 'pointer' : '';
    const title = (node && world.get(node, Card)?.title) ?? '';
    if (canvas.title !== title) canvas.title = title;
    return node;
  };

  let drag: { x: number; y: number; view: ReturnType<typeof getView>; hasMoved: boolean } | null =
    null;
  listen('pointerdown', (event: PointerEvent) => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { ...locate(event), view: getView(world, performance.now()), hasMoved: false };
  });
  listen('pointermove', (event: PointerEvent) => {
    if (!drag) return void point(event);
    const { x, y } = locate(event);
    const [dx, dy] = [x - drag.x, y - drag.y];
    if (!drag.hasMoved && Math.hypot(dx, dy) < 3) return;
    drag.hasMoved = true;
    canvas.style.cursor = 'grabbing';
    moveView({ x: drag.view.x + dx, y: drag.view.y + dy, scale: drag.view.scale });
  });
  listen('pointerup', (event: PointerEvent) => {
    const isClick = drag !== null && !drag.hasMoved;
    drag = null;
    const node = point(event);
    if (isClick && node) onPick(node);
  });
  listen('pointercancel', () => {
    drag = null;
  });
  listen('pointerleave', () => {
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

  return () => controller.abort();
}
