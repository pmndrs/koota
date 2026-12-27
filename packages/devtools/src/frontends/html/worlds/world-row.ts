import type { Entity } from '@koota/core';
import { readEntityCount } from '../../../entities/membership';
import { getPanel } from '../../../panel/panel';
import { AppWorld, Inspects } from '../../../worlds/traits';
import { getWorldName } from '../../../worlds/world-info';
import { EntityGlyph } from '../entities/entity-glyph';
import { getNavigation } from '../navigation';
import { getDevtools } from '../panel';
import { Row, RowCount, RowMeta, RowName } from '../ui/row';
import { when } from '../ui/view';

/** A world of the app, by the entity the devtools have for it. */
export function WorldRow(appWorld: Entity): HTMLElement {
  const world = getDevtools();
  const panel = getPanel(world);
  const { openWorld } = getNavigation();
  const app = world.get(appWorld, AppWorld)!;

  return Row(
    { onclick: () => openWorld(appWorld) },
    EntityGlyph(true),
    RowName(getWorldName(app)),
    when(
      () => world.targetFor(panel, Inspects) === appWorld,
      () => RowMeta('inspecting')
    ),
    RowCount(() => readEntityCount(app))
  );
}
