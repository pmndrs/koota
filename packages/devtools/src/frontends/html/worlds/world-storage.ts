import { type Archetype } from '../../../archetypes/archetypes';
import { sumSizes } from '../../../storage/memory';
import { readSparseTraits, readTables } from '../../../storage/storage';
import { ArchetypeList } from '../archetypes/archetype-list';
import { followList, followStorageSizes } from '../app-data';
import { getAppWorld } from '../app-world';
import { SparseInfo } from '../traits/sparse';
import { formatCount } from '../ui/format-count';
import { formatSize } from '../ui/format-size';
import { Info, InfoNote, InfoText } from '../ui/info';
import { Fact, PageFacts, Section } from '../ui/page';
import { once } from '../ui/refresh';
import { type Child, when } from '../ui/view';
import { SparseList } from './sparse-list';
import { StorageStrip } from './storage-strip';
import { WorldChurn } from './world-churn';

/**
 * How the world stores its entities: in short, as a diagram of the tables, and then the tables, the
 * sparse traits and the traits that may become sparse one by one.
 */
export function WorldStorage(): Child {
  const world = getAppWorld();
  const tables = followList(() => readTables(world));
  const sparse = followList(() => readSparseTraits(world));

  return [
    PageFacts(
      Fact('id', world.id),
      TablesFact(tables),
      Fact('sparse', () => formatCount(sparse().length), {
        title: 'Traits kept by entity id, outside of the tables',
      }),
      SizeFact()
    ),
    PageFacts(Fact('storage', StorageStrip(), { plain: true })),
    Section(
      { label: 'Tables', meta: () => tables().length, info: TableInfo(), defaultOpen: false },
      () => ArchetypeList({ archetypes: tables })
    ),
    when(
      () => sparse().length > 0,
      () =>
        Section(
          { label: 'Sparse', meta: () => sparse().length, info: SparseInfo(), defaultOpen: false },
          () => SparseList(sparse)
        )
    ),
    WorldChurn(),
  ];
}

function TablesFact(tables: () => Archetype[]): Child {
  const countEmpty = once(() => tables().filter(({ entities }) => entities.length === 0).length);
  return Fact('tables', () => formatCount(tables().length), {
    title: () => (countEmpty() > 0 ? `${formatCount(countEmpty())} of them empty` : undefined),
  });
}

function SizeFact(): Child {
  const sizes = followStorageSizes(getAppWorld());
  const getSize = () => sumSizes([sizes().tables, sizes().sparse]);
  const describe = () => {
    const { tables, sparse } = sizes();
    if (sparse.bytes === 0) return undefined;
    return `${formatSize(tables)} in tables, ${formatSize(sparse)} sparse`;
  };

  return when(
    () => getSize().bytes > 0,
    () => Fact('size', () => formatSize(getSize()), { title: describe })
  );
}

function TableInfo(): Child {
  return Info('About tables', () => [
    InfoText(
      'Entities with the same traits share a table. It is fast to query, but adding or removing a ',
      'trait moves the entity.'
    ),
    InfoNote('Blue is in use, grey is spare room.'),
  ]);
}
