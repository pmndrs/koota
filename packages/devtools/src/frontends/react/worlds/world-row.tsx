import type { Entity } from '@koota/core';
import { useTarget, useWorld } from '@koota/react';
import { readEntityCount } from '../../../entities/membership';
import { useLive } from '../use-app-data';
import { useNavigation } from '../use-navigation';
import { getWorldName } from '../../../worlds/world-info';
import { AppWorld, Inspects } from '../../../worlds/traits';
import { EntityGlyph } from '../entities/entity-glyph';
import { Row, RowCount, RowMeta, RowName } from '../ui/row';
import { usePanel } from '../use-panel';

/** A world of the app, by the entity the devtools have for it. */
export function WorldRow({ appWorld }: { appWorld: Entity }) {
  const world = useWorld();
  const { openWorld } = useNavigation();
  const app = world.get(appWorld, AppWorld)!;

  return (
    <Row onClick={() => openWorld(appWorld)}>
      <EntityGlyph isWorld />
      <RowName>{getWorldName(app)}</RowName>
      {useTarget(usePanel(), Inspects) === appWorld && <RowMeta>inspecting</RowMeta>}
      <RowCount>{useLive(() => readEntityCount(app))}</RowCount>
    </Row>
  );
}
