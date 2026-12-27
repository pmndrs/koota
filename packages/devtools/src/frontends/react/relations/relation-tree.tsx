import type { Entity } from '@koota/core';
import { getEntityInfo } from '../../../entities/entity-info';
import { membershipRevision } from '../../../changes/revision';
import { ShowsEntity } from '../../../navigation/traits';
import { useHover, usePointed } from '../use-panel';
import { useNavigation, usePicked } from '../use-navigation';
import { useAppWorld } from '../use-app-world';
import { useWorldVersion } from '../use-app-data';
import { Fold } from '../ui/fold';
import { Row, RowCount, RowKey, RowMeta, RowName, RowToggle } from '../ui/row';
import { useKeptState } from '../ui/use-kept-state';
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
  const [collapsed, setCollapsed] = useKeptState<ReadonlySet<Entity>>('collapsed', new Set());
  useWorldVersion(world, membershipRevision);

  const tree = buildTree(world, relation);

  const toggle = (entity: Entity) => {
    const next = new Set(collapsed);
    if (!next.delete(entity)) next.add(entity);
    setCollapsed(next);
  };

  return (
    <>
      <VirtualList
        items={flattenTree(tree, collapsed)}
        // An entity can be in the tree many times, so its place is the only thing unique to a row.
        keyOf={(_, index) => index}
        renderRow={(row) => (
          <RelatedRow
            {...row}
            isOpen={!collapsed.has(row.entity)}
            onToggle={() => toggle(row.entity)}
          />
        )}
        emptyMessage="No entities"
      />
      {tree.dangling.length > 0 && (
        <Fold row={<RowKey>{tree.dangling.length} dangling</RowKey>}>
          <EntityList entities={tree.dangling} />
        </Fold>
      )}
    </>
  );
}

interface RelatedRowProps extends TreeRow {
  isOpen: boolean;
  onToggle: () => void;
}

function RelatedRow({ entity, depth, childCount, repeated, isOpen, onToggle }: RelatedRowProps) {
  const pointed = usePointed();
  const picked = usePicked(ShowsEntity)?.entity;
  const { openEntity } = useNavigation();
  const info = getEntityInfo(useAppWorld(), entity);
  const canOpen = childCount > 0 && !repeated;

  return (
    <Row
      depth={depth}
      active={entity === pointed || entity === picked}
      onClick={() => openEntity(entity)}
      {...useHover(entity)}
    >
      {canOpen ? (
        <RowToggle accent open={isOpen} onClick={onToggle} />
      ) : (
        <EntityGlyph isWorld={info.isWorld} />
      )}
      <RowName>{info.label}</RowName>
      {repeated && <RowMeta>shown above</RowMeta>}
      {canOpen && <RowCount>{childCount}</RowCount>}
    </Row>
  );
}
