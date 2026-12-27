import type { Entity } from '@koota/core';
import { getEntityInfo } from '../../../entities/entity-info';
import { readEntityTraits } from '../../../entities/membership';
import { ShowsEntity } from '../../../navigation/traits';
import { getAppWorld } from '../app-world';
import { followPicked, getNavigation } from '../navigation';
import { followPointed, pointAt } from '../panel';
import { oncePerReading } from '../ui/refresh';
import { Row, RowCount, RowMeta, RowName } from '../ui/row';
import { EntityGlyph } from './entity-glyph';

/** Opens the entity, unless the list does something else with it. */
export function EntityRow(entity: Entity, onSelect?: (entity: Entity) => void): HTMLElement {
  const world = getAppWorld();
  const { openEntity } = getNavigation();
  const pointed = followPointed();
  const picked = followPicked(ShowsEntity);
  const getInfo = oncePerReading(() => getEntityInfo(world, entity));

  return Row(
    {
      ...pointAt(entity),
      active: () => entity === pointed() || entity === picked()?.entity,
      onclick: () => (onSelect ?? openEntity)(entity),
    },
    EntityGlyph(getInfo().isWorld),
    RowName(() => getInfo().label),
    RowMeta(() => {
      const { name, id, generation } = getInfo();
      return `${name === undefined ? '' : `id:${id} `}gen:${generation}`;
    }),
    RowCount(oncePerReading(() => readEntityTraits(world, entity).length))
  );
}
