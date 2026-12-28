import { getWorldEntity, getWorldName } from '../../../worlds/world-info';
import { getAppWorld } from '../app-world';
import { EntityTraitRows, EntityTraits } from '../entities/entity-traits';
import { followLingeringTraits } from '../entities/lingering-traits';
import { AddTrait } from '../entities/trait-picker';
import { PageTitle } from '../page-title';
import { PageActions, PageBody, PageHeader, SectionLabel } from '../ui/page';
import { Empty, RowMeta } from '../ui/row';
import { type Child, when } from '../ui/view';
import { WorldHooks } from './world-hooks';
import { WorldStorage } from './world-storage';

/**
 * The world: how it stores what is in it, and the traits it holds itself, unless `WorldTraits`
 * shows them beside it.
 */
export function WorldDetail(hasTraitsBeside: () => boolean): Child {
  const world = getAppWorld();
  const getEntity = () => getWorldEntity(world);
  const getEntityWithTraits = () => !hasTraitsBeside() && getEntity();

  return [
    PageHeader(
      {},
      PageTitle(getWorldName(world)),
      when(getEntityWithTraits, (entity) => PageActions(AddTrait(entity)))
    ),
    PageBody({}, () =>
      when(
        getEntity,
        () => [
          WorldStorage(),
          WorldHooks(),
          when(getEntityWithTraits, (entity) => EntityTraits(entity, 'World traits')),
        ],
        () => Empty('This world was destroyed')
      )
    ),
  ];
}

/** The traits that the world holds itself, on a page of their own. */
export function WorldTraits(): Child {
  const world = getAppWorld();
  return when(
    () => getWorldEntity(world),
    (entity) => {
      const traits = followLingeringTraits(entity);
      return [
        PageHeader(
          {},
          SectionLabel('World traits'),
          RowMeta(() => traits.list().length),
          PageActions(AddTrait(entity))
        ),
        PageBody({ keptAs: 'traits' }, () => EntityTraitRows(entity, traits)),
      ];
    }
  );
}
