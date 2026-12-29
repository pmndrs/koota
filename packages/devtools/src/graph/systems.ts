import { R, Self, system } from '@koota/core';
import {
  Emphasis,
  Extent,
  IsFitted,
  IsGone,
  IsHovered,
  IsPointed,
  IsQuiet,
  LeadsFrom,
  LeadsTo,
  Node,
  Room,
  View,
} from './traits';

/** Puts all of the graph in the middle of its room, for as long as nobody has moved it. */
export const fitView = system((world) => {
  world.query(R(Extent, Room), View, IsFitted).each((extent, room, view) => {
    if (extent.width === 0 || room.width === 0) return;
    const fit = Math.min((room.width - 16) / extent.width, (room.height - 16) / extent.height);
    view.scale = Math.max(0.25, Math.min(fit, 1.2));
    view.shift = 0;
    view.x = (room.width - extent.width * view.scale) / 2;
    view.y = (room.height - extent.height * view.scale) / 2;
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
