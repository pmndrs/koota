import type { Entity } from '@koota/core';
import { useEffect } from 'react';
import { getEntityInfo } from '../../model/entity-info';
import { readEntityTraits } from '../../model/membership';
import { useEntityHover, usePointed } from '../../state/use-highlight';
import { useSend } from '../../state/use-nav';
import { useWorld } from '../../state/use-world';
import { Row, RowCount, RowMeta, RowName } from '../../ui/row';
import { EntityGlyph } from './entity-glyph';

interface EntityRowProps {
  entity: Entity;
  /** Opens the entity when it is left out. */
  onSelect?: (entity: Entity) => void;
}

export function EntityRow({ entity, onSelect }: EntityRowProps) {
  const world = useWorld();
  const hover = useEntityHover();
  const isPointed = usePointed() === entity;
  const send = useSend();
  const info = getEntityInfo(world, entity);

  useEffect(() => () => hover.unhover(entity), [hover, entity]);

  return (
    <Row
      active={isPointed}
      onClick={() => (onSelect ? onSelect(entity) : send({ type: 'open-entity', entity }))}
      onMouseEnter={() => hover.hover(entity)}
      onMouseLeave={() => hover.unhover(entity)}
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
