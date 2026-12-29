import { type Archetype, getArchetypeName, getArchetypeTraits } from '../../../archetypes/archetypes';
import { readQueryArchetypes } from '../../../queries/queries';
import { hasObjects, readRowSize, readTableSize } from '../../../storage/memory';
import { followQueries } from '../app-data';
import { getAppWorld } from '../app-world';
import { EntityList } from '../entities/entity-list';
import { PageTitle } from '../page-title';
import { QueryList } from '../queries/query-list';
import { TraitRow } from '../traits/trait-row';
import { formatCount } from '../ui/format-count';
import { formatSize } from '../ui/format-size';
import { Fact, PageBody, PageFacts, PageHeader, Section } from '../ui/page';
import { derive, once } from '../ui/refresh';
import { Empty } from '../ui/row';
import { type Child, when } from '../ui/view';
import { ArchetypeTable } from './archetype-table';

/** One archetype: the traits it is made of, the queries that visit it and the entities in it. */
export function ArchetypeDetail(archetype: Archetype): Child {
  const world = getAppWorld();
  const traits = getArchetypeTraits(archetype);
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
        traits.length === 0 ? Empty('No table traits') : traits.map((trait) => TraitRow({ trait }))
      ),

      Section({ label: 'Queries', meta: () => getQueries().length, defaultOpen: false }, () =>
        QueryList(getQueries)
      ),
      Section({ label: 'Entities', meta: countRows }, () => EntityList({ entities: getEntities })),
    ]),
  ];
}
