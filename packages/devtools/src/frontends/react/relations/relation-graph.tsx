import type { Entity, Trait } from '@koota/core';
import { useActions } from '@koota/react';
import { useRef, useState } from 'react';
import { getArchetypeName } from '../../../archetypes/archetypes';
import { getEntityInfo } from '../../../entities/entity-info';
import { membershipRevision } from '../../../changes/revision';
import { highlightActions } from '../../../highlight/actions';
import { usePointed } from '../use-panel';
import { ShowsEntity } from '../../../navigation/traits';
import { SplitToggle } from '../split-toggle';
import { useNavigation, usePicked } from '../use-navigation';
import { useAppWorld } from '../use-app-world';
import { useWorldVersion } from '../use-app-data';
import { Button } from '../ui/button';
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
import { GraphCanvas, type CanvasEdge, type CanvasNode } from './graph-canvas';
import { buildEntityGraph, resolveRelations } from '../../../relations/relation-graph';
import { getTraitName } from '../../../traits/trait-info';
import { RelationTree } from './relation-tree';

interface RelationGraphProps {
  relationTraits: Trait[];
  isGraph: boolean;
}

/**
 * Entities that relate, drawn as nodes. Entities that cannot be told apart merge into one
 * group node whose size grows with its count, and picking one out of a group pins it as its own
 * node. Tree lays one relation out as an outliner, which suits parent-child relations.
 */
export function RelationGraph({ relationTraits, isGraph }: RelationGraphProps) {
  const world = useAppWorld();
  const { hover, unhover } = useActions(highlightActions);
  const pointed = usePointed();
  const { openArchetype, openEntity, closePages, showGraph } = useNavigation();
  const isSplit = useIsSplit();
  const shownEntity = usePicked(ShowsEntity)?.entity;
  const hovered = useRef<Entity | undefined>(undefined);
  useWorldVersion(world, membershipRevision);

  const [names, setNames] = useKeptState<ReadonlySet<string>>('names', new Set());
  const [picked, setPicked] = useKeptState<readonly Entity[]>('picked', []);
  const [open, setOpen] = useState<{ id: string; anchor: Element } | null>(null);
  const [treeTraitId, setTreeTraitId] = useKeptState<number | null>('tree', null);
  const [fitSignal, setFitSignal] = useState(0);

  const relations = resolveRelations(relationTraits);
  const relationNames = [...new Set(relations.map((relation) => relation.name))].sort();
  // Exclusive relations form strict trees, so one of those is the natural default.
  const treeRelation =
    relations.find((relation) => relation.trait.id === treeTraitId) ??
    relations.find((relation) => relation.exclusive) ??
    relations[0];

  const pinned = new Set(picked.filter((entity) => world.has(entity)));
  const shown = relations.filter(({ name }) => names.size === 0 || names.has(name));
  const graph = buildEntityGraph(world, isGraph ? shown : [], pinned);
  const openNode = graph.nodes.find((node) => node.id === open?.id);

  const nodes = graph.nodes.map((node): CanvasNode => {
    const { id, archetype, traits, entities, entity, pinned } = node;
    const detail = traits.map(getTraitName).join(', ') || 'No other traits';
    if (entity === null) {
      const count = entities.length;
      return {
        id,
        variant: 'group',
        label: String(count),
        count,
        title: getArchetypeName(archetype),
        detail,
      };
    }
    const info = getEntityInfo(world, entity);
    const label = info.isWorld ? 'W' : String(info.id);
    return { id, variant: 'single', label, title: info.label, detail, entity, pinned };
  });

  const edges = graph.edges.map(({ relation, ...edge }): CanvasEdge => ({
    ...edge,
    label: relation.name,
  }));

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

  const openNodeOf = ({ id, entity }: CanvasNode, anchor: Element) => {
    // There is room to show an entity itself, where a list over the graph asks first.
    if (isSplit && entity !== undefined) return leaveFor(() => openEntity(entity));
    closePages();
    setOpen({ id, anchor });
  };

  const findNodeId = (entity: Entity | undefined) =>
    entity !== undefined ? graph.nodes.find((n) => n.entities.includes(entity))?.id : undefined;

  const hoverNode = (node: CanvasNode | null) => {
    if (hovered.current !== undefined) unhover(hovered.current);
    hovered.current = node?.entity;
    if (hovered.current !== undefined) hover(hovered.current);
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
          <GraphCanvas
            nodes={nodes}
            edges={edges}
            fitSignal={fitSignal}
            pointedId={findNodeId(pointed)}
            pickedId={openNode?.id ?? findNodeId(shownEntity)}
            onNodeClick={openNodeOf}
            onNodeHover={hoverNode}
          >
            <Empty>{relations.length === 0 ? 'No relations' : 'No relations in use'}</Empty>
          </GraphCanvas>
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
