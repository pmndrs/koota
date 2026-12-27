import type { Entity } from '@koota/core';
import { useActions, useQueryFirst, useTrait, useWorld } from '@koota/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getArchetypeName } from '../../../archetypes/archetypes';
import { getEntityInfo } from '../../../entities/entity-info';
import { membershipRevision } from '../../../changes/revision';
import type { LinkDraft, NodeDraft } from '../../../graph/actions';
import { IsHovered, NodeId } from '../../../graph/traits';
import { highlightActions } from '../../../highlight/actions';
import { usePointed } from '../use-panel';
import { ShowsEntity } from '../../../navigation/traits';
import { SplitToggle } from '../split-toggle';
import { useNavigation, usePicked } from '../use-navigation';
import { useAppWorld } from '../use-app-world';
import { useWorldTraits, useWorldVersion } from '../use-app-data';
import { Button } from '../ui/button';
import { formatCount } from '../ui/format-count';
import { Filter } from '../ui/filter';
import { Option } from '../ui/option';
import { FitIcon, GraphIcon, GroupIcon, OpenIcon, TreeIcon } from '../ui/icons';
import { PageHeader, PageView } from '../ui/page';
import { useIsSplit } from '../ui/pane';
import { Empty } from '../ui/row';
import { ScrollArea } from '../ui/scroll-area';
import { Select } from '../ui/select';
import { Spacer } from '../ui/toolbar';
import { useKeptState } from '../ui/use-kept-state';
import { EntityPicker } from '../entities/entity-picker';
import { getRadius, makeRoomForLabels } from '../../webgpu/circles';
import { Circle } from '../../webgpu/traits';
import { GraphView } from '../graph/graph-view';
import { NodeCard } from '../graph/node-card';
import { buildEntityGraph, resolveRelations } from '../../../relations/relation-graph';
import { getTraitName } from '../../../traits/trait-info';
import { RelationTree } from './relation-tree';

/**
 * Entities that relate, drawn as nodes. Entities that cannot be told apart merge into one
 * group node whose size grows with its count, and picking one out of a group pins it as its own
 * node. Tree lays one relation out as an outliner, which suits parent-child relations.
 */
