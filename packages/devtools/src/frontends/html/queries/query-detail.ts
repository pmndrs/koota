import { queryRevision } from '../../../changes/revision';
import {
  getQueryName,
  getQueryTerms,
  type Query,
  readQueryArchetypes,
  readQueryEntities,
} from '../../../queries/queries';
import { followQueryHooks, followVersion } from '../app-data';
import { getAppWorld } from '../app-world';
import { ArchetypeList } from '../archetypes/archetype-list';
import { EntityList } from '../entities/entity-list';
import { HookSection } from '../hooks/hook-section';
import { PageTitle } from '../page-title';
import { TraitRow } from '../traits/trait-row';
import { PageBody, PageHeader, Section } from '../ui/page';
import { derive } from '../ui/refresh';
import { Empty, RowMeta } from '../ui/row';
import type { Child } from '../ui/view';

/** One query: what it asks for, where it finds it and what it finds. */
export function QueryDetail(query: Query): Child {
  const world = getAppWorld();
  const getName = () => getQueryName(world, query);
  const getVersion = followVersion(world, queryRevision);
  const terms = derive(
    () => [getVersion()],
    () => getQueryTerms(world, query.parameters)
  );
  const archetypes = derive(
    () => [getVersion()],
    () => readQueryArchetypes(world, query)
  );
  const entities = derive(
    () => [getVersion()],
    () => readQueryEntities(world, query)
  );

  return [
    PageHeader({}, PageTitle(getName)),
    PageBody({}, () => [
      Section({ label: 'Terms', meta: terms().length }, () =>
        terms().length === 0
          ? Empty(getName)
          : terms().map(({ trait, use }, i) =>
              TraitRow({ trait }, use && RowMeta(() => terms()[i].use))
            )
      ),
      Section({ label: 'Archetypes', meta: () => archetypes().length }, () =>
        ArchetypeList({ archetypes })
      ),
      HookSection(followQueryHooks(world, query)),
      // A run takes the changes it finds, so what is left to show is what the last one took.
      Section(
        { label: query.isTracking ? 'Last run' : 'Entities', meta: () => entities().length },
        () => EntityList({ entities })
      ),
    ]),
  ];
}
