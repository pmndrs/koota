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
import { Page, Section } from '../../ui/page';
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
    <Page
      icon={
        <RowIcon>
          <QueryIcon />
        </RowIcon>
      }
      title={name}
      tooltip={name}
    >
      <Section label="Terms" count={terms.length}>
        {terms.length === 0 && <Empty>{name}</Empty>}
        {terms.map(({ trait, use }, index) => (
          <TraitRow key={index} trait={trait}>
            {use && <RowMeta>{use}</RowMeta>}
          </TraitRow>
        ))}
      </Section>
      <Section label="Archetypes" count={archetypes.length}>
        <ArchetypeList archetypes={archetypes} />
      </Section>
      {/* A run takes the changes it finds, so what is left to show is what the last one took */}
      <Section label={query.isTracking ? 'Last run' : 'Entities'} count={entities.length}>
        <EntityList entities={entities} />
      </Section>
    </Page>
  );
}
