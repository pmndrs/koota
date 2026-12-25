import type { World } from '@koota/core';
import { getWorldEntity, getWorldName } from '../../model/entity-info';
import { WorldProvider } from '../../state/use-world';
import { PageActions, PageHeader, PageTitle } from '../../ui/page';
import { Empty } from '../../ui/row';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityTraits } from '../entities/entity-traits';
import { AddTrait } from '../entities/trait-picker';
import { WorldStorage } from './world-storage';

/** One world: how it stores what is in it, and the traits it holds itself. */
export function WorldDetail({ world }: { world: World }) {
  const worldEntity = getWorldEntity(world);

  return (
    <WorldProvider value={world}>
      <PageHeader>
        <EntityGlyph isWorld />
        <PageTitle>{getWorldName(world)}</PageTitle>
        {worldEntity !== null && (
          <PageActions>
            <AddTrait entity={worldEntity} />
          </PageActions>
        )}
      </PageHeader>
      {worldEntity === null ? (
        <Empty>This world was destroyed</Empty>
      ) : (
        <>
          <WorldStorage />
          <EntityTraits entity={worldEntity} label="World traits" />
        </>
      )}
    </WorldProvider>
  );
}
