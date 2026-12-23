import type { World } from '@koota/core';
import { getWorldName } from '../../model/entity-info';
import { readEntityCount } from '../../model/membership';
import { useSend } from '../../state/use-nav';
import { Row, RowCount, RowMeta, RowName } from '../../ui/row';
import { EntityGlyph } from '../entities/entity-glyph';

interface WorldRowProps {
  world: World;
  active: boolean;
}

export function WorldRow({ world, active }: WorldRowProps) {
  const send = useSend();

  return (
    <Row onClick={() => send({ type: 'open-world', world })}>
      <EntityGlyph isWorld />
      <RowName>{getWorldName(world)}</RowName>
      {active && <RowMeta>inspecting</RowMeta>}
      <RowCount>{readEntityCount(world)}</RowCount>
    </Row>
  );
}
