import type { Entity } from '@koota/core';
import { getEntityInfo } from '../../../entities/entity-info';
import { readEntityTraits } from '../../../entities/membership';
import { ShowsEntity } from '../../../navigation/traits';
import { getAppWorld } from '../app-world';
import { followPicked, getNavigation } from '../navigation';
import { followPointed, pointAt } from '../panel';
import { oncePerReading } from '../ui/refresh';
import { Row, RowActions, RowCount, RowIcon, RowKey, RowMeta, RowName } from '../ui/row';
import type { Child } from '../ui/view';
import { EntityGlyph } from './entity-glyph';

export interface EntityRowProps {
  /** Opens the entity when it is left out. */
  onSelect?: (entity: Entity) => void;
  /** Makes it look like a field, for the entities that a trait holds. */
  isField?: boolean;
  /** Buttons at the right edge of a field. */
  actions?: (entity: Entity) => Child;
}

export function EntityRow(entity: Entity, props: EntityRowProps): HTMLElement {
  const world = getAppWorld();
  const { openEntity } = getNavigation();
  const { onSelect = openEntity, isField, actions } = props;
  const pointed = followPointed();
  const picked = followPicked(ShowsEntity);
  const getInfo = oncePerReading(() => getEntityInfo(world, entity));

  return Row(
    {
      ...pointAt(entity),
      active: () => entity === pointed() || entity === picked()?.entity,
      onclick: () => onSelect(entity),
    },
    isField
      ? [RowIcon(), EntityGlyph(getInfo().isWorld, { quiet: true }), RowKey(() => getInfo().label)]
      : [EntityGlyph(getInfo().isWorld), RowName(() => getInfo().label)],
    RowMeta(() => {
      const { id, generation } = getInfo();
      return `id:${id} gen:${generation}`;
    }),
    isField
      ? actions && RowActions(actions(entity))
      : RowCount(oncePerReading(() => readEntityTraits(world, entity).length))
  );
}
