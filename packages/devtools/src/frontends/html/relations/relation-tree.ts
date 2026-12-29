import type { Entity } from '@koota/core';
import { membershipRevision } from '../../../changes/revision';
import { getEntityInfo } from '../../../entities/entity-info';
import { ShowsEntity } from '../../../navigation/traits';
import {
  buildTree,
  flattenTree,
  type RelationRecord,
  type TreeRow,
} from '../../../relations/relation-graph';
import { followVersion } from '../app-data';
import { getAppWorld } from '../app-world';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityList } from '../entities/entity-list';
import { followPicked, getNavigation } from '../navigation';
import { followPointed, pointAt } from '../panel';
import { Fold } from '../ui/fold';
import { createKeptState } from '../ui/kept-state';
import { derive } from '../ui/refresh';
import { Row, RowCount, RowKey, RowMeta, RowName, RowToggle } from '../ui/row';
import { type Child, when } from '../ui/view';
import { VirtualList } from '../ui/virtual-list';

const canOpen = ({ childCount, repeated }: TreeRow) => childCount > 0 && !repeated;

/**
 * Outliner for one relation: targets are parents, sources are children. Exclusive relations
 * form a strict forest. For the others an entity with several targets appears under each, and what
 * is under it only in the first place.
 */
export function RelationTree(relation: RelationRecord): Child {
  const world = getAppWorld();
  /** The entities that are not as they started, which is open or closed. */
  const toggled = createKeptState<ReadonlySet<Entity>>('toggled', new Set());
  const getVersion = followVersion(world, membershipRevision);
  const getTree = derive(
    () => [getVersion()],
    () => buildTree(world, relation)
  );
  const getRows = derive(() => [getTree(), toggled()], flattenTree);
  const getDangling = () => getTree().dangling;

  const toggle = (entity: Entity) => {
    const next = new Set(toggled());
    if (!next.delete(entity)) next.add(entity);
    toggled.set(next);
  };

  return [
    VirtualList(
      {
        items: getRows,
        // An entity can be in the tree many times, so its place is the only thing unique to a row.
        keyOf: (_, index) => index,
        emptyMessage: 'No entities',
      },
      (_, row) =>
        when(
          () => [row().entity, row().depth, row().repeated, canOpen(row())].join(),
          () =>
            RelatedRow({
              row,
              onToggle: () => toggle(row().entity),
            })
        )
    ),
    when(
      () => getDangling().length > 0,
      () =>
        Fold({ row: RowKey(() => `${getDangling().length} dangling`) }, () =>
          EntityList({ entities: getDangling })
        )
    ),
  ];
}

interface RelatedRowProps {
  /** Only the count of its children changes, and whether it is open. */
  row: () => TreeRow;
  onToggle: () => void;
}

function RelatedRow({ row, onToggle }: RelatedRowProps): HTMLElement {
  const world = getAppWorld();
  const { openEntity } = getNavigation();
  const pointed = followPointed();
  const picked = followPicked(ShowsEntity);
  const { entity, depth, repeated } = row();

  return Row(
    {
      depth,
      active: () => entity === pointed() || entity === picked()?.entity,
      onclick: () => openEntity(entity),
      ...pointAt(entity),
    },
    canOpen(row())
      ? RowToggle({ accent: true, open: () => row().isOpen, onclick: onToggle })
      : EntityGlyph(getEntityInfo(world, entity).isWorld),
    RowName(() => getEntityInfo(world, entity).label),
    repeated && RowMeta('shown above', { yields: true }),
    canOpen(row()) && RowCount(() => row().childCount)
  );
}