export function RelationGraph({ isGraph }: { isGraph: boolean }) {
  const world = useAppWorld();
  const devtools = useWorld();
  const { hover, unhover } = useActions(highlightActions);
  const pointed = usePointed();
  const { openArchetype, openEntity, closePages, showGraph } = useNavigation();
  const isSplit = useIsSplit();
  const shownEntity = usePicked(ShowsEntity)?.entity;
  const version = useWorldVersion(world, membershipRevision);

  const [names, setNames] = useKeptState<ReadonlySet<string>>('names', new Set());
  const [picked, setPicked] = useKeptState<readonly Entity[]>('picked', []);
  const [open, setOpen] = useState<{ id: string; anchor: Element } | null>(null);
  const [treeTraitId, setTreeTraitId] = useKeptState<number | null>('tree', null);
  const [fitSignal, setFitSignal] = useState(0);

  const traits = useWorldTraits(world);
  const relations = useMemo(() => resolveRelations(traits), [traits]);
  const relationNames = [...new Set(relations.map((relation) => relation.name))].sort();
  // Exclusive relations form strict trees, so one of those is the natural default.
  const treeRelation =
    relations.find((relation) => relation.trait.id === treeTraitId) ??
    relations.find((relation) => relation.exclusive) ??
    relations[0];

  const detail = useRef<number>(undefined);
  const pinned = new Set(picked.filter((entity) => world.has(entity)));
  const graph = useMemo(() => {
    const shown = relations.filter(({ name }) => names.size === 0 || names.has(name));
    return buildEntityGraph(world, isGraph ? shown : [], pinned, detail.current);
    // The version stands for the world, and the picked entities for those that are pinned.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, version, relations, names, picked, isGraph]);
  useLayoutEffect(() => {
    detail.current = graph.detail;
  }, [graph]);
  const openNode = graph.nodes.find((node) => node.id === open?.id);
  const findNodeId = (entity: Entity | undefined) =>
    entity !== undefined ? graph.nodes.find((n) => n.entities.includes(entity))?.id : undefined;
  const pointedId = findNodeId(pointed);
  const pickedId = openNode?.id ?? findNodeId(shownEntity);

  const [nodes, links] = useMemo(() => {
    const links = graph.edges.map(({ id, source: from, target: to, relation, count }): LinkDraft => ({
      id,
      from,
      to,
      label: relation.name,
      count,
    }));
    const nodes = graph.nodes.map((node): NodeDraft => {
      const { id, archetype, traits, entities, entity, pinned } = node;
      const radius = getRadius(entities.length);
      const info = entity !== null && getEntityInfo(world, entity);
      const about = Circle({
        radius,
        label: info ? (info.isWorld ? 'W' : String(info.id)) : formatCount(entities.length),
        title: info ? info.label : getArchetypeName(archetype),
        detail: traits.map(getTraitName).join(', ') || 'No other traits',
        entity: entity ?? undefined,
        isPinned: pinned,
      });
      const size = { width: 2 * radius, height: 2 * radius };
      const marks = { isPointed: id === pointedId, isPicked: id === pickedId };
      // Groups stand for many entities and linger, so that churn in them never moves the graph.
      // The coming and going of a single one is information.
      return { id, ...size, about, lingers: entity === null, ...marks };
    });
    makeRoomForLabels(nodes, links);
    return [nodes, links];
  }, [world, graph, pointedId, pickedId]);

  const hovered = useQueryFirst(IsHovered);
  const hoveredEntity = useTrait(hovered, Circle)?.entity;
  useEffect(() => {
    if (hoveredEntity === undefined) return;
    hover(hoveredEntity);
    return () => unhover(hoveredEntity);
  }, [hover, unhover, hoveredEntity]);

  const toggleName = (name: string) => {
    const next = new Set(names);
    if (!next.delete(name)) next.add(name);
    setNames(next);
  };

  /** The graph stays when the page is beside it, and has nothing open itself then. */
  const leaveFor = (openPage: () => void) => {
    setOpen(null);
    openPage();
  };

  const pickNode = (node: Entity, anchor: Element) => {
    const { id, entity } =
      graph.nodes.find(({ id }) => id === devtools.targetFor(node, NodeId)) ?? {};
    if (id === undefined) return;
    // There is room to show an entity itself, where a list over the graph asks first.
    if (isSplit && entity) return leaveFor(() => openEntity(entity));
    closePages();
    setOpen({ id, anchor });
  };

  return (
    <>
      <PageHeader>
        <Button icon active={isGraph} tooltip="Graph" onClick={() => showGraph(true)}>
          <GraphIcon />
        </Button>
        <Button icon active={!isGraph} tooltip="Tree" onClick={() => showGraph(false)}>
          <TreeIcon />
        </Button>
        <Spacer />
        {isGraph && (
          <>
            {pinned.size > 0 && (
              <Button icon tooltip="Regroup entities" onClick={() => setPicked([])}>
                <GroupIcon />
              </Button>
            )}
            <Button icon tooltip="Fit to view" onClick={() => setFitSignal(fitSignal + 1)}>
              <FitIcon />
            </Button>
            {relationNames.length > 1 && (
              <Filter
                tooltip="Filter relations"
                label="Relation"
                active={names.size > 0}
                onClear={() => setNames(new Set())}
              >
                {relationNames.map((name) => (
                  <Option
                    key={name}
                    picked={names.has(name)}
                    quiet={names.size > 0 && !names.has(name)}
                    onClick={() => toggleName(name)}
                  >
                    {name}
                  </Option>
                ))}
              </Filter>
            )}
            <SplitToggle />
          </>
        )}
        {!isGraph && treeRelation && (
          <Select
            title="Relation"
            value={treeRelation.trait.id}
            onChange={(e) => setTreeTraitId(Number(e.target.value))}
          >
            {relations.map(({ trait, name, exclusive }) => (
              <option key={trait.id} value={trait.id}>
                {exclusive ? name : `${name} (multi)`}
              </option>
            ))}
          </Select>
        )}
      </PageHeader>
      <PageView>
        {isGraph && (
          <GraphView
            // With other groups it is another graph.
            key={graph.detail}
            nodes={nodes}
            links={links}
            layout={{ margin: 14 }}
            fitSignal={fitSignal}
            onPick={pickNode}
            card={<NodeCard />}
          >
            <Empty>{relations.length === 0 ? 'No relations' : 'No relations in use'}</Empty>
          </GraphView>
        )}

        {!isGraph && (
          <ScrollArea keptAs="scroll">
            {treeRelation ? (
              <RelationTree key={treeRelation.trait.id} relation={treeRelation} />
            ) : (
              <Empty>No relations</Empty>
            )}
          </ScrollArea>
        )}

        {open && openNode && (
          <EntityPicker
            isAside
            anchor={open.anchor}
            key={openNode.id}
            title={getArchetypeName(openNode.archetype)}
            actions={
              <Button
                icon
                tooltip="Open archetype"
                onClick={() => leaveFor(() => openArchetype(openNode.archetype))}
              >
                <OpenIcon />
              </Button>
            }
            entities={openNode.entities}
            onClose={() => setOpen(null)}
            onSelect={(entity) => {
              // One out of a group becomes a node of its own, and shows its page if that fits beside.
              const isLone = openNode.entity !== null;
              if (!isLone) setPicked([...picked, entity]);
              if (isLone || isSplit) return leaveFor(() => openEntity(entity));
              setOpen(null);
            }}
          />
        )}
      </PageView>
    </>
  );
}
