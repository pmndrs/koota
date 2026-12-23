import type { World } from '@koota/core';
import { getWorldName } from '../../model/entity-info';
import { readEntityCount } from '../../model/membership';
import { Row, RowCount, RowMeta, RowName } from '../../ui/row';
import { EntityGlyph } from '../entities/entity-glyph';

interface WorldRowProps {
  world: World;
  active: boolean;
  onSelect: (world: World) => void;
}

export function WorldRow({ world, active, onSelect }: WorldRowProps) {
  return (
    <Row onClick={() => onSelect(world)}>
      <EntityGlyph isWorld />
      <RowName>{getWorldName(world)}</RowName>
      {active && <RowMeta>inspecting</RowMeta>}
      <RowCount>{readEntityCount(world)}</RowCount>
    </Row>
  );
}
