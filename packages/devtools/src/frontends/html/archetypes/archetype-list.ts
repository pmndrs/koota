import type { Trait } from '@koota/core';
import {
  type ArchetypeGroup,
  type ArchetypeNode,
  nestArchetypes,
  pickArchetypeGroups,
  readArchetypeGroups,
} from '../../../archetypes/archetype-groups';
import { type Archetype, getArchetypeTraits } from '../../../archetypes/archetypes';
import { membershipRevision } from '../../../changes/revision';
import { ShowsArchetype } from '../../../navigation/traits';
import { readTableSize } from '../../../storage/memory';
import { findHolders } from '../../../storage/storage';
import { getTraitName } from '../../../traits/trait-info';
import { followVersion } from '../app-data';
import { getAppWorld } from '../app-world';
import { followPicked, getIsBesidePage, getNavigation } from '../navigation';
import { Bar, Marks } from '../ui/bar';
import { Branch } from '../ui/branch';
import { Chip } from '../ui/chip';
import { h } from '../ui/element';
import { formatAmount, formatCount } from '../ui/format-count';
import { withSize } from '../ui/format-size';
import { UnfoldIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { derive, once, oncePerReading } from '../ui/refresh';
import { Row, RowCount, RowIcon, RowKey, RowName, RowStack } from '../ui/row';
import { type Child, when } from '../ui/view';
import { VirtualList } from '../ui/virtual-list';
import { followSeenArchetypes } from './seen-archetypes';

type Item = TableItem | ToggleItem | { type: 'gap'; id: string };

interface TableItem {
  type: 'archetype';
  node: ArchetypeNode;
  place: Place | null;
}

/** Shows more of the list. */
interface ToggleItem {
  type: 'toggle';
  id: string;
  label: string;
  count: number;
}

/** Where a row hangs in the tree above it. See `Branch`. The first of a path has none. */
interface Place {
  levels: boolean[];
  isNext: boolean;
}

/** An archetype and all below it side by side, each with everything it adds. */
function flatten({ children, ...node }: ArchetypeNode): ArchetypeNode[] {
  const below = children.map((child) => ({ ...child, names: [...node.names, ...child.names] }));
  return [{ ...node, children: [] }, ...below.flatMap(flatten)];
}

/** The rows of a tree. A path goes straight down and steps to the side only where it parts. */
function listPaths(paths: ArchetypeNode[]): Item[] {
  const items: Item[] = [];
  const list = (nodes: ArchetypeNode[], levels: boolean[]) => {
    const isNext = nodes.length === 1;
    // A fourth step would leave no room for the names.
    const rows = !isNext && levels.length === 2 ? nodes.flatMap(flatten) : nodes;
    rows.forEach((node, i) => {
      const place = { levels: isNext ? levels : [...levels, i < rows.length - 1], isNext };
      items.push({ type: 'archetype', node, place });
      list(node.children, place.levels);
    });
  };
  for (const node of paths) {
    items.push({ type: 'archetype', node, place: null });
    list(node.children, []);
  }
  return items;
}

/** The rows of the archetypes, those in use before those that nothing is in. */
function listItems(
  { stored, unused }: ReturnType<typeof readArchetypeGroups>,
  archetypes: Archetype[],
  inUse: Archetype[],
  open: ReadonlySet<string>
): Item[] {
  const listGroup = (group: ArchetypeGroup): Item[] => {
    const { archetypes } = group;
    const id = `smaller:${archetypes[0].id}`;
    // A kind that is split over many starts with the largest of them.
    const smaller = archetypes.length > 10 ? archetypes.length - 8 : 0;
    const isOpen = smaller === 0 || open.has(id);
    const listed = isOpen ? archetypes : archetypes.slice(0, 8);
    const paths = listPaths(nestArchetypes({ ...group, archetypes: listed }));
    if (smaller === 0) return paths;
    return [...paths, { type: 'toggle', id, label: 'smaller', count: smaller }];
  };

  const empty = archetypes.filter((archetype) => !inUse.includes(archetype));
  const items = pickArchetypeGroups(stored, inUse).flatMap(listGroup);
  if (empty.length > 0) {
    if (items.length > 0) items.push({ type: 'gap', id: 'gap' });
    items.push({ type: 'toggle', id: 'empty', label: 'empty', count: empty.length });
    if (open.has('empty')) {
      items.push(...pickArchetypeGroups([...stored, ...unused], empty).flatMap(listGroup));
    }
  }
  return items;
}

interface ArchetypeListProps {
  archetypes: () => Archetype[];
  /** A sparse trait to show the entities of, in place of how full the tables are. */
  sparse?: Trait;
  /** Shows all of the traits of each, over as many lines as they take. */
  whole?: boolean;
}

/**
 * Archetypes by the kind of entity they hold, each with how full its table is and how large next
 * to the others. The bars that show this are left out while a page is beside the list. The first of
 * a path lists its traits and every step down names those it adds. Those that nothing is in come
 * last, once they are asked for.
 */
export function ArchetypeList({ archetypes, sparse, whole }: ArchetypeListProps): Child {
  const world = getAppWorld();
  const picked = followPicked(ShowsArchetype);
  const open = createKeptState<ReadonlySet<string>>('archetypes', new Set());
  const getGroups = oncePerReading(() => readArchetypeGroups(world));
  const getInUse = followSeenArchetypes(archetypes);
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
      if (item.type === 'gap') return h('div', { style: { height: '6px' } });
      if (item.type === 'toggle') {
        const { id, label } = item;
        return ToggleRow({
          label,
          count: () => (live() as ToggleItem).count,
          open: () => open().has(id),
          onclick: () => toggle(id),
        });
      }
      // An item is another one once the archetype has another place among the others.
      return when(live as () => TableItem, (item) =>
        TableRow({ ...item, getLargest, sparse, whole })
      );
    }
  );
}

