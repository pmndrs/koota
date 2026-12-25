import type { Entity, Trait } from '@koota/core';
import { useActions } from '@koota/react';
import { useRef, useState } from 'react';
import { getEntityInfo } from '../../../entities/entity-info';
import { membershipRevision } from '../../../changes/revision';
import { highlightActions } from '../../../highlight/actions';
import { usePointed } from '../use-panel';
import { navigationActions } from '../../../navigation/actions';
import { useAppWorld } from '../use-app-world';
import { useWorldVersion } from '../use-app-data';
import { Button } from '../ui/button';
import { FilterIcon, FitIcon } from '../ui/icons';
import { Empty } from '../ui/row';
import { ScrollArea } from '../ui/scroll-area';
import { Select } from '../ui/select';
import { Spacer, Toolbar } from '../ui/toolbar';
import { EntityPicker } from '../entities/entity-picker';
import { GraphCanvas, type CanvasEdge, type CanvasNode } from './graph-canvas';
import { buildEntityGraph, resolveRelations } from '../../../relations/relation-graph';
import styles from './relation-graph.module.css';
import { RelationTree } from './relation-tree';

interface RelationGraphProps {
  relationTraits: Trait[];
}

/**
 * Entities that relate, drawn as nodes. Entities that cannot be told apart merge into one
 * group node whose size grows with its count, and picking one out of a group pins it as its own
 * node. Tree lays one relation out as an outliner, which suits parent-child relations.
 */
export function RelationGraph({ relationTraits }: RelationGraphProps) {
  const world = useAppWorld();
  const { hover, unhover } = useActions(highlightActions);
  const pointed = usePointed();
  const { openEntity } = useActions(navigationActions);
  const hovered = useRef<Entity | undefined>(undefined);
  useWorldVersion(world, membershipRevision);

  const [mode, setMode] = useState<'graph' | 'tree'>('graph');
  const [showFilter, setShowFilter] = useState(false);
  const [names, setNames] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<readonly Entity[]>([]);
  const [openNodeId, setOpenNodeId] = useState<string | null>(null);
  const [treeTraitId, setTreeTraitId] = useState<number | null>(null);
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
  const graph = buildEntityGraph(world, mode === 'graph' ? shown : [], pinned);
  const openNode = graph.nodes.find((node) => node.id === openNodeId);

  const nodes = graph.nodes.map(({ id, shape, entities, entity, pinned }): CanvasNode => {
    const detail = shape.fullLabel;
    if (entity === null) {
      const count = entities.length;
      return { id, variant: 'group', label: String(count), count, title: shape.label, detail };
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

  const hoverNode = (node: CanvasNode | null) => {
    if (hovered.current !== undefined) unhover(hovered.current);
    hovered.current = node?.entity;
    if (hovered.current !== undefined) hover(hovered.current);
  };

  return (
    <div className={styles.container}>
      <Toolbar>
        <Button
          active={mode === 'graph'}
          title="Entities and how they relate"
          onClick={() => setMode('graph')}
        >
          Graph
        </Button>
        <Button
          active={mode === 'tree'}
          title="Hierarchy of one relation"
          onClick={() => setMode('tree')}
        >
          Tree
        </Button>
        <Spacer />
        {mode === 'graph' && (
          <>
            {pinned.size > 0 && (
              <Button
                title="Merge pinned entities back into their groups"
                onClick={() => setPicked([])}
              >
                Regroup
              </Button>
            )}
            <Button icon tooltip="Fit to view" onClick={() => setFitSignal(fitSignal + 1)}>
              <FitIcon />
            </Button>
            {relationNames.length > 1 && (
              <Button
                icon
                active={showFilter || names.size > 0}
                tooltip="Filter relations"
                aria-expanded={showFilter}
                onClick={() => setShowFilter(!showFilter)}
              >
                <FilterIcon />
              </Button>
            )}
          </>
        )}
        {mode === 'tree' && treeRelation && (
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
      </Toolbar>

      {mode === 'graph' && showFilter && (
        <Toolbar>
          {relationNames.map((name) => (
            <Button key={name} active={names.has(name)} onClick={() => toggleName(name)}>
              {name}
            </Button>
          ))}
        </Toolbar>
      )}

      {mode === 'graph' && (
        <GraphCanvas
          nodes={nodes}
          edges={edges}
          fitSignal={fitSignal}
          pointedId={
            pointed !== undefined
              ? graph.nodes.find((n) => n.entities.includes(pointed))?.id
              : undefined
          }
          onNodeClick={(node) => setOpenNodeId(node.id)}
          onNodeHover={hoverNode}
        >
          <Empty>{relations.length === 0 ? 'No relations defined' : 'No relations in use'}</Empty>
        </GraphCanvas>
      )}

      {mode === 'tree' && (
        <ScrollArea>
          {treeRelation ? (
            <RelationTree key={treeRelation.trait.id} relation={treeRelation} />
          ) : (
            <Empty>No relations defined</Empty>
          )}
        </ScrollArea>
      )}

      {openNode && (
        <EntityPicker
          title={openNode.shape.fullLabel}
          entities={openNode.entities}
          onClose={() => setOpenNodeId(null)}
          onSelect={(entity) => {
            // A lone entity has no group to be pinned out of, so picking it opens its page.
            if (openNode.entity !== null) return openEntity(entity);
            setPicked([...picked, entity]);
            setOpenNodeId(null);
          }}
        />
      )}
    </div>
  );
}
