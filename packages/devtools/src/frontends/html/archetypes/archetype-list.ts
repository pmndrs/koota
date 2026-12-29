import type { Trait } from '@koota/core';
import {
  type ArchetypeGroup,
  type ArchetypeNode,
  isLeaf,
  nestArchetypes,
  pickArchetypeGroups,
  readArchetypeGroups,
} from '../../../archetypes/archetype-groups';
import { type Archetype, getArchetypeTraits } from '../../../archetypes/archetypes';
import { ShowsArchetype } from '../../../navigation/traits';
import { readTableSize } from '../../../storage/memory';
import { findHolders } from '../../../storage/storage';
import { getTraitName } from '../../../traits/trait-info';
import { followList, followRows } from '../app-data';
import { getAppWorld } from '../app-world';
import { followPicked, getNavigation } from '../navigation';
import { Bar, Marks } from '../ui/bar';
import { Branch } from '../ui/branch';
import { Chip } from '../ui/chip';
import { h } from '../ui/element';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { UnfoldIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { derive, once, oncePerReading } from '../ui/refresh';
import { Row, RowIcon, RowKey, RowMeter } from '../ui/row';
import { type Child, when } from '../ui/view';
import { VirtualList } from '../ui/virtual-list';
import styles from './archetype-list.module.css';
import { ArchetypeNames } from './archetype-names';
import { createExpandedTables } from './expanded-tables';
import { followPassing, followSeenArchetypes } from './seen-archetypes';
import { listTreeRows, type Place } from './tree-rows';

type Item = TableItem | ToggleItem | { type: 'gap'; id: string };

interface TableItem {
  type: 'archetype';
  node: ArchetypeNode;
  place: Place | null;
}

/** Shows the rest of a kind. */
interface ToggleItem {
  type: 'toggle';
  id: string;
  count: number;
}

/** The rows of the archetypes, with a gap between one kind and the next. */
function listItems(
  groups: ArchetypeGroup[],
  archetypes: Archetype[],
  inUse: Archetype[],
  open: ReadonlySet<string>
): Item[] {
  return pickArchetypeGroups(groups, archetypes).flatMap((group, i): Item[] => {
    const { id, archetypes } = group;
    // A kind that is split over many starts with those in use, the largest first.
    const more = archetypes.length > 10 ? archetypes.length - 8 : 0;
    const isCut = more > 0 && !open.has(`more:${id}`);
    const byUse = [true, false].flatMap((isUsed) =>
      archetypes.filter((archetype) => inUse.includes(archetype) === isUsed)
    );
    const listed = isCut ? byUse.slice(0, 8) : archetypes;
    const rows = listTreeRows(nestArchetypes({ ...group, archetypes: listed }));
    return [
      ...(i > 0 ? [{ type: 'gap' as const, id: `gap:${id}` }] : []),
      ...rows.map((row): Item => ({ type: 'archetype', ...row })),
      ...(more > 0 ? [{ type: 'toggle' as const, id: `more:${id}`, count: more }] : []),
    ];
  });
}

interface ArchetypeListProps {
  archetypes: () => Archetype[];
  /** A sparse trait to show the entities of, in place of how full the tables are. */
  sparse?: Trait;
}

/**
 * Archetypes by the kind of entity they hold, each with how full its table is and how large next
 * to the others. The first of a path lists its traits and every step down names those it adds.
 */
export function ArchetypeList({ archetypes: read, sparse }: ArchetypeListProps): Child {
  const world = getAppWorld();
  const picked = followPicked(ShowsArchetype);
  const open = createKeptState<ReadonlySet<string>>('archetypes', new Set());
  const tables = createExpandedTables('list-traits');
  // They come with the fullest first. In an order that holds, the rows are not built again each time
  // that two of them trade places.
  const archetypes = followList(() => [...read()].sort((a, b) => a.id - b.id));
  const getGroups = oncePerReading(() => readArchetypeGroups(world));
  const getInUse = followSeenArchetypes(archetypes);
  const isPassing = followPassing(archetypes);
  // Entities that come and go at the end of a path have nowhere to move on to.
  const isPassthrough = (archetype: Archetype) =>
    isPassing(archetype) && !isLeaf(getGroups(), archetype);
  const getItems = derive(() => [getGroups(), archetypes(), getInUse(), open()], listItems);
  const getLargest = once(() => Math.max(1, ...archetypes().map(({ capacity }) => capacity)));

  const toggle = (id: string) => {
    const next = new Set(open());
    if (!next.delete(id)) next.add(id);
    open.set(next);
  };

  return VirtualList<Item>(
    {
      isUneven: true,
      items: getItems,
      keyOf: (item) => (item.type === 'archetype' ? item.node.archetype.id : item.id),
      emptyMessage: 'No archetypes',
      activeKey: () => picked()?.archetype.id,
    },
    (item, live) => {
      if (item.type === 'gap') return h('div', { style: { height: '7px' } });
      if (item.type === 'toggle') {
        const { id } = item;
        return ToggleRow({
          count: () => (live() as ToggleItem).count,
          open: () => open().has(id),
          onclick: () => toggle(id),
        });
      }
      // An item is another one once the archetype has another place among the others.
      return when(live as () => TableItem, (item) =>
        TableRow({ ...item, getLargest, isPassthrough, sparse, tables })
      );
    }
  );
}

interface TableRowProps extends Pick<TableItem, 'node' | 'place'> {
  /** The most rows that any of the tables has room for. */
  getLargest: () => number;
  /** Whether entities only stop there on the way to an archetype below it. */
  isPassthrough: (archetype: Archetype) => boolean;
  tables: ReturnType<typeof createExpandedTables>;
  sparse?: Trait;
}

function TableRow(props: TableRowProps): HTMLElement {
  const { node, place, getLargest, sparse, tables } = props;
  const { archetype, names, children } = node;
  const { entities, capacity } = archetype;
  const { openArchetype } = getNavigation();
  const picked = followPicked(ShowsArchetype);
  const getHolders = sparse && followHolders(archetype, sparse, getLargest);

  const isPassthrough = once(() => props.isPassthrough(archetype));
  const countRows = () => entities.length;
  const count = getHolders ? () => getHolders().count : countRows;
  const describe = () => {
    const rows = formatAmount(countRows(), 'row');
    if (getHolders) return `${formatCount(count())} of ${rows}`;
    const spare = formatAmount(capacity - countRows(), 'spare row');
    return withSize(spare, readTableSize(archetype));
  };
  const bar = getHolders
    ? Marks(
        () => getHolders().shares,
        () => countRows() / capacity
      )
    : Bar({ used: countRows, capacity });

  const open = () => tables.expanded().has(archetype.id);
  const title = getArchetypeTraits(archetype).map(getTraitName).join(', ') || 'No table traits';

  return Row(
    {
      tall: true,
      active: () => archetype === picked()?.archetype,
      title,
      'aria-label': () => `${title}, ${isPassthrough() ? 'passthru' : formatAmount(count(), 'row')}`,
      onclick: () => openArchetype(archetype),
    },
    Branch({
      levels: place?.levels ?? [],
      isNext: place?.isNext,
      hasChildren: children.length > 0,
      isFilled: () => count() > 0 && !isPassthrough(),
      isPassthrough,
      isSparse: sparse !== undefined,
    }),
    h(
      'span',
      { class: styles.table },
      ArchetypeNames({
        names,
        isAdded: place !== null,
        isQuiet: () => count() === 0 || isPassthrough(),
        open,
        onToggle: () => tables.toggle(archetype.id),
      }),
      when(
        isPassthrough,
        () =>
          h(
            'span',
            {
              class: styles.passthrough,
              title: 'Entities move on from here so quickly that the panel never finds one',
            },
            'passthru'
          ),
        () =>
          RowMeter({
            bar,
            length: () => capacity / getLargest(),
            count,
            most: getLargest,
            title: describe,
          })
      )
    )
  );
}

/** The entities of an archetype that have a sparse trait, along a bar as long as its table. */
function followHolders(archetype: Archetype, trait: Trait, getLargest: () => number) {
  const world = getAppWorld();
  const getRows = followRows(world, () => [archetype], trait);
  return derive(
    () => [getLargest(), getRows()],
    (largest) => {
      const { entities } = archetype;
      return findHolders(world, entities, entities.length / largest, [trait]);
    }
  );
}

interface ToggleRowProps {
  count: () => number;
  open: () => boolean;
  onclick: () => void;
}

function ToggleRow({ count, open, onclick }: ToggleRowProps): HTMLElement {
  return Row(
    { 'aria-expanded': open, onclick },
    RowIcon(UnfoldIcon(open)),
    RowKey(() => (open() ? 'show less' : 'show more')),
    Chip(count)
  );
}
