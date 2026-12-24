import type { Entity } from '@koota/core';
import { useState } from 'react';
import { getEntityInfo } from '../../model/entity-info';
import { membershipRevision } from '../../model/revision';
import { useEntityHover, usePointed } from '../../state/use-highlight';
import { useSend } from '../../state/use-nav';
import { useWorld } from '../../state/use-world';
import { useWorldVersion } from '../../state/use-world-data';
import { Button } from '../../ui/button';
import { Chevron } from '../../ui/icons';
import { Section } from '../../ui/page';
import { Row, RowCount, RowMeta, RowName } from '../../ui/row';
import { VirtualList } from '../../ui/virtual-list';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityList } from '../entities/entity-list';
import { buildTree, flattenTree, type RelationRecord, type TreeRow } from './graph-data';
import styles from './relation-tree.module.css';

interface RelationTreeProps {
  relation: RelationRecord;
}

/**
 * Outliner for one relation: targets are parents, sources are children. Exclusive relations
 * form a strict forest. For the others an entity with several targets appears under each.
 */
export function RelationTree({ relation }: RelationTreeProps) {
  const world = useWorld();
  const hover = useEntityHover();
  const pointed = usePointed();
  const send = useSend();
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
        onClick={() => send({ type: 'open-entity', entity })}
        onMouseEnter={() => hover.hover(entity)}
        onMouseLeave={() => hover.unhover(entity)}
      >
        <span className={styles.toggle}>
          {canOpen && (
            <Button
              icon
              title={isOpen ? 'Collapse' : 'Expand'}
              onClick={(e) => {
                e.stopPropagation();
                toggle(entity);
              }}
            >
              <Chevron open={isOpen} />
            </Button>
          )}
        </span>
        <EntityGlyph isWorld={info.isWorld} />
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
        <Section label="Dangling" count={tree.dangling.length}>
          <EntityList entities={tree.dangling} />
        </Section>
      )}
    </>
  );
}