interface TableRowProps extends Pick<TableItem, 'node' | 'place'> {
  /** The most rows that any of the tables has room for. */
  getLargest: () => number;
  sparse?: Trait;
  whole?: boolean;
}

function TableRow({ node, place, getLargest, sparse, whole }: TableRowProps): HTMLElement {
  const { archetype, names, children } = node;
  const { entities, capacity } = archetype;
  const { openArchetype } = getNavigation();
  const picked = followPicked(ShowsArchetype);
  const hasBar = capacity > 0 && !getIsBesidePage();
  const getHolders = sparse && followHolders(archetype, sparse, getLargest);

  const countRows = () => entities.length;
  const count = getHolders ? () => getHolders().count : countRows;
  const describe = () => {
    const rows = formatAmount(countRows(), 'row');
    if (getHolders) return `${formatCount(count())} of ${rows}`;
    if (capacity === 0) return undefined;
    const spare = formatAmount(capacity - countRows(), 'spare row');
    return withSize(spare, readTableSize(archetype));
  };
  const bar = getHolders
    ? Marks(
        () => getHolders().shares,
        () => countRows() / capacity
      )
    : Bar({ used: countRows, capacity });
  const total = RowCount(count, { title: describe });

  return Row(
    {
      tall: true,
      active: () => archetype === picked()?.archetype,
      title: getArchetypeTraits(archetype).map(getTraitName).join(', '),
      onclick: () => openArchetype(archetype),
    },
    Branch({
      levels: place?.levels ?? [],
      isNext: place?.isNext,
      hasChildren: children.length > 0,
      isFilled: () => count() > 0,
      isSparse: sparse !== undefined,
    }),
    RowStack(
      { bar: hasBar && bar, length: () => capacity / getLargest(), title: describe },
      RowName([whole && total, names.join(' ') || 'No table traits'], {
        soft: true,
        wraps: whole,
        quiet: () => count() === 0,
        added: place !== null,
      }),
      !whole && total
    )
  );
}

/** The entities of an archetype that have a sparse trait, along a bar as long as its table. */
function followHolders(archetype: Archetype, trait: Trait, getLargest: () => number) {
  const world = getAppWorld();
  const getVersion = followVersion(world, membershipRevision);
  return derive(
    () => [getLargest(), getVersion()],
    (largest) => {
      const { entities } = archetype;
      return findHolders(world, entities, entities.length / largest, [trait]);
    }
  );
}

interface ToggleRowProps {
  label: string;
  count: () => number;
  open: () => boolean;
  onclick: () => void;
}

function ToggleRow({ label, count, open, onclick }: ToggleRowProps): HTMLElement {
  return Row(
    { 'aria-expanded': open, onclick },
    RowIcon(UnfoldIcon(open)),
    RowKey(() => `${open() ? 'hide' : 'show'} ${label}`),
    Chip(count)
  );
}
