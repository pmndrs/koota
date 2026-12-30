import type { Entity } from '@koota/core';
import { joinArchetypes } from '../../../archetypes/archetype-steps';
import { membershipRevision } from '../../../changes/revision';
import { getEntityInfo } from '../../../entities/entity-info';
import type { LinkDraft, NodeDraft } from '../../../graph/actions';
import { IsHovered, NodeId } from '../../../graph/traits';
import { highlightActions } from '../../../highlight/actions';
import { ShowsEntity } from '../../../navigation/traits';
import {
  buildEntityGraph,
  type EntityGraph,
  type RelationRecord,
} from '../../../relations/relation-graph';
import { getTraitName } from '../../../traits/trait-info';
import { makeRoomForLabels, measureCircle, wrapWords } from '../../webgpu/circles';
import { Circle } from '../../webgpu/traits';
import { followVersion } from '../app-data';
import { getAppWorld } from '../app-world';
import { ArchetypeRow } from '../archetypes/archetype-row';
import { createExpandedTables } from '../archetypes/expanded-tables';
import { EntityPicker } from '../entities/entity-picker';
import { type GraphDraft, GraphView } from '../graph/graph-view';
import { NodeCard } from '../graph/node-card';
import { followPicked, getNavigation } from '../navigation';
import { followPointed, getDevtools } from '../panel';
import { formatAmount, formatCount } from '../ui/format-count';
import { getIsSplit } from '../ui/pane';
import { createState, derive, type State } from '../ui/refresh';
import { Empty } from '../ui/row';
import { type Child, onLeave, when } from '../ui/view';

const formatEntities = (entities: Entity[]) => formatAmount(entities.length, 'entity', 'entities');

function findNodeId({ nodes }: EntityGraph, entity: Entity | undefined): string | undefined {
  if (entity === undefined) return undefined;
  return nodes.find(({ entities }) => entities.includes(entity))?.id;
}

interface RelationGraphProps {
  relations: () => RelationRecord[];
  /** The relations to show, by name. With none of them all show. */
  names: () => ReadonlySet<string>;
  /** Entities that are singled out from their groups. */
  picked: State<readonly Entity[]>;
}

/**
 * Entities that relate, drawn as nodes. Entities that cannot be told apart merge into one
 * group node whose size grows with its count, and picking one out of a group pins it as its own
 * node.
 */
export function RelationGraph({ relations, names, picked }: RelationGraphProps): Child {
  const world = getAppWorld();
  const devtools = getDevtools();
  const { openArchetype, openEntity, closePages } = getNavigation();
  const { hover, unhover } = highlightActions(devtools);
  const isSplit = getIsSplit();
  const pointed = followPointed();
  const shown = followPicked(ShowsEntity);
  /** The node whose entities are listed, with an element that lies over it. */
  const open = createState<{ id: string; anchor: Element } | null>(null);
  const tables = createExpandedTables('group-traits');

  let detail: number | undefined;
  const getVersion = followVersion(world, membershipRevision);
  const getGraph = derive(
    () => [relations(), names(), picked(), getVersion()],
    (relations, names, picked) => {
      const shown = relations.filter(({ name }) => names.size === 0 || names.has(name));
      const pinned = new Set(picked.filter((entity) => world.has(entity)));
      const graph = buildEntityGraph(world, shown, pinned, detail);
      detail = graph.detail;
      return graph;
    }
  );
  const getOpenNode = () => getGraph().nodes.find(({ id }) => id === open()?.id);
  const getPointedId = derive(() => [getGraph(), pointed()], findNodeId);
  const getShownId = derive(() => [getGraph(), shown()?.entity], findNodeId);

  const getDraft = derive(
    () => [getGraph(), getPointedId(), getOpenNode()?.id ?? getShownId()],
    (graph, pointedId, pickedId): GraphDraft => {
      const links = graph.edges.map(
        ({ id, source: from, target: to, relation, count }): LinkDraft => ({
          id,
          from,
          to,
          label: relation.name,
          count,
        })
      );
      const nodes = graph.nodes.map((node): NodeDraft => {
        const { id, traits, entities, entity, pinned } = node;
        const info = entity !== null && getEntityInfo(world, entity);
        const names = traits.length > 0 ? traits.map(getTraitName) : ['No', 'other', 'traits'];
        const lines = wrapWords(info ? info.label.split(' ') : names);
        const about = Circle({
          // A number is always a count.
          label: info ? (info.isWorld ? 'W' : '') : formatCount(entities.length),
          lines,
          title: info ? info.label : formatEntities(entities),
          detail: names.join(' '),
          entity: entity ?? undefined,
          isPinned: pinned,
        });
        const size = measureCircle(entities.length, lines);
        const marks = { isPointed: id === pointedId, isPicked: id === pickedId };
        // Groups stand for many entities and linger, so that churn in them never moves the graph.
        // The coming and going of a single one is information.
        return { id, ...size, about, lingers: entity === null, ...marks };
      });
      makeRoomForLabels(nodes, links);
      return { nodes, links };
    }
  );

  /** The graph stays when the page is beside it, and has nothing open itself then. */
  const leaveFor = (openPage: () => void) => {
    open.set(null);
    openPage();
  };

  const pickNode = (node: Entity, anchor: Element) => {
    const { id, entity } =
      getGraph().nodes.find(({ id }) => id === devtools.targetFor(node, NodeId)) ?? {};
    if (id === undefined) return;
    // There is room to show an entity itself, where a list over the graph asks first.
    if (isSplit && entity) return leaveFor(() => openEntity(entity));
    closePages();
    open.set({ id, anchor });
  };

  const pickEntity = (entity: Entity) => {
    // One out of a group becomes a node of its own, and shows its page if that fits beside.
    const isLone = getOpenNode()!.entity !== null;
    if (!isLone) picked.set([...picked(), entity]);
    if (isLone || isSplit) return leaveFor(() => openEntity(entity));
    open.set(null);
  };

  const getHovered = () => {
    const node = devtools.queryFirst(IsHovered);
    return node && devtools.get(node, Circle)?.entity;
  };

  return [
    // With other groups it is another graph.
    when(
      () => getGraph().detail,
      () =>
        GraphView(
          {
            draft: getDraft,
            layout: { margin: 14, rankGap: 48 },
            onPick: pickNode,
            card: NodeCard(),
          },
          () => Empty(() => (relations().length === 0 ? 'No relations' : 'No relations in use'))
        )
    ),
    // The app highlights the entity too.
    when(getHovered, (entity) => {
      hover(entity);
      onLeave(() => unhover(entity));
      return null;
    }),
    when(
      () => getOpenNode()?.id,
      () =>
        EntityPicker({
          isAside: true,
          anchor: open()!.anchor,
          title: () => formatEntities(getOpenNode()!.entities),
          about: when(
            () => getOpenNode()?.archetype,
            (archetype) =>
              ArchetypeRow({
                node: joinArchetypes(world, [archetype])[0],
                place: null,
                tables,
                onOpen: (archetype) => leaveFor(() => openArchetype(archetype)),
              })
          ),
          entities: () => getOpenNode()!.entities,
          onClose: () => open.set(null),
          onSelect: pickEntity,
        })
    ),
  ];
}
