import { identifier, relation, trait } from '@koota/core';

/** The graph on the panel, which has one at a time: where its links lead and how much room it leaves. */
export const Graph = trait({
  leads: 'down' as 'down' | 'right',
  /** Between the nodes that are side by side. */
  gap: 12,
  /** Between a node and those that it leads to. */
  rankGap: 40,
  margin: 0,
});
/** Where the user has moved the slots of nodes to, by id. Some may not be in the graph now. */
export const MovedPlaces = trait(() => new Map<string, { x: number; y: number }>());
/** How large the element is that it is drawn on. */
export const Room = trait({ width: 0, height: 0 });
/** Where the graph is in its room, and how large. */
export const View = trait({
  x: 0,
  y: 0,
  scale: 1,
  /** How far the details pane pushed the graph to the left. */
  shift: 0,
});
/** The view keeps all of the graph in the room, until the user moves it. */
export const IsFitted = trait();
/** Nodes or links came or went since the graph was laid out. */
export const NeedsLayout = trait();
/** Nodes are to go to other places, by a new layout, by the user or since one of them unfolds. */
export const NeedsPlaces = trait();
/** Moves whenever what the graph shows has changed. */
export const Revision = trait({ value: 0 });

export const InGraph = relation({ exclusive: true, autoDestroy: 'orphan' });

export const NodeId = identifier<string>();
/** A node, by the room it takes and by its place among the others while nothing else decides it. */
export const Node = trait({
  width: 0,
  height: 0,
  /** How much of the height is for what is written below it. */
  foot: 0,
  order: 0,
});
/** The room that the layout has for a node, by its middle. It is that of a node that is folded. */
export const Slot = trait({ x: 0, y: 0, width: 0, height: 0 });
/** The middle of a node. */
export const Place = trait({ x: 0, y: 0 });
/** The nodes that links join have the same one. */
export const Part = trait({ value: 0 });
/** How many links lead to a node from the start of its part. */
export const Rank = trait({ value: 0 });

export const LinkId = identifier<string>();
/** A link, by how far it bends to the side and how far from the middle of its last node it ends. */
export const Link = trait({ bend: 0, end: 0 });
export const LeadsFrom = relation({ exclusive: true, autoDestroy: 'orphan' });
export const LeadsTo = relation({ exclusive: true, autoDestroy: 'orphan' });
/** What a link says, how many it stands for, and how far along it that is written. */
export const Label = trait({ text: '', count: 0, along: 0.2 });

/** How much a node or a link stands out from the others, from 0 to 1. */
export const Emphasis = trait({ value: 1 });

// These come and go all the time, and the nodes stay in one table.

/** It stays for a moment once it is gone. */
export const Lingers = trait().setStorage('sparse');
/** It is gone, and keeps its place until then. */
export const IsGone = trait({ until: 0 }).setStorage('sparse');
/** The user is moving it. */
export const IsDragged = trait().setStorage('sparse');
/** The mouse is on it. */
export const IsHovered = trait().setStorage('sparse');
/** The mouse has rested on it, so it shows all there is of it. */
export const IsPreviewed = trait().setStorage('sparse');
/** The pointer is over the node's button, which can be reached without opening its preview. */
export const HasHoveredButton = trait().setStorage('sparse');
/** Something outside of the graph points at it, while the mouse is on no node. */
export const IsPointed = trait().setStorage('sparse');
/** Its page is beside the graph. */
export const IsPicked = trait().setStorage('sparse');
/** A search left it out. */
export const IsQuiet = trait().setStorage('sparse');
