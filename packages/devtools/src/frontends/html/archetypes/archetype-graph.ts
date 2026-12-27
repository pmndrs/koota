import { linkArchetypes } from '../../../archetypes/archetype-links';
import type { Archetype } from '../../../archetypes/archetypes';
import type { LinkDraft, NodeDraft } from '../../../graph/actions';
import { ShowsArchetype } from '../../../navigation/traits';
import { readTableSize } from '../../../storage/memory';
import { getRowY, listAllRows, listRows, measureCard } from '../../webgpu/cards';
import { Card } from '../../webgpu/traits';
import { getAppWorld } from '../app-world';
import { type GraphDraft, GraphView } from '../graph/graph-view';
import { followPicked, getNavigation } from '../navigation';
import { getDevtools } from '../panel';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { derive } from '../ui/refresh';
import { Empty } from '../ui/row';
import type { Child } from '../ui/view';
import { followSeenArchetypes } from './seen-archetypes';

function describeRoom(archetype: Archetype) {
  const spare = archetype.capacity - archetype.entities.length;
  const rows = formatAmount(archetype.entities.length, 'row');
  const text = spare > 0 ? `${rows}, ${formatAmount(spare, 'spare row')}` : rows;
  return withSize(text, readTableSize(archetype));
}

interface ArchetypeGraphProps {
  archetypes: () => Archetype[];
  /** The ones that stand out from the others. */
  matches: () => Archetype[];
}

/**
 * The tables in use as cards, laid out like the schema of a database. A line leads to a table with
 * the same traits except for what its card names, and ends on that row. It does not say that
 * entities went that way, which koota keeps no count of.
 */
export function ArchetypeGraph({ archetypes, matches }: ArchetypeGraphProps): Child {
  const world = getAppWorld();
  const devtools = getDevtools();
  const { openArchetype } = getNavigation();
  const picked = followPicked(ShowsArchetype);
  const getInUse = followSeenArchetypes(archetypes);

  const getTables = derive(
    () => [getInUse()],
    (inUse) =>
      linkArchetypes(world, inUse).map((table) => {
        const rows = listRows(table);
        return { ...table, rows, allRows: listAllRows(table, rows), ...measureCard(rows) };
      })
  );
  const getLinks = derive(
    () => [getTables()],
    (tables) =>
      tables.flatMap(({ archetype, links, rows }) =>
        links.map(({ from, added, removed }): LinkDraft => {
          const about = added[0] ?? removed[0];
          return {
            id: `${from.id}>${archetype.id}`,
            from: String(from.id),
            to: String(archetype.id),
            end: getRowY(rows.findIndex(({ trait }) => trait === about)),
          };
        })
      )
  );
  /** Another number once a row of any table has come or gone. */
  const getVersion = () => getInUse().reduce((sum, { version }) => sum + version, 0);
  const getDraft = derive(
    () => [getTables(), getLinks(), matches(), picked()?.archetype, getVersion()],
    (tables, links, matches, picked): GraphDraft => {
      const nodes = tables.map(({ archetype, rows, allRows, width, height }): NodeDraft => {
        const { entities, capacity } = archetype;
        const about = Card({
          archetype,
          used: capacity > 0 ? entities.length / capacity : 0,
          label: formatCount(entities.length),
          title: describeRoom(archetype),
          rows,
          allRows,
        });
        const isQuiet = !matches.includes(archetype);
        const isPicked = archetype === picked;
        return { id: String(archetype.id), width, height, about, isQuiet, isPicked };
      });
      return { nodes, links };
    }
  );

  return GraphView(
    {
      draft: getDraft,
      layout: { leads: 'right', gap: 7, rankGap: 20 },
      onPick: (node) => openArchetype(devtools.get(node, Card)!.archetype),
    },
    () => Empty('No archetypes')
  );
}
