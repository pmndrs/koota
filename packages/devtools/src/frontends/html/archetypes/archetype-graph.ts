import { compareTraits, linkArchetypes } from '../../../archetypes/archetype-links';
import { type Archetype, readRowsVersion } from '../../../archetypes/archetypes';
import type { LinkDraft, NodeDraft } from '../../../graph/actions';
import { NodeId } from '../../../graph/traits';
import { ShowsArchetype } from '../../../navigation/traits';
import { readTableSize } from '../../../storage/memory';
import { getTraitName } from '../../../traits/trait-info';
import { type CardRow, measureCard } from '../../webgpu/measure-card';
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
import { createExpandedTables } from './expanded-tables';
import { followSeenArchetypes } from './seen-archetypes';

function describeRoom(archetype: Archetype) {
  const spare = archetype.capacity - archetype.entities.length;
  const rows = formatAmount(archetype.entities.length, 'row');
  const text = spare > 0 ? `${rows}, ${formatAmount(spare, 'spare row')}` : rows;
  return withSize(text, readTableSize(archetype));
}

function describeMore({ expanded, hidden }: { expanded: boolean; hidden: number }) {
  return expanded ? 'Show fewer traits' : `Show ${formatAmount(hidden, 'more trait')}`;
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
  const { expanded, toggle } = createExpandedTables('graph-traits');

  const linked = derive(
    () => [getInUse()],
    (inUse) => linkArchetypes(world, inUse)
  );
  const getTables = derive(
    () => [linked(), expanded()],
    (tables, open) =>
      tables.map((table) => {
        const rows = compareTraits(table).map(({ trait, kind }): CardRow => ({
          id: trait.id,
          name: getTraitName(trait),
          kind,
        }));
        return { ...table, ...measureCard(rows, open.has(table.archetype.id)) };
      })
  );
  const getLinks = derive(
    () => [getTables()],
    (tables) =>
      tables.flatMap(({ archetype, links, rows, full }) =>
        links.map(({ from, added, removed }): LinkDraft => {
          const about = added[0] ?? removed[0];
          return {
            id: `${from.id}>${archetype.id}`,
            from: String(from.id),
            to: String(archetype.id),
            end: (full?.rows ?? rows).find(({ id }) => id === about.id)?.y ?? 12.5,
          };
        })
      )
  );
  /** Another number once a row of any table has come or gone. */
  const getVersion = () => readRowsVersion(getInUse());
  const getDraft = derive(
    () => [getTables(), getLinks(), matches(), picked()?.archetype, getVersion()],
    (tables, links, matches, picked): GraphDraft => {
      const largest = Math.max(1, ...tables.map(({ archetype }) => archetype.capacity));
      const nodes = tables.map(({ archetype, rows, full, more, ...size }): NodeDraft => {
        const { entities, capacity } = archetype;
        const about = Card({
          used: entities.length / largest,
          room: capacity / largest,
          label: formatCount(entities.length),
          capacityLabel: `/${formatCount(capacity)}`,
          emptyLabel: 'No table traits',
          title: describeRoom(archetype),
          rows,
          full,
          more,
          moreTitle: more ? describeMore(more) : '',
        });
        const isQuiet = !matches.includes(archetype);
        const isPicked = archetype === picked;
        const { width, height, folded } = size;
        return { id: String(archetype.id), width, height, folded, about, isQuiet, isPicked };
      });
      return { nodes, links };
    }
  );

  return GraphView(
    {
      draft: getDraft,
      layout: { leads: 'right', gap: 13, rankGap: 28 },
      onPick: (node, _, part) => {
        const id = devtools.targetFor(node, NodeId);
        const archetype = getInUse().find((archetype) => String(archetype.id) === id);
        if (archetype === undefined) return;
        if (part === 'more') toggle(archetype.id);
        else openArchetype(archetype);
      },
    },
    () => Empty('No archetypes')
  );
}
