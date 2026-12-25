import type { Entity } from '@koota/core';
import { useActions } from '@koota/react';
import { useEffect } from 'react';
import { getEntityInfo } from '../../../entities/entity-info';
import { readEntityTraits } from '../../../entities/membership';
import { highlightActions } from '../../../highlight/actions';
import { usePointed } from '../use-panel';
import { navigationActions } from '../../../navigation/actions';
import { useAppWorld } from '../use-app-world';
import { Row, RowCount, RowMeta, RowName } from '../ui/row';
import { EntityGlyph } from './entity-glyph';

interface EntityRowProps {
  entity: Entity;
  /** Opens the entity when it is left out. */
  onSelect?: (entity: Entity) => void;
}

export function EntityRow({ entity, onSelect }: EntityRowProps) {
  const world = useAppWorld();
  const { hover, unhover } = useActions(highlightActions);
  const isPointed = usePointed() === entity;
  const { openEntity } = useActions(navigationActions);
  const info = getEntityInfo(world, entity);

  useEffect(() => () => unhover(entity), [hover, entity]);

  return (
    <Row
      active={isPointed}
      onClick={() => (onSelect ? onSelect(entity) : openEntity(entity))}
      onMouseEnter={() => hover(entity)}
      onMouseLeave={() => unhover(entity)}
    >
      <EntityGlyph isWorld={info.isWorld} />
      <RowName>{info.label}</RowName>
      <RowMeta>
        {info.name !== undefined && `id:${info.id} `}gen:{info.generation}
      </RowMeta>
      <RowCount>{readEntityTraits(world, entity).length}</RowCount>
    </Row>
  );
}
