import { type Archetype, getArchetypeName, getArchetypeTraits } from '../../../archetypes/archetypes';
import { hasObjects, readRowSize, readTableSize } from '../../../storage/memory';
import { readQueryArchetypes } from '../../../queries/queries';
import { getTraitColumns } from '../../../traits/trait-info';
import { useArchetypeRows, useArchetypeSparse, useWorldQueries } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Marks } from '../ui/bar';
import { formatAmount, formatCount } from '../ui/format-count';
import { formatSize } from '../ui/format-size';
import { Fact, PageBody, PageFacts, PageHeader, Section } from '../ui/page';
import { Empty, RowCount, RowValue } from '../ui/row';
import { PageTitle } from '../page-title';
import { EntityList } from '../entities/entity-list';
import { QueryList } from '../queries/query-list';
import { SparseInfo } from '../traits/sparse';
import { TraitRow } from '../traits/trait-row';
import { ArchetypeTable } from './archetype-table';

/** One archetype: the traits it is made of, those its entities have besides, and who visits it. */
export function ArchetypeDetail({ archetype }: { archetype: Archetype }) {
  const world = useAppWorld();
  useArchetypeRows([archetype]);
  const queries = useWorldQueries(world).filter((query) =>
    readQueryArchetypes(world, query).includes(archetype)
  );
  const traits = getArchetypeTraits(archetype);
  const sparse = useArchetypeSparse(world, archetype);
  const { entities, capacity } = archetype;
  const size = readTableSize(archetype);
  const rowSize = formatSize(readRowSize(archetype));
  const objects = hasObjects(archetype) ? ' and its objects' : '';

  return (
    <>
      <PageHeader>
        <PageTitle>{getArchetypeName(archetype)}</PageTitle>
      </PageHeader>
      <PageBody>
        <PageFacts>
          <Fact label="rows">{formatCount(entities.length)}</Fact>
          <Fact label="spare">{formatCount(capacity - entities.length)}</Fact>
          {size.bytes > 0 && (
            <Fact label="size" title={`Each row takes ${rowSize}${objects}`}>
              {formatSize(size)}
            </Fact>
          )}
        </PageFacts>
        {capacity > 0 && (
          <PageFacts>
            <Fact plain label="table">
              <ArchetypeTable archetype={archetype} />
            </Fact>
          </PageFacts>
        )}
        <Section label="Traits" meta={traits.length}>
          {traits.length === 0 && <Empty>No table traits</Empty>}
          {traits.map((trait) => (
            <TraitRow key={trait.id} trait={trait}>
              <RowValue>{getTraitColumns(trait).join(', ')}</RowValue>
            </TraitRow>
          ))}
        </Section>
        {sparse.length > 0 && (
          <Section label="Sparse" meta={sparse.length} info={<SparseInfo />}>
            {sparse.map(([trait, { count, shares }]) => (
              <TraitRow key={trait.id} trait={trait} bar={<Marks shares={shares} />}>
                <RowCount title={`${formatCount(count)} of ${formatAmount(entities.length, 'row')}`}>
                  {count}
                </RowCount>
              </TraitRow>
            ))}
          </Section>
        )}
        <Section label="Queries" meta={queries.length}>
          <QueryList queries={queries} />
        </Section>
        <Section label="Entities" meta={entities.length}>
          <EntityList entities={entities} />
        </Section>
      </PageBody>
    </>
  );
}
