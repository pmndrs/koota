import { getWorldEntity, getWorldName } from '../../../worlds/world-info';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityTraits } from '../entities/entity-traits';
import { AddTrait } from '../entities/trait-picker';
import { PageActions, PageHeader, PageTitle } from '../ui/page';
import { Empty } from '../ui/row';
import { useAppWorld } from '../use-app-world';
import { WorldStorage } from './world-storage';

/** The world: how it stores what is in it, and the traits it holds itself. */
export function WorldDetail() {
  const world = useAppWorld();
  const worldEntity = getWorldEntity(world);

  return (
    <>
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
    </>
  );
}
