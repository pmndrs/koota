import { type Archetype, getArchetypeName, getArchetypeTraits } from '../../model/archetypes';
import { readQueryArchetypes } from '../../model/queries';
import { getTraitColumns } from '../../model/trait-info';
import { useWorldQueries } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { ArchetypeIcon } from '../../ui/icons';
import { Page, Property, Section } from '../../ui/page';
import { Empty, RowIcon, RowMeta, RowValue } from '../../ui/row';
import { EntityList } from '../entities/entity-list';
import { QueryList } from '../queries/query-list';
import { TraitRow } from '../traits/trait-row';

/** One archetype: the traits it is made of, the queries that visit it and what is in it. */
export function ArchetypeDetail({ archetype }: { archetype: Archetype }) {
  const world = useWorld();
  const queries = useWorldQueries(world).filter((query) =>
    readQueryArchetypes(world, query).includes(archetype)
  );
  const traits = getArchetypeTraits(archetype);
  const { label, others, title } = getArchetypeName(world, archetype);
  const { id, entities, capacity } = archetype;

  return (
    <Page
      icon={
        <RowIcon>
          <ArchetypeIcon />
        </RowIcon>
      }
      title={label}
      tooltip={title}
      detail={others > 0 && <RowMeta>+{others}</RowMeta>}
    >
      <Section label="Metadata" summary={`id:${id} ${entities.length}/${capacity} rows`}>
        <Property label="ID">{id}</Property>
        <Property label="Rows used">{entities.length}</Property>
        <Property label="Rows reserved">{capacity}</Property>
      </Section>
      <Section label="Traits" count={traits.length}>
        {traits.length === 0 && <Empty>No table traits</Empty>}
        {traits.map((trait) => (
          <TraitRow key={trait.id} trait={trait}>
            <RowValue>{getTraitColumns(trait).join(', ')}</RowValue>
          </TraitRow>
        ))}
      </Section>
      <Section label="Queries" count={queries.length}>
        <QueryList queries={queries} />
      </Section>
      <Section label="Entities" count={entities.length}>
        <EntityList entities={entities} />
      </Section>
    </Page>
  );
}
