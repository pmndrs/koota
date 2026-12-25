import type { Entity } from '@koota/core';
import { useActions } from '@koota/react';
import { useState } from 'react';
import { getEntityInfo } from '../../../entities/entity-info';
import { membershipRevision } from '../../../changes/revision';
import { highlightActions } from '../../../highlight/actions';
import { usePointed } from '../use-panel';
import { navigationActions } from '../../../navigation/actions';
import { useAppWorld } from '../use-app-world';
import { useWorldVersion } from '../use-app-data';
import { Button } from '../ui/button';
import { Fold } from '../ui/fold';
import { Chevron } from '../ui/icons';
import { Row, RowCount, RowIcon, RowKey, RowMeta, RowName } from '../ui/row';
import { VirtualList } from '../ui/virtual-list';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityList } from '../entities/entity-list';
import {
  buildTree,
  flattenTree,
  type RelationRecord,
  type TreeRow,
} from '../../../relations/relation-graph';

interface RelationTreeProps {
  relation: RelationRecord;
}

/**
 * Outliner for one relation: targets are parents, sources are children. Exclusive relations
 * form a strict forest. For the others an entity with several targets appears under each.
 */
export function RelationTree({ relation }: RelationTreeProps) {
  const world = useAppWorld();
  const { hover, unhover } = useActions(highlightActions);
  const pointed = usePointed();
  const { openEntity } = useActions(navigationActions);
  const [collapsed, setCollapsed] = useState<ReadonlySet<Entity>>(new Set());
  useWorldVersion(world, membershipRevision);

  const tree = buildTree(world, relation);

  const toggle = (entity: Entity) => {
    const next = new Set(collapsed);
    if (!next.delete(entity)) next.add(entity);
    setCollapsed(next);
  };

  const renderRow = ({ entity, depth, childCount, repeated }: TreeRow) => {
    const info = getEntityInfo(world, entity);
    const isOpen = !collapsed.has(entity);
    const canOpen = childCount > 0 && !repeated;

    return (
      <Row
        depth={depth}
        active={entity === pointed}
        onClick={() => openEntity(entity)}
        onMouseEnter={() => hover(entity)}
        onMouseLeave={() => unhover(entity)}
      >
        {canOpen ? (
          <RowIcon>
            <Button
              icon
              title={isOpen ? 'Collapse' : 'Expand'}
              onClick={(e) => {
                e.stopPropagation();
                toggle(entity);
              }}
            >
              <Chevron accent open={isOpen} />
            </Button>
          </RowIcon>
        ) : (
          <EntityGlyph isWorld={info.isWorld} />
        )}
        <RowName>{info.label}</RowName>
        {repeated && <RowMeta title="Already shown above">↺</RowMeta>}
        {canOpen && <RowCount>{childCount}</RowCount>}
      </Row>
    );
  };

  return (
    <>
      <VirtualList
        items={flattenTree(tree, collapsed)}
        // An entity can be in the tree many times, so its place is the only thing unique to a row.
        keyOf={(_, index) => index}
        renderRow={renderRow}
        emptyMessage={`No entities use ${relation.name}`}
      />
      {tree.dangling.length > 0 && (
        <Fold row={<RowKey>{tree.dangling.length} dangling</RowKey>}>
          <EntityList entities={tree.dangling} />
        </Fold>
      )}
    </>
  );
}
