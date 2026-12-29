import { R, Self, system } from '@koota/core';
import { placeLabels } from './labels';
import { layOut } from './layout';
import {
  Emphasis,
  Graph,
  IsDragged,
  IsFitted,
  IsGone,
  IsHovered,
  IsPointed,
  IsQuiet,
  LeadsFrom,
  LeadsTo,
  MovedPlaces,
  NeedsPlaces,
  Node,
  NodeId,
  Place,
  Room,
  Slot,
  View,
} from './traits';

/**
 * Puts each node where the layout or the user has it. One that is unfolded hangs from the same corner
 * and pushes down what it would cover below, which pushes what is below that in turn.
 */
export const settleNodes = system((world) => {
  const graph = world.queryFirst(Graph)!;
  const { gap } = world.get(graph, Graph)!;
  const moved = world.get(graph, MovedPlaces)!;
  const boxes = world.query(Slot, Node).map((node) => {
    const slot = world.get(node, Slot)!;
    const { width, height } = world.get(node, Node)!;
    const { x, y } = moved.get(world.targetFor(node, NodeId)!) ?? slot;
    const [right, top] = [x + slot.width / 2, y - slot.height / 2];
    return { node, left: right - width, right, top, height, foldedBottom: top + slot.height };
  });
  boxes.sort((a, b) => a.top - b.top);

  /** Those that end further down than their slots, by how far. */
  const longer: ((typeof boxes)[number] & { bottom: number })[] = [];
  for (const box of boxes) {
    let { top } = box;
    for (const above of longer) {
      const space = box.top - above.foldedBottom;
      const isBelow = space >= 0 && box.left < above.right && above.left < box.right;
      // Two that were closer before stay as close.
      if (isBelow) top = Math.max(top, above.bottom + Math.min(space, gap));
    }
    if (world.has(box.node, IsDragged)) top = box.top;
    const bottom = top + box.height;
    if (bottom > box.foldedBottom) longer.push({ ...box, bottom });
    world.set(box.node, Place, { x: (box.left + box.right) / 2, y: (top + bottom) / 2 });
  }
});

/** Settles the nodes, and what the links say around them, if any of them are to go elsewhere. */
export const settle = system((world) => {
  if (!world.queryFirst(Graph, NeedsPlaces)) return;
  world.query(NeedsPlaces).remove(NeedsPlaces);
  settleNodes(world);
  placeLabels(world);
});

/** Puts all of the graph in the middle of its room, for as long as nobody has moved it. */
export const fitView = system((world) => {
  world.query(R(Graph, Room), View, IsFitted).each(({ margin }, room, view) => {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    world.query(R(Place, Node)).each(({ x, y }, { width, height }) => {
      left = Math.min(left, x - width / 2 - margin);
      top = Math.min(top, y - height / 2 - margin);
      right = Math.max(right, x + width / 2 + margin);
      bottom = Math.max(bottom, y + height / 2 + margin);
    });
    if (left > right || room.width === 0) return;
    const fit = Math.min((room.width - 16) / (right - left), (room.height - 16) / (bottom - top));
    view.scale = Math.max(0.25, Math.min(fit, 1.2));
    view.shift = 0;
    view.x = (room.width - (left + right) * view.scale) / 2;
    view.y = (room.height - (top + bottom) * view.scale) / 2;
  });
});

/**
 * Dims what has nothing to do with the node that is hovered, or what a search left out while none
 * is. Something that is gone is always dim.
 */
export const dimOthers = system((world) => {
  const hovered = world.queryFirst(IsHovered) ?? world.queryFirst(IsPointed);
  const near = new Set([hovered]);
  const links = world.query(LeadsFrom('*'), LeadsTo('*'));
  links.each((from, to) => {
    if (from === hovered) near.add(to);
    if (to === hovered) near.add(from);
  });

  world.query(Self, Node, Emphasis).each((node, _, emphasis) => {
    const isLit = hovered === undefined ? !world.has(node, IsQuiet) : near.has(node);
    emphasis.value = !isLit ? 0.18 : world.has(node, IsGone) ? 0.3 : 1;
  });
  world.query(Self, LeadsFrom('*'), LeadsTo('*'), Emphasis).each((link, from, to, emphasis) => {
    const isLit =
      hovered === undefined
        ? !world.has(from, IsQuiet) && !world.has(to, IsQuiet)
        : from === hovered || to === hovered;
    emphasis.value = !isLit ? 0.18 : world.has(link, IsGone) ? 0.3 : 1;
  });
});

/** Brings where everything is and how much it stands out in line with the graph, after a change. */
export const arrangeGraph = system((world) => {
  layOut(world);
  settle(world);
  fitView(world);
  dimOthers(world);
});
