import { getWorldEntity, getWorldName } from '../../../worlds/world-info';
import { EntityTraits } from '../entities/entity-traits';
import { AddTrait } from '../entities/trait-picker';
import { PageTitle } from '../page-title';
import { PageActions, PageBody, PageHeader } from '../ui/page';
import { Empty } from '../ui/row';
import { useAppWorld } from '../use-app-world';
import { WorldStorage } from './world-storage';
import { WorldSubscriptions } from './world-subscriptions';

/** The world: how it stores what is in it, and the traits it holds itself. */
export function WorldDetail() {
  const world = useAppWorld();
  const worldEntity = getWorldEntity(world);

  return (
    <>
      <PageHeader>
        <PageTitle>{getWorldName(world)}</PageTitle>
        {worldEntity !== null && (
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
            <WorldSubscriptions />
            <EntityTraits entity={worldEntity} label="World traits" />
          </>
        )}
      </PageBody>
    </>
  );
}
