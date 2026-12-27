import type { Entity } from '@koota/core';
import { getWorldEntity, getWorldName } from '../../../worlds/world-info';
import { EntityTraitRows, EntityTraits } from '../entities/entity-traits';
import { AddTrait } from '../entities/trait-picker';
import { PageTitle } from '../page-title';
import { PageActions, PageBody, PageHeader, SectionLabel } from '../ui/page';
import { Empty, RowMeta } from '../ui/row';
import { useEntityTraits, useLive } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { WorldHooks } from './world-hooks';
import { WorldStorage } from './world-storage';

interface WorldDetailProps {
  /** Leaves out the traits of the world, which `WorldTraits` shows beside it. */
  hasTraitsBeside: boolean;
}

/** The world: how it stores what is in it, and the traits it holds itself. */
export function WorldDetail({ hasTraitsBeside }: WorldDetailProps) {
  const world = useAppWorld();
  const worldEntity = useLive(() => getWorldEntity(world));

  return (
    <>
      <PageHeader>
        <PageTitle>{getWorldName(world)}</PageTitle>
        {worldEntity !== null && !hasTraitsBeside && (
          <PageActions>
            <AddTrait entity={worldEntity} />
          </PageActions>
        )}
      </PageHeader>
      <PageBody>
        {worldEntity === null ? (
          <Empty>This world was destroyed</Empty>
        ) : (
          <>
            <WorldStorage />
            <WorldHooks />
            {!hasTraitsBeside && <EntityTraits entity={worldEntity} label="World traits" />}
          </>
        )}
      </PageBody>
    </>
  );
}

function TraitCount({ entity }: { entity: Entity }) {
  return useEntityTraits(useAppWorld(), entity).length;
}

/** The traits that the world holds itself, on a page of their own. */
export function WorldTraits() {
  const world = useAppWorld();
  const worldEntity = useLive(() => getWorldEntity(world));
  if (worldEntity === null) return null;

  return (
    <>
      <PageHeader>
        <SectionLabel>World traits</SectionLabel>
        <RowMeta>
          <TraitCount entity={worldEntity} />
        </RowMeta>
        <PageActions>
          <AddTrait entity={worldEntity} />
        </PageActions>
      </PageHeader>
      <PageBody keptAs="traits">
        <EntityTraitRows entity={worldEntity} />
      </PageBody>
    </>
  );
}
