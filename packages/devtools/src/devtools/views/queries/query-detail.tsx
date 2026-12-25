import {
  getQueryName,
  getQueryTerms,
  type Query,
  readQueryArchetypes,
  readQueryEntities,
} from '../../model/queries';
import { useWorldQueries } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { QueryIcon } from '../../ui/icons';
import { PageHeader, PageTitle, Section } from '../../ui/page';
import { Empty, RowIcon, RowMeta } from '../../ui/row';
import { ArchetypeList } from '../archetypes/archetype-list';
import { EntityList } from '../entities/entity-list';
import { TraitRow } from '../traits/trait-row';

/** One query: what it asks for, where it finds it and what it finds. */
export function QueryDetail({ query }: { query: Query }) {
  const world = useWorld();
  useWorldQueries(world);
  const name = getQueryName(world, query);
  const terms = getQueryTerms(world, query.parameters);
  const archetypes = readQueryArchetypes(world, query);
  const entities = readQueryEntities(world, query);

  return (
    <>
      <PageHeader>
        <RowIcon>
          <QueryIcon />
        </RowIcon>
        <PageTitle title={name}>{name}</PageTitle>
      </PageHeader>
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
      {/* A run takes the changes it finds, so what is left to show is what the last one took */}
      <Section label={query.isTracking ? 'Last run' : 'Entities'} meta={entities.length}>
        <EntityList entities={entities} />
      </Section>
    </>
  );
}
