import type { Entity } from '@koota/core';
import { memo } from 'react';
import { getEntityInfo } from '../../../entities/entity-info';
import { readEntityTraits } from '../../../entities/membership';
import { useLive } from '../use-app-data';
import { useHover, usePointed } from '../use-panel';
import { useNavigation } from '../use-navigation';
import { useAppWorld } from '../use-app-world';
import { Row, RowCount, RowMeta, RowName } from '../ui/row';
import { EntityGlyph } from './entity-glyph';

interface EntityRowProps {
  entity: Entity;
  /** Whether its page is beside the list. */
  isPicked?: boolean;
  /** Opens the entity when it is left out. */
  onSelect?: (entity: Entity) => void;
}

/** Follows its entity itself, so it is left alone when others come and go around it. */
export const EntityRow = memo(function EntityRow({ entity, isPicked, onSelect }: EntityRowProps) {
  const world = useAppWorld();
  const isPointed = usePointed() === entity;
  const { openEntity } = useNavigation();
  useLive(() => getEntityInfo(world, entity).name);
  const count = useLive(() => readEntityTraits(world, entity).length);
  const info = getEntityInfo(world, entity);

  return (
    <Row
      active={isPointed || isPicked}
      onClick={() => (onSelect ? onSelect(entity) : openEntity(entity))}
      {...useHover(entity)}
    >
      <EntityGlyph isWorld={info.isWorld} />
      <RowName>{info.label}</RowName>
      <RowMeta>
        {info.name !== undefined && `id:${info.id} `}gen:{info.generation}
      </RowMeta>
      <RowCount>{count}</RowCount>
    </Row>
  );
});
