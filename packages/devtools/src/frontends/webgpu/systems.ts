import { type Entity, Not, R, Self, system } from '@koota/core';
import {
  Emphasis,
  Graph,
  IsDragged,
  IsFitted,
  IsHovered,
  IsPointed,
  Link,
  Node,
  Place,
  Room,
  View,
} from '../../graph/traits';
import { readCircle } from './circles';
import { getPlace, getView, slideTime } from './motion';
import { Circle, HoldHeader, LastRoom, Marker, Renderer, Slide, Timing, ViewSlide } from './traits';

/**
 * Sends the nodes to their places from where they show now. A new one is there at once, and so is
 * one that is dragged.
 */
export const slideNodes = system((world, now: number) => {
  for (const node of world.query(Place, Not(Timing)).toArray()) {
    const { x, y } = world.get(node, Place)!;
    world.add(node, Slide({ path: [x, y, x, y] }), Timing);
  }
  world.query(Link, Not(Timing)).add(Timing);

  // The preview of a card at the edge is shifted into sight. Pan by as much once it
  // unfolds, so that its corner stays under the pointer. Other nodes start their
  // slides in the same place on screen, relative to the new view.
  const held = world.queryFirst(HoldHeader);
  let dx = 0;
  let dy = 0;
  if (held !== undefined) {
    const { right, top } = world.get(held, HoldHeader)!;
    const { width, height } = world.get(held, Node)!;
    const { x, y } = world.get(held, Place)!;
    dx = x + width / 2 - right;
    dy = y - height / 2 - top;
    world.remove(held, HoldHeader);

    const graph = world.queryFirst(Graph)!;
    const view = getView(world, now);
    world.set(graph, View, {
      x: view.x - dx * view.scale,
      y: view.y - dy * view.scale,
      scale: view.scale,
    });
  }

  const renderer = world.get(world.queryFirst(Renderer)!, Renderer)!;
  world.query(Self, R(Place), Slide, Timing).each((node, { x, y }, { path }, { value }) => {
    if (node === held || world.has(node, IsDragged)) return path.write([x, y, x, y]);
    if (!dx && !dy && path.$2 === Math.fround(x) && path.$3 === Math.fround(y)) return;
    const from = getPlace(world, node, now);
    path.write([from.x + dx, from.y + dy, x, y]);
    value.$0 = now;
    renderer.movesUntil = now + slideTime();
  });
  world.query(R(Emphasis), Timing).each((emphasis, { value: timing }) => {
    if (timing.$2 === Math.fround(emphasis.value)) return;
    timing.$1 += (timing.$2 - timing.$1) * Math.min(1, (now - timing.$3) / 150);
    timing.$2 = emphasis.value;
    timing.$3 = now;
    renderer.movesUntil = Math.max(renderer.movesUntil, now + 150);
  });
});

/**
 * Slides the view when the graph is another one. It is there at once when it is moved by hand or
 * keeps up with the panel.
 */
export const slideView = system((world, now: number) => {
  const shown = getView(world, now);
  world
    .query(Self, R(View, Room), ViewSlide, LastRoom, Renderer)
    .each((graph, { x, y, scale }, room, slide, lastRoom, renderer) => {
      const { to } = slide;
      if (to.$0 === x && to.$1 === y && to.$2 === scale) return;
      const isSameRoom = room.width === lastRoom.width && room.height === lastRoom.height;
      const slides = world.has(graph, IsFitted) && isSameRoom && slide.start > 0;
      slide.from.write(slides ? [shown.x, shown.y, shown.scale] : [x, y, scale]);
      to.write([x, y, scale]);
      slide.start = now;
      Object.assign(lastRoom, { width: room.width, height: room.height });
      if (slides) renderer.movesUntil = now + slideTime();
    });
});

/** Makes the canvas as fine as the screen, and the letters as large as they show. */
export const fitCanvas = system((world, density: number) => {
  world.query(R(Room, View, Renderer)).each((room, view, { canvas, atlas }) => {
    const [width, height] = [room.width, room.height].map((size) => Math.round(size * density) || 1);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    atlas.setScale(view.scale * density);
  });
});

export const clearInstances = system((world) => {
  world.query(R(Renderer)).each((renderer) => renderer.clear());
});

/** Sends what has changed to the shader. The columns are in its layout already. */
export const sendInstances = system((world) => {
  const renderer = world.get(world.queryFirst(Renderer)!, Renderer)!;
  const nodes = world.query(R(Slide, Timing), Node);
  for (const { table, offset } of nodes.tables()) {
    const [slide, timing] = table.columns;
    const place = { start: 4 * offset, total: 4 * nodes.length };
    renderer.write('slides', slide.path, 4 * table.count, place);
    renderer.write('nodeTimes', timing.value, 4 * table.count, place);
  }
  const links = world.query(R(Timing), Link);
  for (const { table, offset } of links.tables()) {
    const [timing] = table.columns;
    const place = { start: 4 * offset, total: 4 * links.length };
    renderer.write('linkTimes', timing.value, 4 * table.count, place);
  }
  renderer.send();
});

/** Draws the graph as it is now. */
export const drawFrame = system((world, now: number, density: number) => {
  const { x, y, scale } = getView(world, now);
  world.query(R(Graph, Room, Renderer)).each(({ leads }, { width, height }, renderer) => {
    if (width === 0) return;
    const leadsDown = Number(leads === 'down');
    const { scale: texels } = renderer.atlas;
    renderer.draw([x, y, scale, density, width, height, now, slideTime(), leadsDown, texels]);
  });
});

/** Puts the marker on the node that is hovered. */
export const placeMarker = system((world, now: number) => {
  const view = getView(world, now);
  const node: Entity | undefined = world.queryFirst(IsHovered) ?? world.queryFirst(IsPointed);
  world.query(Marker, R(Room)).each((marker, room) => {
    if (!marker) return;
    if (node === undefined || !world.has(node, Circle)) return void (marker.hidden = true);
    const { x, y } = getPlace(world, node, now);
    const { middle, radius } = readCircle(world, node);
    const top = view.y + (y + middle) * view.scale;
    marker.hidden = false;
    marker.dataset.above = String(top > room.height / 2);
    marker.style.setProperty('--x', `${view.x + x * view.scale}px`);
    marker.style.setProperty('--y', `${top}px`);
    marker.style.setProperty('--size', `${2 * radius * view.scale}px`);
  });
});
