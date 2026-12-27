import type { Trait } from '@koota/core';
import { type Archetype, getArchetypeName, getArchetypeTraits } from '../../../archetypes/archetypes';
import { readQueryArchetypes } from '../../../queries/queries';
import { hasObjects, readRowSize, readTableSize } from '../../../storage/memory';
import type { Holders } from '../../../storage/storage';
import { getTraitColumns } from '../../../traits/trait-info';
import { followArchetypeSparse, followQueries } from '../app-data';
import { getAppWorld } from '../app-world';
import { EntityList } from '../entities/entity-list';
import { PageTitle } from '../page-title';
import { QueryList } from '../queries/query-list';
import { SparseInfo } from '../traits/sparse';
import { TraitRow } from '../traits/trait-row';
import { Marks } from '../ui/bar';
import { formatAmount, formatCount } from '../ui/format-count';
import { formatSize } from '../ui/format-size';
import { Fact, PageBody, PageFacts, PageHeader, Section } from '../ui/page';
import { derive, once } from '../ui/refresh';
import { Empty, RowCount, RowValue } from '../ui/row';
import { type Child, each, when } from '../ui/view';
import { ArchetypeTable } from './archetype-table';

/** One archetype: the traits it is made of, those its entities have besides, and who visits it. */
export function ArchetypeDetail(archetype: Archetype): Child {
  const world = getAppWorld();
  const traits = getArchetypeTraits(archetype);
  const sparse = followArchetypeSparse(world, archetype);
  const queries = followQueries(world);
  const getQueries = once(() =>
    queries().filter((query) => readQueryArchetypes(world, query).includes(archetype))
  );
  const countRows = () => archetype.entities.length;
  const getEntities = derive(
    () => [archetype.version],
    () => [...archetype.entities]
  );
  const getSize = () => formatSize(readTableSize(archetype));
  const describeRow = () =>
    `Each row takes ${formatSize(readRowSize(archetype))}${hasObjects(archetype) ? ' and its objects' : ''}`;

  return [
    PageHeader({}, PageTitle(getArchetypeName(archetype))),
    PageBody({}, () => [
      PageFacts(
        Fact('rows', () => formatCount(countRows())),
        Fact('spare', () => formatCount(archetype.capacity - countRows())),
        when(
          () => getSize() !== '',
          () => Fact('size', getSize, { title: describeRow })
        )
      ),
      when(
        () => archetype.capacity > 0,
        () => PageFacts(Fact('table', ArchetypeTable(archetype), { plain: true }))
      ),

      Section({ label: 'Traits', meta: traits.length }, () =>
        traits.length === 0
          ? Empty('No table traits')
          : traits.map((trait) =>
              TraitRow(
                { trait },
                RowValue(() => getTraitColumns(trait).join(', '))
              )
            )
      ),

      when(
        () => sparse().length > 0,
        () =>
          Section({ label: 'Sparse', meta: () => sparse().length, info: SparseInfo() }, () =>
            each(
              sparse,
              ([trait]) => trait,
              ([trait], entry) => SparseRow(trait, () => entry()[1], countRows)
            )
          )
      ),

      Section({ label: 'Queries', meta: () => getQueries().length }, () => QueryList(getQueries)),
      Section({ label: 'Entities', meta: countRows }, () => EntityList({ entities: getEntities })),
    ]),
  ];
}

function SparseRow(trait: Trait, holders: () => Holders, countRows: () => number): HTMLElement {
  return TraitRow(
    { trait, bar: Marks(() => holders().shares) },
    RowCount(() => holders().count, {
      title: () => `${formatCount(holders().count)} of ${formatAmount(countRows(), 'row')}`,
    })
  );
}
