import { createActions, type Entity, type Trait } from '@koota/core';
import {
  Emphasis,
  Graph,
  HasHoveredButton,
  InGraph,
  IsDragged,
  IsFitted,
  IsGone,
  IsHovered,
  IsPicked,
  IsPointed,
  IsPreviewed,
  IsQuiet,
  Label,
  LeadsFrom,
  LeadsTo,
  Lingers,
  Link,
  LinkId,
  MovedPlaces,
  NeedsLayout,
  NeedsPlaces,
  Node,
  NodeId,
  Part,
  Place,
  Rank,
  Revision,
  Room,
  Slot,
  View,
} from './traits';

/** A node as the graph should have it. */
export interface NodeDraft {
  id: string;
  width: number;
  height: number;
  /** How much of the height is for what is written below it. */
  foot?: number;
  /** How large it is while folded, if it can unfold. */
  folded?: { width: number; height: number };
  /** What it stands for, as a trait with its value. */
  about: readonly [Trait, any];
  /** For what comes and goes all the time, so that the graph holds still. */
  lingers?: boolean;
  isPointed?: boolean;
  isPicked?: boolean;
  isQuiet?: boolean;
}

export interface LinkDraft {
  id: string;
  from: string;
  to: string;
  label?: string;
  count?: number;
  end?: number;
}

