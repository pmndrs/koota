import {
  getQueryName,
  getQueryTerms,
  type Query,
  readQueryArchetypes,
  readQueryEntities,
} from '../../../queries/queries';
import { queryRevision } from '../../../changes/revision';
import { useQueryHooks, useWorldVersion } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { PageBody, PageHeader, Section } from '../ui/page';
import { Empty, RowMeta } from '../ui/row';
import { PageTitle } from '../page-title';
import { ArchetypeList } from '../archetypes/archetype-list';
import { EntityList } from '../entities/entity-list';
import { HookSection } from '../hooks/hook-section';
import { TraitRow } from '../traits/trait-row';

/** One query: what it asks for, where it finds it and what it finds. */
export function QueryDetail({ query }: { query: Query }) {
  const world = useAppWorld();
  useWorldVersion(world, queryRevision);
  const name = getQueryName(world, query);
  const terms = getQueryTerms(world, query.parameters);
  const archetypes = readQueryArchetypes(world, query);
  const entities = readQueryEntities(world, query);

  return (
    <>
      <PageHeader>
        <PageTitle>{name}</PageTitle>
      </PageHeader>
      <PageBody>
        <Section label="Terms" meta={terms.length}>
          {terms.length === 0 && <Empty>{name}</Empty>}
          {terms.map(({ trait, use }, index) => (
            <TraitRow key={index} trait={trait}>
              {use && <RowMeta>{use}</RowMeta>}
            </TraitRow>
          ))}
        </Section>
        <Section label="Archetypes" meta={archetypes.length}>
          <ArchetypeList archetypes={archetypes} />
        </Section>
        <HookSection hooks={useQueryHooks(world, query)} />
        {/* A run takes the changes it finds, so what is left to show is what the last one took */}
        <Section label={query.isTracking ? 'Last run' : 'Entities'} meta={entities.length}>
          <EntityList entities={entities} />
        </Section>
      </PageBody>
    </>
  );
}
