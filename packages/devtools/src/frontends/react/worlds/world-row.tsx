import type { Entity } from '@koota/core';
import { useActions, useWorld } from '@koota/react';
import { readEntityCount } from '../../../entities/membership';
import { navigationActions } from '../../../navigation/actions';
import { getWorldName } from '../../../worlds/world-info';
import { AppWorld, Inspects } from '../../../worlds/traits';
import { EntityGlyph } from '../entities/entity-glyph';
import { Row, RowCount, RowMeta, RowName } from '../ui/row';
import { usePanel } from '../use-panel';

/** A world of the app, by the entity the devtools have for it. */
export function WorldRow({ appWorld }: { appWorld: Entity }) {
  const world = useWorld();
  const { openWorld } = useActions(navigationActions);
  const app = world.get(appWorld, AppWorld)!;

  return (
    <Row onClick={() => openWorld(appWorld)}>
      <EntityGlyph isWorld />
      <RowName>{getWorldName(app)}</RowName>
      {world.has(usePanel(), Inspects(appWorld)) && <RowMeta>inspecting</RowMeta>}
      <RowCount>{readEntityCount(app)}</RowCount>
    </Row>
  );
}