export const graphActions = createActions((world) => {
  const change = () => {
    const graph = world.queryFirst(Graph);
    if (graph) world.set(graph, Revision, ({ value }) => ({ value: value + 1 }));
  };
  const mark = (entity: Entity, tag: Trait, isOn = false) => {
    if (isOn) world.add(entity, tag as typeof IsQuiet);
    else world.remove(entity, tag);
  };

  /** Takes what is no longer there out of the graph, at once or after a while. */
  const drop = (entities: readonly Entity[], kept: Set<Entity>): boolean => {
    let isLess = false;
    for (const entity of entities) {
      if (kept.has(entity)) continue;
      if (world.has(entity, Lingers)) {
        if (!world.has(entity, IsGone))
          world.add(entity, IsGone({ until: performance.now() + 2500 }));
      } else {
        world.destroy(entity);
        isLess = true;
      }
    }
    return isLess;
  };

  /** Drops what was to linger until then. */
  const dropOver = (now: number): boolean => {
    const gone = world.query(IsGone).toArray();
    const over = gone.filter((entity) => world.get(entity, IsGone)!.until < now);
    // A link goes with either of its nodes.
    for (const entity of over) if (world.has(entity)) world.destroy(entity);
    return over.length > 0;
  };

  return {
    /** Starts an empty graph. The user can have moved some of its nodes before. */
    open: (
      options: Partial<{ leads: 'down' | 'right'; gap: number; rankGap: number; margin: number }>,
      moved: Map<string, { x: number; y: number }>
    ) => world.spawn(Graph(options), MovedPlaces(moved), Room, View, IsFitted, Revision),
    close: () => world.query(Graph).destroyAll(),

    /** Brings the graph to these nodes and links. Those it has already stay where they are. */
    draw: (nodes: readonly NodeDraft[], links: readonly LinkDraft[]) => {
      const graph = world.queryFirst(Graph);
      if (graph === undefined) return;
      const kept = new Set<Entity>();
      let isOther = false;
      let isResized = false;

      nodes.forEach(({ id, width, height, about: [trait, value], ...draft }, order) => {
        let node = world.lookup(NodeId(id));
        if (node === undefined) {
          node = world.spawn(NodeId(id), Node, Slot, Place, Part, Rank, Emphasis, InGraph(graph));
          isOther = true;
        }
        const last = world.get(node, Node)!;
        if (last.width !== width || last.height !== height) isResized = true;
        world.set(node, Node, { width, height, foot: draft.foot ?? 0, order });
        const slot = world.get(node, Slot)!;
        const folded = draft.folded ?? { width, height };
        if (slot.width !== folded.width || slot.height !== folded.height) isOther = true;
        world.set(node, Slot, { width: folded.width, height: folded.height });
        world.upsert(node, trait, value);
        world.remove(node, IsGone);
        mark(node, Lingers, draft.lingers);
        mark(node, IsPointed, draft.isPointed);
        mark(node, IsPicked, draft.isPicked);
        mark(node, IsQuiet, draft.isQuiet);
        kept.add(node);
      });

      for (const { id, from, to, label: text = '', count = 0, end = 0 } of links) {
        let link = world.lookup(LinkId(id));
        if (link === undefined) {
          const ends = [LeadsFrom(world.lookup(NodeId(from))!), LeadsTo(world.lookup(NodeId(to))!)];
          link = world.spawn(LinkId(id), Link, Label, Emphasis, ...ends);
          if (text) world.add(link, Lingers);
          isOther = true;
        }
        world.set(link, Link, { end });
        world.set(link, Label, { text, count });
        world.remove(link, IsGone);
        kept.add(link);
      }

      const isLess = [
        drop(world.query(Link).toArray(), kept),
        drop(world.query(Node).toArray(), kept),
        dropOver(performance.now()),
      ].includes(true);
      if (isOther || isLess) world.add(graph, NeedsLayout);
      if (isResized) world.add(graph, NeedsPlaces);
      change();
    },

    /** Drops what has lingered, unless the graph is drawn again soon and does so itself. */
    dropGone: () => {
      if (!dropOver(performance.now() - 1000)) return;
      world.query(Graph).add(NeedsLayout);
      change();
    },

    /** A button can light up independently of the node's hover preview. */
    hover: (node?: Entity, button?: Entity) => {
      const previous = world.queryFirst(IsHovered);
      const previousButton = world.queryFirst(HasHoveredButton);
      if (previous === node && previousButton === button) return;
      if (previous !== node) {
        if (previous !== undefined) world.remove(previous, IsHovered, IsPreviewed);
        if (node !== undefined) world.add(node, IsHovered);
      }
      if (previousButton !== button) {
        if (previousButton !== undefined) world.remove(previousButton, HasHoveredButton);
        if (button !== undefined) world.add(button, HasHoveredButton);
      }
      change();
    },
    /** Opens the node that is hovered, until it no longer is. */
    preview: () => {
      const node = world.queryFirst(IsHovered);
      if (node === undefined || world.has(node, IsPreviewed)) return;
      world.add(node, IsPreviewed);
      change();
    },

    resize: (width: number, height: number) => {
      const graph = world.queryFirst(Graph);
      if (graph === undefined) return;
      // Keep the picked node in sight and undo the shift when the pane closes.
      if (!world.has(graph, IsFitted) && width !== world.get(graph, Room)!.width) {
        const view = world.get(graph, View)!;
        const x = view.x + view.shift;
        const picked = world.queryFirst(IsPicked);
        let shift = 0;
        if (picked !== undefined) {
          const center = x + world.get(picked, Place)!.x * view.scale;
          const half = (world.get(picked, Node)!.width * view.scale) / 2;
          shift = Math.max(0, center + Math.min(half + 8, width / 2) - width);
        }
        world.set(graph, View, { x: x - shift, shift });
      }
      world.set(graph, Room, { width, height });
      change();
    },
    /** Moves the graph by hand, which then stays there. */
    moveView: (view: { x: number; y: number; scale: number }) => {
      world.query(Graph).remove(IsFitted);
      world.query(Graph).forEach((graph) => world.set(graph, View, { ...view, shift: 0 }));
      change();
    },
    fit: () => {
      world.query(Graph).add(IsFitted);
      change();
    },

    /** Moves a node by hand, which then stays there when the graph is laid out again. */
    moveNode: (node: Entity, place: { x: number; y: number }) => {
      const graph = world.queryFirst(Graph);
      if (graph === undefined || !world.has(node)) return;
      world.remove(graph, IsFitted);
      const { width, height } = world.get(node, Node)!;
      const slot = world.get(node, Slot)!;
      world.get(graph, MovedPlaces)!.set(world.targetFor(node, NodeId)!, {
        x: place.x + (width - slot.width) / 2,
        y: place.y - (height - slot.height) / 2,
      });
      world.set(node, Place, place);
      world.add(node, IsDragged);
      change();
    },
    dropNode: () => {
      world.query(IsDragged).remove(IsDragged);
      world.query(Graph).add(NeedsPlaces);
      change();
    },
    hasMovedNodes: () => {
      const graph = world.queryFirst(Graph);
      if (graph === undefined) return false;
      const ids = [...world.get(graph, MovedPlaces)!.keys()];
      return ids.some((id) => world.lookup(NodeId(id)) !== undefined);
    },
    /** Puts all nodes back where the layout has them. */
    resetNodes: () => {
      const graph = world.queryFirst(Graph);
      if (graph === undefined) return;
      world.get(graph, MovedPlaces)!.clear();
      world.add(graph, NeedsPlaces);
      change();
    },
  };
});
